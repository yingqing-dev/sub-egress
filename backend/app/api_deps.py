import logging
import os
from datetime import UTC, datetime
from typing import Annotated

from fastapi import (
    Cookie,
    Depends,
    Header,
    HTTPException,
    Request,
    Response,
)
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .db import get_db
from .models import (
    ApiToken,
    Setting,
    User,
)
from .security import (
    API_TOKEN_PREFIX,
    create_session_token,
    hash_api_token,
    verify_session_token,
)

logger = logging.getLogger(__name__)

logger = logging.getLogger(__name__)

SECRET_KEY = os.getenv("SECRET_KEY")
if not SECRET_KEY:
    raise RuntimeError("SECRET_KEY must be configured with a private random value")


GITHUB_OAUTH_ISSUER = "https://github.com"


DEFAULT_SETTINGS = {
    "default_target": "clash",
    "update_interval": "12",
    "subscription_title": "sub-egress",
    "clash_mixed_port": "7897",
    "clash_terminal_port": "7898",
    "fake_ip_bypass_domains": "",
    "custom_nameserver_policy": '{"geosite:cn": ["223.5.5.5", "119.29.29.29"]}',
    "profile_web_url": "",
    "region_selector_countries": "JP",
}

async def get_system_settings(db: AsyncSession) -> dict[str, str]:
    stmt = select(Setting)
    res = await db.execute(stmt)
    db_settings = {s.key: s.value for s in res.scalars().all()}
    
    # 补齐默认设置并保留管理员扩展配置键（如 admin_*_domains / admin_rules）
    merged = {**DEFAULT_SETTINGS, **db_settings}
    missing = [Setting(key=k, value=v) for k, v in DEFAULT_SETTINGS.items() if k not in db_settings]
    
    if missing:
        for s in missing:
            db.add(s)
        await db.commit()
    return merged


# ==================== 用户认证与会话管理依赖 ====================

def set_auth_cookie(response: Response, user: User) -> str:
    token = create_session_token(
        {"sub": user.id, "username": user.username, "role": user.role},
        SECRET_KEY,
        expires_in_seconds=86400 * 30
    )
    response.set_cookie(
        key="sub_egress_session",
        value=token,
        httponly=True,
        samesite="lax",
        secure=False,
        max_age=86400 * 30,
        path="/"
    )
    return token


async def get_current_user_optional(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    sub_egress_session: Annotated[str | None, Cookie()] = None,
    authorization: Annotated[str | None, Header()] = None,
) -> User | None:
    """只接受本应用签发的会话或个人 API Token，不信任客户端可伪造的身份头。"""
    request.state.auth_method = None
    request.state.api_token_id = None

    token = sub_egress_session
    if not token and authorization and authorization.startswith("Bearer "):
        token = authorization[7:].strip()

    if not token:
        return None

    if token.startswith(API_TOKEN_PREFIX):
        token_hash = hash_api_token(token)
        now = datetime.now(UTC)
        stmt = (
            select(ApiToken, User)
            .join(User, ApiToken.user_id == User.id)
            .where(ApiToken.token_hash == token_hash, ApiToken.revoked_at.is_(None))
        )
        row = (await db.execute(stmt)).first()
        if not row:
            return None
        api_token, user = row
        if not user or not user.is_active:
            return None
        if api_token.expires_at is not None and api_token.expires_at <= now:
            return None
        await db.execute(
            update(ApiToken).where(ApiToken.id == api_token.id).values(last_used_at=now)
        )
        await db.commit()
        request.state.auth_method = "api_token"
        request.state.api_token_id = api_token.id
        return user

    payload = verify_session_token(token, SECRET_KEY)
    if payload and "sub" in payload:
        user_id = payload["sub"]
        stmt = select(User).where(User.id == user_id)
        res = await db.execute(stmt)
        user = res.scalar_one_or_none()
        if user and user.is_active:
            request.state.auth_method = "session"
            return user

    return None


async def get_current_user(
    user: Annotated[User | None, Depends(get_current_user_optional)]
) -> User:
    if not user:
        raise HTTPException(status_code=401, detail="请先登录后再进行操作")
    return user


async def get_current_admin(
    user: Annotated[User, Depends(get_current_user)]
) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="权限不足：需要管理员身份")
    return user


async def require_interactive_session(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
) -> User:
    if getattr(request.state, "auth_method", None) == "api_token":
        raise HTTPException(status_code=403, detail="该安全敏感操作仅允许网页登录会话执行，禁止使用 API Token")
    return user


async def require_interactive_admin(
    request: Request,
    admin: Annotated[User, Depends(get_current_admin)],
) -> User:
    if getattr(request.state, "auth_method", None) == "api_token":
        raise HTTPException(status_code=403, detail="该安全敏感操作仅允许网页登录会话执行，禁止使用 API Token")
    return admin


async def interactive_cookie_user(request: Request, db: AsyncSession) -> User | None:
    session = request.cookies.get("sub_egress_session")
    if not session or session.startswith(API_TOKEN_PREFIX):
        return None
    return await get_current_user_optional(request, db, session, None)
