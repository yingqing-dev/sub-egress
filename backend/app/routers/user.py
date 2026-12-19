import logging
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Request,
    Response,
)
from pydantic import BaseModel
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..api_deps import (
    GITHUB_OAUTH_ISSUER,
    get_current_user,
    interactive_cookie_user,
    require_interactive_session,
)
from ..builder import (
    PREMIUM_GROUP_NAME,
    get_effective_route_groups,
)
from ..db import get_db
from ..models import (
    ApiToken,
    OAuthIdentity,
    PasskeyCredential,
    User,
)
from ..security import (
    generate_api_token,
)

logger = logging.getLogger(__name__)
router = APIRouter()

# ==================== 用户个人设置 API ====================

class UserSettingsPayload(BaseModel):
    theme_mode: Literal["system", "light", "dark"] | None = None
    subscription_title: str | None = None
    clash_mixed_port: str | None = None
    clash_terminal_port: str | None = None
    fake_ip_bypass_domains: str | None = None
    custom_proxy_domains: str | None = None
    custom_premium_domains: str | None = None
    custom_rules: str | None = None

@router.post("/api/user/settings", summary="保存当前用户专属订阅偏好")
async def update_user_settings(
    payload: UserSettingsPayload,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    if payload.theme_mode is not None:
        user.theme_mode = payload.theme_mode
    if payload.subscription_title is not None:
        user.subscription_title = payload.subscription_title.strip()
    if payload.clash_mixed_port is not None:
        user.clash_mixed_port = str(payload.clash_mixed_port).strip()
    if payload.clash_terminal_port is not None:
        user.clash_terminal_port = str(payload.clash_terminal_port).strip()
    if payload.fake_ip_bypass_domains is not None:
        user.fake_ip_bypass_domains = payload.fake_ip_bypass_domains.strip()
    if payload.custom_proxy_domains is not None:
        user.custom_proxy_domains = payload.custom_proxy_domains.strip()
    if payload.custom_premium_domains is not None:
        user.custom_premium_domains = payload.custom_premium_domains.strip()
    if payload.custom_rules is not None:
        user.custom_rules = payload.custom_rules.strip()
    await db.commit()
    return {"status": "ok", "message": "个人订阅配置与分流规则已更新"}


@router.post("/api/user/regenerate-token", summary="用户重置自身专属订阅令牌")
async def user_regenerate_token(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    new_token = secrets.token_hex(24)
    user.sub_hash_token = new_token
    await db.commit()
    return {"status": "ok", "new_token": new_token}


@router.get("/api/user/passkeys", summary="获取当前用户绑定的所有通行密钥")
async def list_user_passkeys(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(PasskeyCredential).where(PasskeyCredential.user_id == user.id).order_by(PasskeyCredential.id)
    res = await db.execute(stmt)
    keys = res.scalars().all()
    return [
        {
            "id": k.id,
            "name": k.name,
            "credential_id": k.credential_id[:16] + "...",
            "created_at": k.created_at.isoformat() if k.created_at else None,
            "last_used_at": k.last_used_at.isoformat() if k.last_used_at else None,
            "sign_count": k.sign_count
        }
        for k in keys
    ]


@router.delete("/api/user/passkeys/{key_id}", summary="当前用户删除自身指定通行密钥")
async def delete_user_passkey(
    key_id: int,
    user: Annotated[User, Depends(require_interactive_session)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(PasskeyCredential).where(PasskeyCredential.id == key_id, PasskeyCredential.user_id == user.id)
    res = await db.execute(stmt)
    k = res.scalar_one_or_none()
    if not k:
        raise HTTPException(status_code=404, detail="未找到该通行密钥凭证")
    await db.delete(k)
    await db.commit()
    return {"status": "ok", "message": "通行密钥已解除绑定"}


class UnbindOAuthPayload(BaseModel):
    provider: Literal["github", "oidc"]

@router.post("/api/user/unbind-oauth", summary="当前用户解绑第三方身份源")
async def user_unbind_oauth(
    user: Annotated[User, Depends(require_interactive_session)],
    db: Annotated[AsyncSession, Depends(get_db)],
    payload: UnbindOAuthPayload
):
    provider = payload.provider

    # 安全防自锁检查：若用户未设置本地密码且没有任何通行密钥，禁止解绑以防账号无法登录！
    if not user.password_hash:
        count_stmt = select(func.count(PasskeyCredential.id)).where(PasskeyCredential.user_id == user.id)
        pk_count = (await db.execute(count_stmt)).scalar() or 0
        if pk_count == 0:
            raise HTTPException(
                status_code=400,
                detail="为了您的账户安全，解绑第三方登录前请先设置登录密码或至少绑定一个通行密钥，以防账号无法登录。"
            )

    if user.oauth_provider == provider:
        user.oauth_provider = None
        user.oauth_id = None

    await db.execute(
        delete(OAuthIdentity).where(OAuthIdentity.user_id == user.id, OAuthIdentity.provider == provider)
    )
    await db.commit()
    return {"status": "ok", "message": "已成功解除第三方登录绑定"}


@router.get("/api/user/identity-profiles", summary="读取本人第三方身份资料")
async def identity_profiles(request: Request, response: Response, db: Annotated[AsyncSession, Depends(get_db)]):
    user = await interactive_cookie_user(request, db)
    if not user:
        raise HTTPException(401, "请使用网页会话登录")
    if request.headers.get("sec-fetch-site", "same-origin") != "same-origin" or (
        request.headers.get("origin") and request.headers["origin"] != str(request.base_url).rstrip("/")
    ):
        raise HTTPException(403, "请在本站查看个人资料")
    response.headers["Cache-Control"] = "private, no-store"
    rows = await db.scalars(select(OAuthIdentity).where(OAuthIdentity.user_id == user.id))
    return {row.id: row.profile for row in rows if row.profile}


@router.get("/api/user/identities", summary="列出当前账号已绑定身份")
async def user_list_identities(user: Annotated[User, Depends(get_current_user)], db: Annotated[AsyncSession, Depends(get_db)]):
    result = await db.execute(select(OAuthIdentity).where(OAuthIdentity.user_id == user.id).order_by(OAuthIdentity.id))
    identities = list(result.scalars().all())

    # 兼容历史数据：若 user.oauth_provider 存在但未在 OAuthIdentity 中建档，自动同步补齐
    if user.oauth_provider == "github" and user.oauth_id:
        has_provider = any(i.provider == user.oauth_provider for i in identities)
        if not has_provider:
            new_id = OAuthIdentity(
                user_id=user.id,
                provider=user.oauth_provider,
                issuer=GITHUB_OAUTH_ISSUER,
                subject=user.oauth_id
            )
            db.add(new_id)
            await db.commit()
            await db.refresh(new_id)
            identities.append(new_id)

    return [
        {
            "id": identity.id,
            "provider": identity.provider,
            "issuer": identity.issuer,
            "subject": identity.subject,
            "created_at": identity.created_at.isoformat() if identity.created_at else None
        }
        for identity in identities
    ]


@router.delete("/api/user/identities/{identity_id}", summary="解绑当前账号的指定身份")
async def user_unlink_identity(identity_id: int, user: Annotated[User, Depends(require_interactive_session)], db: Annotated[AsyncSession, Depends(get_db)]):
    result = await db.execute(select(OAuthIdentity).where(OAuthIdentity.id == identity_id, OAuthIdentity.user_id == user.id))
    identity = result.scalar_one_or_none()
    if not identity:
        raise HTTPException(status_code=404, detail="身份绑定不存在")
    count = await db.scalar(select(func.count(OAuthIdentity.id)).where(OAuthIdentity.user_id == user.id))
    if count <= 1 and not user.password_hash:
        passkeys = await db.scalar(select(func.count(PasskeyCredential.id)).where(PasskeyCredential.user_id == user.id))
        if not passkeys:
            raise HTTPException(status_code=400, detail="请先设置密码或绑定其他通行密钥，再解绑最后一个登录身份")

    if user.oauth_provider == identity.provider:
        user.oauth_provider = None
        user.oauth_id = None

    provider_name = identity.provider
    await db.delete(identity)
    await db.commit()
    return {"status": "ok", "message": f"已成功解除 {provider_name} 绑定"}


# ==================== 个人 API Token (PAT) 管理 ====================

MAX_API_TOKENS_PER_USER = 10


class ApiTokenCreatePayload(BaseModel):
    name: str
    expires_in_days: int | None = None


@router.get("/api/user/api-tokens", summary="获取当前用户的 API Token 列表")
async def list_user_api_tokens(
    user: Annotated[User, Depends(require_interactive_session)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    stmt = (
        select(ApiToken)
        .where(ApiToken.user_id == user.id, ApiToken.revoked_at.is_(None))
        .order_by(ApiToken.created_at.desc(), ApiToken.id.desc())
    )
    tokens = (await db.execute(stmt)).scalars().all()
    now = datetime.now(UTC)
    return [
        {
            "id": t.id,
            "name": t.name,
            "token_prefix": t.token_prefix,
            "expires_at": t.expires_at.isoformat() if t.expires_at else None,
            "last_used_at": t.last_used_at.isoformat() if t.last_used_at else None,
            "created_at": t.created_at.isoformat() if t.created_at else None,
            "is_expired": bool(t.expires_at is not None and t.expires_at <= now),
        }
        for t in tokens
    ]


@router.post("/api/user/api-tokens", summary="生成个人 API Token（仅展示一次明文）")
async def create_user_api_token(
    payload: ApiTokenCreatePayload,
    user: Annotated[User, Depends(require_interactive_session)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    clean_name = (payload.name or "").strip()
    if not clean_name or len(clean_name) > 64:
        raise HTTPException(status_code=400, detail="Token 备注名称长度必须在 1 到 64 个字符之间")

    expires_at = None
    if payload.expires_in_days is not None:
        if payload.expires_in_days < 1 or payload.expires_in_days > 3650:
            raise HTTPException(status_code=400, detail="有效期天数必须在 1 到 3650 之间")
        expires_at = datetime.now(UTC) + timedelta(days=payload.expires_in_days)

    active_count = await db.scalar(
        select(func.count(ApiToken.id)).where(ApiToken.user_id == user.id, ApiToken.revoked_at.is_(None))
    )
    if (active_count or 0) >= MAX_API_TOKENS_PER_USER:
        raise HTTPException(status_code=400, detail=f"每个账号最多同时保留 {MAX_API_TOKENS_PER_USER} 个有效 API Token，请先吊销旧令牌")

    raw_token, token_prefix, token_hash = generate_api_token()
    record = ApiToken(
        user_id=user.id,
        name=clean_name,
        token_prefix=token_prefix,
        token_hash=token_hash,
        expires_at=expires_at,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)

    return {
        "id": record.id,
        "name": record.name,
        "token_prefix": record.token_prefix,
        "token": raw_token,
        "expires_at": record.expires_at.isoformat() if record.expires_at else None,
        "created_at": record.created_at.isoformat() if record.created_at else None,
    }


@router.delete("/api/user/api-tokens/{token_id}", summary="吊销当前用户的指定 API Token")
async def revoke_user_api_token(
    token_id: int,
    user: Annotated[User, Depends(require_interactive_session)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    stmt = select(ApiToken).where(
        ApiToken.id == token_id,
        ApiToken.user_id == user.id,
        ApiToken.revoked_at.is_(None),
    )
    record = (await db.execute(stmt)).scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=404, detail="未找到该 API Token")
    record.revoked_at = datetime.now(UTC)
    await db.commit()
    return {"status": "ok", "message": f"API Token【{record.name}】已吊销"}




# ==================== 用户级独立分流策略组卡片 API ====================

RESERVED_ROUTE_GROUP_NAMES = {"DIRECT", "REJECT", "GLOBAL", "PROXY", "PREMIUM", PREMIUM_GROUP_NAME}


class RouteGroupItem(BaseModel):
    name: str
    enabled: bool = True
    default_target: str = "premium"
    domains: list[str] = []
    exact_domains: list[str] = []
    keywords: list[str] = []
    ip_cidrs: list[str] = []


class RouteGroupsPayload(BaseModel):
    groups: list[RouteGroupItem]


@router.get("/api/user/route-groups", summary="获取当前用户的分流策略组卡片配置")
async def get_user_route_groups(
    user: Annotated[User, Depends(get_current_user)],
):
    return {
        "is_custom": user.custom_route_groups is not None,
        "groups": get_effective_route_groups(user.custom_route_groups),
    }


@router.put("/api/user/route-groups", summary="保存当前用户的分流策略组卡片配置")
async def update_user_route_groups(
    payload: RouteGroupsPayload,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    seen_names: set[str] = set()
    cleaned: list[dict[str, Any]] = []
    for item in payload.groups:
        name = item.name.strip()
        if not name or len(name) > 40:
            raise HTTPException(status_code=400, detail="策略组卡片名称长度必须在 1 到 40 个字符之间")
        if name.upper() in RESERVED_ROUTE_GROUP_NAMES or name in RESERVED_ROUTE_GROUP_NAMES or name.endswith("主出站") or name.endswith("副出站"):
            raise HTTPException(status_code=400, detail=f"策略组名称「{name}」为系统保留名称，请换一个")
        if name in seen_names:
            raise HTTPException(status_code=400, detail=f"策略组名称「{name}」重复")
        seen_names.add(name)
        raw_target = (item.default_target or "premium").strip()
        if len(raw_target) > 80:
            raise HTTPException(status_code=400, detail="策略组默认出口名称过长")
        lower_target = raw_target.lower()
        target_val = lower_target if lower_target in ("premium", "main", "direct") else (raw_target or "premium")
        cleaned.append({
            "name": name,
            "enabled": bool(item.enabled),
            "default_target": target_val,
            "domains": [d.strip() for d in item.domains if d.strip()],
            "exact_domains": [d.strip() for d in item.exact_domains if d.strip()],
            "keywords": [k.strip() for k in item.keywords if k.strip()],
            "ip_cidrs": [c.strip() for c in item.ip_cidrs if c.strip()],
        })
    user.custom_route_groups = cleaned
    await db.commit()
    return {"status": "ok", "is_custom": True, "groups": get_effective_route_groups(user.custom_route_groups)}


@router.post("/api/user/route-groups/reset", summary="恢复当前用户的分流策略组卡片为系统默认")
async def reset_user_route_groups(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    user.custom_route_groups = None
    await db.commit()
    return {"status": "ok", "is_custom": False, "groups": get_effective_route_groups(None)}


@router.post("/api/settings/regenerate-token", summary="重新生成安全哈希令牌")
async def regenerate_token(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    new_token = secrets.token_hex(24)
    user.sub_hash_token = new_token
    await db.commit()
    return {"status": "success", "new_token": new_token}


