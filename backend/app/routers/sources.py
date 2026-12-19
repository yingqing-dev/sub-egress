import base64
import logging
import re
import urllib.parse
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
)
from pydantic import BaseModel
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from ..api_deps import (
    get_current_user,
)
from ..db import get_db
from ..models import (
    Node,
    Source,
    SourceUserGrant,
    User,
)
from ..parsers.clash import extract_subscription_extra_info
from ..parsers.uri import parse_subscription_text
from ..syncer import (
    INLINE_URI_SCHEMES,
    fetch_remote_subscription,
    merge_source_nodes,
    normalize_source_urls,
    parse_payload_nodes,
    parse_userinfo_header,
    split_source_urls,
    sync_single_source,
)
from .source_helpers import (
    SourceCreate,
    SourceUpdate,
    _mask_source_url,
    _normalize_tier,
    visible_sources_condition,
)

logger = logging.getLogger(__name__)
router = APIRouter()

# ==================== 用户端点：上游节点源管理 API (供首页用户仪表盘) ====================

class ProbeSourcePayload(BaseModel):
    url: str

@router.post("/api/sources/probe", summary="智能探测订阅链接名称与节点信息")
async def probe_subscription_source(
    payload: ProbeSourcePayload,
    user: Annotated[User, Depends(get_current_user)],
):
    urls = split_source_urls(payload.url)
    if not urls:
        raise HTTPException(status_code=400, detail="订阅 URL 不能为空")

    suggested_name = ""
    node_batches: list[list[dict[str, Any]]] = []
    source_type = "auto"
    traffic_used = 0
    traffic_total = 0
    has_userinfo = False

    try:
        for target_url in urls:
            if target_url.lower().startswith(INLINE_URI_SCHEMES):
                nodes = parse_subscription_text(target_url)
                if not nodes:
                    if len(urls) == 1:
                        raise HTTPException(status_code=400, detail="节点协议链接格式无效")
                    continue
                if not suggested_name:
                    suggested_name = nodes[0]["name"]
                if source_type == "auto":
                    source_type = "uri"
                node_batches.append(nodes)
                continue

            try:
                resp = await fetch_remote_subscription(target_url, timeout=10.0, max_attempts=2, backoff_seconds=())
            except Exception as exc:
                logger.debug("Probe subscription url failed: %s", exc)
                continue

            # 1. 尝试从 Profile-Title 响应头解析
            if not suggested_name:
                pt = resp.headers.get("profile-title") or resp.headers.get("Profile-Title")
                if pt:
                    pt = pt.strip()
                    if pt.startswith("base64:"):
                        try:
                            suggested_name = base64.b64decode(pt[7:]).decode("utf-8", errors="ignore").strip()
                        except Exception as exc:
                            logger.debug("Failed to decode base64 profile-title: %s", exc)
                    else:
                        suggested_name = urllib.parse.unquote(pt).strip()

            # 2. 尝试从 Content-Disposition 响应头解析
            if not suggested_name:
                cd = resp.headers.get("content-disposition") or resp.headers.get("Content-Disposition")
                if cd:
                    m_utf8 = re.search(r"filename\*=UTF-8''([^;]+)", cd, re.IGNORECASE)
                    if m_utf8:
                        suggested_name = urllib.parse.unquote(m_utf8.group(1)).strip()
                    else:
                        m_std = re.search(r'filename="?([^";]+)"?', cd)
                        if m_std:
                            suggested_name = urllib.parse.unquote(m_std.group(1)).strip()

            # 3. 提取流量信息（同源多条 URL 仅采纳第一条有效额度，不重复累加）
            if not has_userinfo:
                userinfo_header = resp.headers.get("subscription-userinfo") or resp.headers.get("Subscription-Userinfo")
                if userinfo_header:
                    uinfo = parse_userinfo_header(userinfo_header)
                    traffic_used = (uinfo.get("upload") or 0) + (uinfo.get("download") or 0)
                    traffic_total = uinfo.get("total") or 0
                    has_userinfo = True

            # 4. 解析节点数量与格式
            nodes, detected_type = parse_payload_nodes(resp.text)
            if nodes:
                if source_type == "auto":
                    source_type = detected_type
                node_batches.append(nodes)

    except HTTPException:
        raise
    except Exception as exc:
        logger.debug("Probe subscription failed: %s", exc)

    node_count = len(merge_source_nodes(node_batches))

    # 5. 若无响应头名称，从首条 URL 域名提取友好默认名称
    if not suggested_name:
        parsed_url = urllib.parse.urlparse(urls[0])
        host = parsed_url.hostname or ""
        parts = [p.upper() for p in host.split(".") if p.lower() not in ("com", "net", "org", "cc", "cn", "io", "sub", "api", "www")]
        if parts:
            suggested_name = parts[0]
        else:
            suggested_name = "我的订阅源"

    return {
        "success": True,
        "suggested_name": suggested_name,
        "node_count": node_count,
        "source_type": source_type,
        "traffic_used": traffic_used,
        "traffic_total": traffic_total
    }

@router.get("/api/sources", summary="获取当前用户可用上游源列表")
async def list_sources(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    creator = aliased(User)
    stmt = (
        select(Source, creator.username)
        .outerjoin(creator, Source.created_by_user_id == creator.id)
        .where(Source.deleted_at.is_(None))
        .where(visible_sources_condition(user, require_shared_enabled=True))
        .order_by(Source.id)
    )
    res = await db.execute(stmt)
    disabled_ids = user.get_disabled_shared_source_ids()
    results = []
    for s, creator_name in res.all():
        extra = extract_subscription_extra_info(s.raw_content or "")
        is_shared = bool(s.is_shared)
        results.append({
            "id": s.id,
            "name": s.name,
            # 共享源由平台维护，普通用户无需也不应拿到含机场令牌的原始 URL；仅本人的私有源返回真实地址
            "url": s.url if not is_shared else _mask_source_url(s.url),
            "source_type": s.source_type,
            "tier": s.tier,
            "share_scope": s.share_scope,
            "enabled": s.enabled,
            "status": s.status,
            "error_message": s.error_message,
            "node_count": s.node_count,
            "traffic_used": s.traffic_used,
            "traffic_total": s.traffic_total,
            "is_shared": is_shared,
            "owner_user_id": s.owner_user_id,
            "created_by_user_id": s.created_by_user_id,
            "creator_username": creator_name,
            "owner_username": "平台" if is_shared else user.username,
            # 在用户页面上：平台公共共享源绝对不可删除与编辑！即便当前登录的是管理员也严格作为普通用户对待！
            "can_manage": False if is_shared else (s.owner_user_id == user.id),
            "is_enabled_for_user": (s.id not in disabled_ids) if is_shared else bool(s.enabled),
            "expire_at": s.expire_at.isoformat() if s.expire_at else None,
            "last_sync_at": s.last_sync_at.isoformat() if s.last_sync_at else None,
            "reset_info": extra.get("reset_info"),
            "remaining_text": extra.get("remaining_text")
        })
    return results

@router.post("/api/user/shared-sources/{source_id}/toggle", summary="用户个人级启用或禁用平台共享源")
async def toggle_shared_source_for_user(
    source_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    src = await db.get(Source, source_id)
    if not src or src.deleted_at is not None or not src.is_shared or not src.enabled:
        raise HTTPException(status_code=404, detail="平台共享源不存在")
    if src.share_scope == "selected":
        has_grant = await db.scalar(
            select(SourceUserGrant.id).where(
                SourceUserGrant.source_id == source_id,
                SourceUserGrant.user_id == user.id,
            )
        )
        if not has_grant:
            raise HTTPException(status_code=404, detail="平台共享源不存在")

    disabled_ids = user.get_disabled_shared_source_ids()
    if source_id in disabled_ids:
        disabled_ids.remove(source_id)
        is_enabled = True
    else:
        disabled_ids.add(source_id)
        is_enabled = False

    user.disabled_shared_sources = ",".join(str(i) for i in sorted(disabled_ids))
    await db.commit()
    return {
        "status": "success",
        "source_id": source_id,
        "is_enabled_for_user": is_enabled,
        "disabled_source_ids": list(disabled_ids)
    }

@router.post("/api/sources", summary="用户新增个人私有节点源")
async def create_source(
    payload: SourceCreate,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    tier = _normalize_tier(payload.tier, default="standard")
    # 用户首页添加的源永远属于该用户专属私有，禁止任何用户在用户页直接添加共享源
    src = Source(
        owner_user_id=user.id,
        created_by_user_id=user.id,
        is_shared=False,
        name=payload.name.strip(),
        url=normalize_source_urls(payload.url),
        source_type=payload.source_type or "auto",
        tier=tier,
        share_scope="all",
        raw_content=payload.raw_content
    )
    db.add(src)
    await db.commit()
    await db.refresh(src)

    # 异步触发首次同步
    await sync_single_source(src.id, db)
    return {"status": "success", "id": src.id}

@router.put("/api/sources/{source_id}", summary="用户编辑个人私有节点源")
async def update_source(
    source_id: int,
    payload: SourceUpdate,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(Source).where(Source.id == source_id, Source.deleted_at.is_(None)).with_for_update()
    res = await db.execute(stmt)
    src = res.scalar_one_or_none()
    if not src:
        raise HTTPException(status_code=404, detail="Source not found")

    if src.is_shared:
        raise HTTPException(status_code=403, detail="平台共享源需在管理员控制台中编辑维护")

    if src.owner_user_id != user.id:
        raise HTTPException(status_code=403, detail="无权修改他人所属的私有节点源")

    needs_sync = False
    if payload.name is not None:
        src.name = payload.name.strip()
    if payload.url is not None:
        new_url = normalize_source_urls(payload.url)
        if new_url != src.url:
            src.url = new_url
            needs_sync = True
    if payload.enabled is not None:
        src.enabled = payload.enabled
    if payload.raw_content is not None and payload.raw_content != src.raw_content:
        src.raw_content = payload.raw_content
        needs_sync = True
    if payload.tier is not None:
        new_tier = _normalize_tier(payload.tier)
        if new_tier != src.tier:
            src.tier = new_tier
            await db.execute(
                update(Node).where(Node.source_id == src.id).values(is_residential=(new_tier == "premium"))
            )

    await db.commit()
    if needs_sync:
        await sync_single_source(src.id, db)
    return {"status": "success"}

@router.delete("/api/sources/{source_id}", summary="用户删除个人私有节点源")
async def delete_source(
    source_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(Source).where(Source.id == source_id, Source.deleted_at.is_(None)).with_for_update()
    res = await db.execute(stmt)
    src = res.scalar_one_or_none()
    if not src:
        raise HTTPException(status_code=404, detail="Source not found")

    if src.is_shared:
        raise HTTPException(status_code=403, detail="平台公共共享源不可在个人视图中删除，如需下线请前往管理员控制台")

    if src.owner_user_id != user.id:
        raise HTTPException(status_code=403, detail="无权删除他人所属的私有节点源")

    src.deleted_at = datetime.now(UTC)
    src.deleted_by_user_id = user.id
    await db.commit()
    return {"status": "success"}

@router.post("/api/sources/{source_id}/refresh", summary="手动刷新指定个人节点源")
async def refresh_source(
    source_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(Source).where(Source.id == source_id, Source.deleted_at.is_(None)).with_for_update()
    res = await db.execute(stmt)
    src = res.scalar_one_or_none()
    if not src:
        raise HTTPException(status_code=404, detail="Source not found")

    if src.is_shared:
        raise HTTPException(status_code=403, detail="平台共享源由系统自动调度同步，普通用户无法单独刷新全站公共源")

    if src.owner_user_id != user.id:
        raise HTTPException(status_code=403, detail="无权刷新他人所属的私有节点源")

    success = await sync_single_source(source_id, db)
    if not success:
        res = await db.execute(stmt)
        src = res.scalar_one_or_none()
        err = src.error_message if src else "Unknown error"
        raise HTTPException(status_code=500, detail=f"Refresh failed: {err}")
    return {"status": "success"}


