import base64
import logging
import re
import time
import urllib.parse
from typing import Annotated, Any

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
)
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..api_deps import (
    get_current_user,
    get_system_settings,
)
from ..builder import (
    DEFAULT_AI_DOMAIN_KEYWORDS,
    DEFAULT_AI_EXACT_DOMAINS,
    DEFAULT_AI_IP_CIDRS,
    DEFAULT_AI_PROXY_DOMAINS,
    PREMIUM_GROUP_NAME,
    build_base64_config,
    build_clash_config,
    build_singbox_config,
    evaluate_domain_route,
)
from ..db import get_db
from ..models import (
    Node,
    Source,
    User,
)
from ..version import VERSION
from .source_helpers import visible_sources_condition

logger = logging.getLogger(__name__)
router = APIRouter()

# ==================== 下游订阅分发端点 (多用户订阅隔离与客户端直连) ====================

def _parse_domain_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    seen: set[str] = set()
    result: list[str] = []
    for item in raw.replace("\n", ",").replace(";", ",").split(","):
        cleaned = item.strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            result.append(cleaned)
    return result


def _parse_rule_lines(raw: str | None) -> list[str]:
    if not raw:
        return []
    return [line.strip() for line in raw.splitlines() if line.strip() and not line.strip().startswith("#")]


def _collect_effective_routing_parts(user: User, settings: dict[str, str]) -> dict[str, Any]:
    try:
        mixed_port = int(user.clash_mixed_port)
    except (ValueError, TypeError):
        mixed_port = 7897

    user_direct_raw = user.fake_ip_bypass_domains if user.fake_ip_bypass_domains is not None else settings.get("fake_ip_bypass_domains", "")
    user_proxy_raw = user.custom_proxy_domains if user.custom_proxy_domains is not None else settings.get("custom_proxy_domains", "")
    user_premium_raw = user.custom_premium_domains if user.custom_premium_domains is not None else ""
    user_rules_raw = user.custom_rules if user.custom_rules is not None else settings.get("custom_rules", "")

    return {
        "mixed_port": mixed_port,
        "admin_direct": _parse_domain_list(settings.get("admin_direct_domains", "")),
        "user_direct": _parse_domain_list(user_direct_raw),
        "admin_proxy": _parse_domain_list(settings.get("admin_proxy_domains", "")),
        "user_proxy": _parse_domain_list(user_proxy_raw),
        "admin_premium": _parse_domain_list(settings.get("admin_premium_domains", "")),
        "user_premium": _parse_domain_list(user_premium_raw),
        "admin_rules": _parse_rule_lines(settings.get("admin_rules", "")),
        "user_rules": _parse_rule_lines(user_rules_raw),
    }


_TS_HOSTNAME_RE = re.compile(r"^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$")


@router.head("/c/{token}", include_in_schema=False)
@router.get("/c/{token}", summary="基于专属安全令牌的统一订阅调度端点")
async def export_subscription(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    token: str,
    target: Annotated[str | None, Query(description="目标客户端内核: clash, stash, sing-box, base64")] = None,
    type: Annotated[str | None, Query(description="别名目标内核: clash, stash, sing-box, base64")] = None,
    name: Annotated[str | None, Query(description="自定义订阅卡片名称 (显示在客户端)")] = None,
    title: Annotated[str | None, Query(description="自定义订阅卡片名称 (别名)")] = None,
    client: Annotated[str | None, Query(description="可选客户端变体: stash, flclash, clash")] = None,
    include_tailscale: Annotated[bool | None, Query(description="是否下发内嵌 type: tailscale 节点（覆盖客户端默认行为）")] = None,
    ts_hostname: Annotated[str | None, Query(description="覆盖内嵌 Tailscale 节点 hostname")] = None,
):
    settings = await get_system_settings(db)
    req_token = token.strip()

    # 1. 强制校验专属安全令牌与账号启用状态 (实现严格的多用户资源隔离)
    if not req_token:
        raise HTTPException(
            status_code=403,
            detail="403 Forbidden: Invalid or missing subscription security hash token"
        )

    u_stmt = select(User).where(User.sub_hash_token == req_token)
    u_res = await db.execute(u_stmt)
    matched_user = u_res.scalar_one_or_none()

    if not matched_user:
        raise HTTPException(
            status_code=403,
            detail="403 Forbidden: Invalid or missing subscription security hash token"
        )

    if not matched_user.is_active:
        raise HTTPException(status_code=403, detail="403 Forbidden: Account is deactivated")

    # 确定目标导出内核
    raw_target = (target or type or settings.get("default_target", "clash")).lower()
    if raw_target in ("sing-box", "singbox", "sb"):
        final_target = "sing-box"
    elif raw_target in ("base64", "uri", "txt"):
        final_target = "base64"
    elif raw_target == "stash":
        final_target = "stash"
    else:
        final_target = "clash"

    # 多租户节点源过滤：提取可见公共共享源（排除用户个人禁用的共享源与未授权白名单源）+ 用户私有源
    visibility = visible_sources_condition(matched_user, exclude_user_disabled=True)
    stmt = (
        select(Node, Source.name.label("source_name"), Source.tier.label("source_tier"))
        .join(Source, Node.source_id == Source.id)
        .where(Source.enabled.is_(True), Source.deleted_at.is_(None), visibility)
        .order_by(Node.country_code, Node.id)
    )
    result = await db.execute(stmt)
    rows = result.all()

    nodes_list = []
    for node, source_name, source_tier in rows:
        cfg = dict(node.config_json)
        cfg["source_name"] = source_name
        cfg["source_tier"] = source_tier
        cfg["display_name"] = node.display_name
        cfg["country_code"] = node.country_code
        cfg["is_residential"] = source_tier == "premium"
        nodes_list.append(cfg)

    # 计算总流量与到期时间
    src_stmt = select(Source).where(Source.enabled.is_(True), Source.deleted_at.is_(None), visibility)
    src_res = await db.execute(src_stmt)
    sources = src_res.scalars().all()
    
    total_used = sum(s.traffic_used for s in sources if s.traffic_used)
    total_max = sum(s.traffic_total for s in sources if s.traffic_total)
    valid_expires = [int(s.expire_at.timestamp()) for s in sources if s.expire_at]
    earliest_expire = min(valid_expires) if valid_expires else int(time.time()) + 86400 * 365

    # 用户个性化卡片标题与端口
    display_profile_title = name or title or matched_user.subscription_title
    terminal_port = matched_user.clash_terminal_port

    # 用户级 / 全局分流规则与直连域名 (最高优先级)
    routing_parts = _collect_effective_routing_parts(matched_user, settings)
    direct_domains = [*routing_parts["admin_direct"], *routing_parts["user_direct"]]
    proxy_domains = [*routing_parts["admin_proxy"], *routing_parts["user_proxy"]]
    premium_domains = [*routing_parts["admin_premium"], *routing_parts["user_premium"]]
    custom_rules_list = [*routing_parts["admin_rules"], *routing_parts["user_rules"]]

    # 构建对应内核配置
    if final_target in ("clash", "stash"):
        m_port = routing_parts["mixed_port"]
        try:
            t_port = int(terminal_port)
        except (ValueError, TypeError):
            t_port = 7898

        user_agent = (request.headers.get("user-agent") or "").lower()
        explicit_client = (client or "").strip().lower()
        if explicit_client in ("stash", "flclash", "clash"):
            clash_client = explicit_client
        elif final_target == "stash" or "stash" in user_agent:
            clash_client = "stash"
        elif "flclash" in user_agent:
            clash_client = "flclash"
        else:
            clash_client = "clash"

        cleaned_ts_hostname = (ts_hostname or "").strip() or None
        if cleaned_ts_hostname and not _TS_HOSTNAME_RE.match(cleaned_ts_hostname):
            raise HTTPException(status_code=400, detail="Invalid ts_hostname")

        content = build_clash_config(
            nodes_list,
            mixed_port=m_port,
            terminal_port=t_port,
            fake_ip_bypass_domains=direct_domains,
            custom_proxy_domains=proxy_domains,
            custom_rules=custom_rules_list,
            custom_premium_domains=premium_domains,
            custom_route_groups=matched_user.custom_route_groups,
            region_selector_countries=settings.get("region_selector_countries", "JP"),
            client=clash_client,
            ts_hostname=cleaned_ts_hostname,
            include_tailscale=include_tailscale,
        )
        media_type = "text/yaml; charset=utf-8"
    elif final_target == "sing-box":
        content = build_singbox_config(
            nodes_list,
            fake_ip_bypass_domains=direct_domains,
            custom_proxy_domains=proxy_domains,
            custom_rules=custom_rules_list,
            custom_premium_domains=premium_domains,
            custom_route_groups=matched_user.custom_route_groups,
            region_selector_countries=settings.get("region_selector_countries", "JP"),
        )
        media_type = "application/json; charset=utf-8"
    else:
        content = build_base64_config(nodes_list)
        media_type = "text/plain; charset=utf-8"

    interval_sec = int(settings.get("update_interval", "12")) * 3600
    safe_profile_title = urllib.parse.quote(display_profile_title)
    
    headers = {
        "content-disposition": f'inline; filename="{safe_profile_title}.yaml"',
        "profile-update-interval": str(interval_sec),
        "profile-title": f"base64:{base64.b64encode(display_profile_title.encode('utf-8')).decode('utf-8')}",
        "profile-web-page-url": str(request.base_url)
    }
    if total_max > 0:
        headers["subscription-userinfo"] = f"upload=0; download={total_used}; total={total_max}; expire={earliest_expire}"

    return Response(content=content, media_type=media_type, headers=headers)


# ==================== 读写设置 API ====================

class SettingsPayload(BaseModel):
    sub_hash_token: str | None = None
    require_token: bool | None = None
    default_target: str | None = None
    update_interval: str | None = None
    subscription_title: str | None = None
    clash_mixed_port: str | None = None
    clash_terminal_port: str | None = None
    fake_ip_bypass_domains: str | None = None
    custom_proxy_domains: str | None = None
    custom_premium_domains: str | None = None
    custom_rules: str | None = None

@router.get("/api/settings", summary="获取当前用户设置")
async def get_settings(user: Annotated[User, Depends(get_current_user)], db: Annotated[AsyncSession, Depends(get_db)]):
    settings = await get_system_settings(db)
    # 若有当前用户，返回该用户专有端口、标题与分流规则
    sub_title = user.subscription_title
    m_port = user.clash_mixed_port
    t_port = user.clash_terminal_port
    u_token = user.sub_hash_token
    direct_domains = (
        user.fake_ip_bypass_domains
        if user.fake_ip_bypass_domains is not None
        else settings.get("fake_ip_bypass_domains", "")
    )
    proxy_domains = (
        user.custom_proxy_domains
        if user.custom_proxy_domains is not None
        else settings.get("custom_proxy_domains", "")
    )
    premium_domains = user.custom_premium_domains or ""
    custom_rules = (
        user.custom_rules
        if user.custom_rules is not None
        else settings.get("custom_rules", "")
    )

    return {
        "version": VERSION,
        "sub_hash_token": u_token,
        "default_target": settings.get("default_target", "clash"),
        "update_interval": settings.get("update_interval", "12"),
        "subscription_title": sub_title,
        "clash_mixed_port": m_port,
        "clash_terminal_port": t_port,
        "fake_ip_bypass_domains": direct_domains,
        "custom_proxy_domains": proxy_domains,
        "custom_premium_domains": premium_domains,
        "custom_rules": custom_rules
    }


@router.post("/api/settings", summary="保存全局读写设置")
async def update_settings(
    payload: SettingsPayload,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    updates = {}
    if any(value is not None for value in (payload.require_token, payload.default_target, payload.update_interval)):
        raise HTTPException(status_code=403, detail="全局安全设置仅管理员可修改")
    if payload.sub_hash_token is not None:
        raise HTTPException(status_code=400, detail="订阅令牌由系统随机生成，请使用重置接口")
    if payload.subscription_title is not None:
        updates["subscription_title"] = payload.subscription_title.strip()
        user.subscription_title = payload.subscription_title.strip()
    if payload.clash_mixed_port is not None:
        updates["clash_mixed_port"] = str(payload.clash_mixed_port).strip()
        user.clash_mixed_port = str(payload.clash_mixed_port).strip()
    if payload.clash_terminal_port is not None:
        updates["clash_terminal_port"] = str(payload.clash_terminal_port).strip()
        user.clash_terminal_port = str(payload.clash_terminal_port).strip()
    if payload.fake_ip_bypass_domains is not None:
        updates["fake_ip_bypass_domains"] = payload.fake_ip_bypass_domains.strip()
        user.fake_ip_bypass_domains = payload.fake_ip_bypass_domains.strip()
    if payload.custom_proxy_domains is not None:
        updates["custom_proxy_domains"] = payload.custom_proxy_domains.strip()
        user.custom_proxy_domains = payload.custom_proxy_domains.strip()
    if payload.custom_premium_domains is not None:
        updates["custom_premium_domains"] = payload.custom_premium_domains.strip()
        user.custom_premium_domains = payload.custom_premium_domains.strip()
    if payload.custom_rules is not None:
        updates["custom_rules"] = payload.custom_rules.strip()
        user.custom_rules = payload.custom_rules.strip()

    await db.commit()
    return {"status": "success", "message": "Settings updated"}


async def _user_has_premium_nodes(user: User, db: AsyncSession) -> bool:
    stmt = (
        select(Node.id)
        .join(Source, Node.source_id == Source.id)
        .where(
            Source.enabled.is_(True),
            Source.deleted_at.is_(None),
            Source.tier == "premium",
            visible_sources_condition(user, exclude_user_disabled=True),
        )
        .limit(1)
    )
    return (await db.scalar(stmt)) is not None


@router.get("/api/routing/overview", summary="获取当前用户生效的分流规则速查清单")
async def get_routing_overview(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    settings = await get_system_settings(db)
    parts = _collect_effective_routing_parts(user, settings)
    has_premium = await _user_has_premium_nodes(user, db)
    return {
        "main_group_name": f"[{parts['mixed_port']}] 主出站",
        "premium_group_name": PREMIUM_GROUP_NAME,
        "has_premium_nodes": has_premium,
        "direct": {
            "admin": parts["admin_direct"],
            "user": parts["user_direct"],
        },
        "proxy": {
            "admin": parts["admin_proxy"],
            "user": parts["user_proxy"],
        },
        "premium": {
            "admin": parts["admin_premium"],
            "user": parts["user_premium"],
            "default": list(DEFAULT_AI_PROXY_DOMAINS),
            "default_exact": list(DEFAULT_AI_EXACT_DOMAINS),
            "default_keywords": list(DEFAULT_AI_DOMAIN_KEYWORDS),
            "default_ip_cidrs": list(DEFAULT_AI_IP_CIDRS),
        },
        "custom_rules": {
            "admin": parts["admin_rules"],
            "user": parts["user_rules"],
        },
    }


@router.get("/api/routing/check", summary="测试域名或网址在当前用户配置下的命中去向")
async def check_domain_routing(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    query: Annotated[str, Query(description="要测试的域名、网址或 IP")] = "",
):
    settings = await get_system_settings(db)
    parts = _collect_effective_routing_parts(user, settings)
    has_premium = await _user_has_premium_nodes(user, db)
    try:
        return evaluate_domain_route(
            query=query,
            mixed_port=parts["mixed_port"],
            has_premium_nodes=has_premium,
            admin_direct_domains=parts["admin_direct"],
            user_direct_domains=parts["user_direct"],
            admin_proxy_domains=parts["admin_proxy"],
            user_proxy_domains=parts["user_proxy"],
            admin_premium_domains=parts["admin_premium"],
            user_premium_domains=parts["user_premium"],
            admin_rules=parts["admin_rules"],
            user_rules=parts["user_rules"],
            custom_route_groups=user.custom_route_groups,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


