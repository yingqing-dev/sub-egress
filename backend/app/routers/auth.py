import asyncio
import logging
import os
import secrets
import urllib.parse
from datetime import UTC, datetime
from typing import Annotated, Literal

import httpx
from fastapi import (
    APIRouter,
    Cookie,
    Depends,
    HTTPException,
    Request,
    Response,
)
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .. import identity_profile, oidc
from ..api_deps import (
    GITHUB_OAUTH_ISSUER,
    SECRET_KEY,
    get_current_user,
    interactive_cookie_user,
    require_interactive_session,
    set_auth_cookie,
)
from ..db import get_db
from ..models import (
    OAuthIdentity,
    PasskeyCredential,
    User,
)
from ..security import (
    create_session_token,
    hash_password,
    validate_password,
    verify_password,
    verify_session_token,
)

logger = logging.getLogger(__name__)
router = APIRouter()

@router.get("/api/auth/github/start", include_in_schema=False)
async def github_oauth_start(request: Request, db: Annotated[AsyncSession, Depends(get_db)], mode: str = "login"):
    client_id = os.getenv("GITHUB_CLIENT_ID")
    if not client_id or not os.getenv("GITHUB_CLIENT_SECRET") or not os.getenv("GITHUB_REDIRECT_URI"):
        raise HTTPException(status_code=503, detail="GitHub OAuth 尚未配置")
    if mode not in {"login", "link", "refresh"} or (mode == "refresh" and not identity_profile.enabled()):
        raise HTTPException(status_code=400, detail="OAuth mode 无效")
    state = secrets.token_urlsafe(32)
    local_user_id = None
    if mode in {"link", "refresh"}:
        if request.headers.get("sec-fetch-site", "same-origin") != "same-origin":
            raise HTTPException(403, "请在账号安全页面发起绑定")
        local_user = await interactive_cookie_user(request, db)
        if not local_user:
            raise HTTPException(status_code=401, detail="绑定 GitHub 前请先登录")
        local_user_id = local_user.id
    signed_state = create_session_token({"oauth_state": state, "mode": mode, "user_id": local_user_id}, SECRET_KEY, 600)
    scope = identity_profile.GITHUB_SCOPES if mode == "refresh" else "read:user"
    response = RedirectResponse("https://github.com/login/oauth/authorize?" + urllib.parse.urlencode({"client_id": client_id, "redirect_uri": os.environ["GITHUB_REDIRECT_URI"], "scope": scope, "state": state}), status_code=302)
    response.set_cookie("github_oauth_state", signed_state, httponly=True, secure=True, samesite="lax", max_age=600, path="/")
    return response

@router.get("/api/auth/github/callback", include_in_schema=False)
async def github_oauth_callback(request: Request, db: Annotated[AsyncSession, Depends(get_db)], state: str, code: str = "", github_oauth_state: Annotated[str | None, Cookie()] = None):
    state_data = verify_session_token(github_oauth_state or "", SECRET_KEY)
    if not state_data or not state or not state.isascii() or not secrets.compare_digest(state_data.get("oauth_state", ""), state):
        raise HTTPException(status_code=400, detail="GitHub OAuth state 无效或已过期")

    refresh = state_data.get("mode") == "refresh"
    if not code or request.query_params.get("error") or (refresh and not identity_profile.enabled()):
        response = RedirectResponse("/?error=profile_cancelled" if refresh else "/login?error=github_token_rejected", status_code=302)
        response.delete_cookie("github_oauth_state", path="/")
        return response

    github_proxy = os.getenv("GITHUB_PROXY") or os.getenv("OUTBOUND_PROXY")

    try:
        async with httpx.AsyncClient(proxy=github_proxy, timeout=15.0, headers={"Accept": "application/json", "User-Agent": "sub-egress"}) as client:
            token_response = await client.post(
                "https://github.com/login/oauth/access_token",
                data={
                    "client_id": os.environ["GITHUB_CLIENT_ID"],
                    "client_secret": os.environ["GITHUB_CLIENT_SECRET"],
                    "code": code,
                    "redirect_uri": os.environ["GITHUB_REDIRECT_URI"],
                    "state": state
                }
            )
            token_response.raise_for_status()
            access_token = token_response.json().get("access_token")
            if not access_token:
                response = RedirectResponse("/?error=profile_unavailable" if refresh else "/login?error=github_token_rejected", status_code=302)
                response.delete_cookie("github_oauth_state", path="/")
                return response
            profile_response = await client.get(
                "https://api.github.com/user",
                headers={"Authorization": f"Bearer {access_token}"}
            )
            profile_response.raise_for_status()
            profile = profile_response.json()
    except Exception:
        response = RedirectResponse("/?error=profile_unavailable" if refresh else "/login?error=github_network_error", status_code=302)
        response.delete_cookie("github_oauth_state", path="/")
        return response

    subject = str(profile["id"])
    identity_result = await db.execute(select(OAuthIdentity).where(OAuthIdentity.issuer == GITHUB_OAUTH_ISSUER, OAuthIdentity.subject == subject))
    identity = identity_result.scalar_one_or_none()
    granted = profile_response.headers.get("x-oauth-scopes", token_response.json().get("scope"))
    scopes = granted.replace(",", " ").split() if isinstance(granted, str) else None
    details = identity_profile.snapshot("github", GITHUB_OAUTH_ISSUER, profile, scopes)
    if not refresh:
        details["requested"] = ["read:user"]
    if state_data.get("mode") in {"link", "refresh"}:
        user = await interactive_cookie_user(request, db)
        if not user or user.id != state_data.get("user_id"):
            response = RedirectResponse("/login?error=session_expired", status_code=302)
            response.delete_cookie("github_oauth_state", path="/")
            return response
        if refresh and (not identity or identity.user_id != user.id or identity.provider != "github"):
            response = RedirectResponse("/?error=profile_mismatch", status_code=302)
            response.delete_cookie("github_oauth_state", path="/")
            return response
        if identity and identity.user_id != user.id:
            response = RedirectResponse("/?error=github_already_linked", status_code=302)
            response.delete_cookie("github_oauth_state", path="/")
            return response
        if not identity:
            identity = OAuthIdentity(user_id=user.id, provider="github", issuer=GITHUB_OAUTH_ISSUER, subject=subject)
            db.add(identity)
        if refresh:
            await db.rollback()
            async with httpx.AsyncClient(proxy=github_proxy, timeout=10, headers={"User-Agent": "sub-egress"}) as client:
                try:
                    async with asyncio.timeout(25):
                        await identity_profile.github_extras(client, {"Authorization": f"Bearer {access_token}"}, details)
                except TimeoutError:
                    return RedirectResponse("/?error=profile_unavailable", status_code=302)
            user = await interactive_cookie_user(request, db)
            if not user or user.id != state_data["user_id"]:
                return RedirectResponse("/login?error=session_expired", status_code=302)
            identity = await db.scalar(select(OAuthIdentity).where(
                OAuthIdentity.user_id == user.id, OAuthIdentity.provider == "github",
                OAuthIdentity.issuer == GITHUB_OAUTH_ISSUER, OAuthIdentity.subject == subject
            ).with_for_update())
            if not identity:
                return RedirectResponse("/?error=profile_mismatch", status_code=302)
            identity.profile = details
        elif not identity.profile:
            identity.profile = details
        if not refresh and not user.oauth_provider:
            user.oauth_provider = "github"
            user.oauth_id = subject
        if not refresh:
            user.last_login_at = datetime.now(UTC)
        await db.commit()
        response = RedirectResponse("/?msg=profile_updated" if refresh else "/?msg=github_linked", status_code=302)
        response.delete_cookie("github_oauth_state", path="/")
        return response
    else:
        user = await db.get(User, identity.user_id) if identity else None
        if not user:
            # 严格禁止自动创建账号！签发临时 pending token 进入二级绑定核验页
            pending_token = create_session_token(
                {"action": "github_bind", "gh_id": subject, "gh_login": profile.get("login") or subject},
                SECRET_KEY,
                600
            )
            gh_login_param = urllib.parse.quote(profile.get("login") or subject)
            response = RedirectResponse(
                f"/login?step=github_bind&token={pending_token}&gh_user={gh_login_param}",
                status_code=302
            )
            response.delete_cookie("github_oauth_state", path="/")
            return response

        if not user.is_active:
            return RedirectResponse("/login?error=account_disabled", status_code=302)

        if not identity.profile:
            identity.profile = details
        user.last_login_at = datetime.now(UTC)
        await db.commit()
        response = RedirectResponse("/", status_code=302)
        response.delete_cookie("github_oauth_state", path="/")
        set_auth_cookie(response, user)
        return response


class GitHubBindLoginPayload(BaseModel):
    pending_token: str
    username: str
    password: str


@router.post("/api/auth/github/bind-login", summary="GitHub 未关联用户二级身份校验与账号绑定")
async def github_bind_login(
    payload: GitHubBindLoginPayload,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)]
):
    token_data = verify_session_token(payload.pending_token, SECRET_KEY)
    if not token_data or token_data.get("action") != "github_bind":
        raise HTTPException(status_code=400, detail="GitHub 授权会话已过期，请重新点击 GitHub 登录")

    gh_id = str(token_data.get("gh_id", "")).strip()
    gh_login = str(token_data.get("gh_login", "")).strip()
    if not gh_id:
        raise HTTPException(status_code=400, detail="无效的 GitHub 授权标识")

    username = payload.username.strip().lower()
    password = payload.password.strip()

    stmt = select(User).where(User.username == username)
    res = await db.execute(stmt)
    user = res.scalar_one_or_none()

    if not user or not user.is_active or not user.password_hash or not verify_password(password, user.password_hash):
        raise HTTPException(status_code=400, detail="系统账号或密码验证失败。若无系统分配账号则无法登录。")

    id_stmt = select(OAuthIdentity).where(OAuthIdentity.issuer == GITHUB_OAUTH_ISSUER, OAuthIdentity.subject == gh_id)
    id_res = await db.execute(id_stmt)
    existing_identity = id_res.scalar_one_or_none()
    if existing_identity and existing_identity.user_id != user.id:
        raise HTTPException(status_code=409, detail="该 GitHub 账号已绑定至其他系统用户")

    if not existing_identity:
        details = identity_profile.snapshot("github", GITHUB_OAUTH_ISSUER, {"login": gh_login})
        details["requested"] = ["read:user"]
        db.add(OAuthIdentity(user_id=user.id, provider="github", issuer=GITHUB_OAUTH_ISSUER, subject=gh_id,
                             profile=details if gh_login and gh_login != gh_id else None))

    if not user.oauth_provider:
        user.oauth_provider = "github"
        user.oauth_id = gh_id

    user.last_login_at = datetime.now(UTC)
    await db.commit()

    set_auth_cookie(response, user)
    return {"status": "ok", "message": f"成功将 GitHub (@{gh_login}) 与已有用户 [{user.username}] 关联并登录！"}



# ==================== 身份认证 API ====================

class LoginPayload(BaseModel):
    username: str
    password: str

class RegisterPayload(BaseModel):
    username: str
    password: str

class ChangePasswordPayload(BaseModel):
    old_password: str | None = None
    new_password: str

@router.post("/api/auth/login", summary="用户账号密码登录")
async def auth_login(payload: LoginPayload, response: Response, db: Annotated[AsyncSession, Depends(get_db)]):
    u_str = payload.username
    p_str = payload.password

    # 规范拦截校验：严禁大写字母
    from .security import validate_username
    username_valid, username_error = validate_username(u_str)
    if not username_valid:
        raise HTTPException(status_code=400, detail=username_error)
    if any(c.isupper() for c in p_str):
        raise HTTPException(status_code=400, detail="密码严禁包含大写字母，请使用小写字母、数字和符号")

    stmt = select(User).where(User.username == u_str.lower())
    res = await db.execute(stmt)
    user = res.scalar_one_or_none()

    if not user:
        raise HTTPException(status_code=400, detail="用户名或密码错误")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="该账户已被管理员禁用，请联系管理员")

    if not user.password_hash or not verify_password(p_str, user.password_hash):
        raise HTTPException(status_code=400, detail="用户名或密码错误")

    user.last_login_at = datetime.now(UTC)
    await db.commit()

    token = set_auth_cookie(response, user)
    return {
        "status": "ok",
        "token": token,
        "user": {
            "id": user.id,
            "username": user.username,
            "role": user.role,
            "sub_hash_token": user.sub_hash_token,
            "subscription_title": user.subscription_title,
            "clash_mixed_port": user.clash_mixed_port,
            "clash_terminal_port": user.clash_terminal_port,
            "fake_ip_bypass_domains": user.fake_ip_bypass_domains or "",
            "custom_proxy_domains": user.custom_proxy_domains or "",
            "custom_premium_domains": user.custom_premium_domains or "",
            "custom_rules": user.custom_rules or ""
        }
    }


@router.post("/api/auth/register", summary="新用户自主注册")
async def auth_register(payload: RegisterPayload, response: Response, db: Annotated[AsyncSession, Depends(get_db)]):
    # 彻底关闭新用户自主注册功能
    raise HTTPException(
        status_code=403,
        detail="系统已关闭新用户自主注册功能，如需使用请联系系统管理员分配账号"
    )


@router.get("/api/auth/me", summary="获取当前登录用户信息")
async def auth_me(user: Annotated[User, Depends(get_current_user)], db: Annotated[AsyncSession, Depends(get_db)]):
    # 统计用户通行密钥数量
    pk_stmt = select(PasskeyCredential).where(PasskeyCredential.user_id == user.id)
    pk_res = await db.execute(pk_stmt)
    passkeys = pk_res.scalars().all()

    return {
        "id": user.id,
        "username": user.username,
        "role": user.role,
        "is_active": user.is_active,
        "has_password": bool(user.password_hash),
        "theme_mode": user.theme_mode,
        "sub_hash_token": user.sub_hash_token,
        "subscription_title": user.subscription_title,
        "clash_mixed_port": user.clash_mixed_port,
        "clash_terminal_port": user.clash_terminal_port,
        "fake_ip_bypass_domains": user.fake_ip_bypass_domains or "",
        "custom_proxy_domains": user.custom_proxy_domains or "",
        "custom_premium_domains": user.custom_premium_domains or "",
        "custom_rules": user.custom_rules or "",
        "passkeys_count": len(passkeys),
        "oauth_provider": user.oauth_provider,
        "oauth_id": user.oauth_id,
        "created_at": user.created_at.isoformat() if user.created_at else None,
        "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None
    }


@router.post("/api/auth/logout", summary="退出登录并注销会话")
async def auth_logout(response: Response):
    response.delete_cookie(key="sub_egress_session", path="/")
    return {"status": "ok", "message": "已成功退出登录"}


@router.get("/api/auth/oidc/config", include_in_schema=False)
async def oidc_config():
    return {"enabled": oidc.settings() is not None, "name": os.getenv("OIDC_DISPLAY_NAME") or "统一登录",
            "profile": identity_profile.enabled()}




@router.get("/api/auth/oidc/start", summary="发起统一登录或绑定")
async def oidc_start(request: Request, db: Annotated[AsyncSession, Depends(get_db)], mode: Literal["login", "link", "refresh"] = "login"):
    config = oidc.settings()
    if not config:
        raise HTTPException(503, "统一登录未配置")
    user_id = None
    if mode in {"link", "refresh"}:
        if mode == "refresh" and not identity_profile.enabled():
            raise HTTPException(403, "资料同步未启用")
        if request.headers.get("sec-fetch-site", "same-origin") != "same-origin":
            raise HTTPException(403, "请在账号安全页面发起绑定")
        user = await interactive_cookie_user(request, db)
        if not user:
            return oidc.finish("/login?error=session_expired")
        user_id = user.id
    return await oidc.start(config, user_id, SECRET_KEY, refresh=mode == "refresh")


@router.get(oidc.CALLBACK, include_in_schema=False)
async def oidc_callback(request: Request, db: Annotated[AsyncSession, Depends(get_db)]):
    config = oidc.settings()
    flow = oidc.read_flow(request, config, SECRET_KEY) if config else None
    if not flow:
        return oidc.finish("/login?error=oidc_invalid")
    linking = flow["user_id"] is not None
    target = "/" if linking else "/login"
    if request.query_params.get("error") or not request.query_params.get("code"):
        return oidc.finish("/?error=profile_cancelled" if flow.get("refresh") else target + "?error=oidc_cancelled")
    try:
        subject, profile = await oidc.verified_identity(config, flow, request.query_params["code"])
    except Exception:
        return oidc.finish("/?error=profile_unavailable" if flow.get("refresh") else target + "?error=oidc_invalid")
    if linking:
        user = await interactive_cookie_user(request, db)
        if not user or user.id != flow["user_id"]:
            return oidc.finish("/login?error=session_expired")
        await db.scalar(select(User.id).where(User.id == user.id).with_for_update())
    identity = await db.scalar(select(OAuthIdentity).where(
        OAuthIdentity.issuer == config.issuer, OAuthIdentity.subject == subject
    ))
    if linking:
        if flow.get("refresh"):
            if not identity or identity.user_id != user.id or identity.provider != "oidc":
                return oidc.finish("/?error=profile_mismatch")
            if not identity_profile.enabled() or not profile or not (profile["fields"].keys() - {"sub", "auth_time", "amr"}):
                return oidc.finish("/?error=profile_unavailable")
            identity.profile = profile
            await db.commit()
            return oidc.finish("/?msg=profile_updated")
        if identity and (identity.user_id != user.id or identity.provider != "oidc"):
            return oidc.finish("/?error=oidc_conflict")
        if not identity:
            existing = await db.scalar(select(OAuthIdentity.id).where(
                OAuthIdentity.user_id == user.id, OAuthIdentity.provider == "oidc"
            ))
            if existing:
                return oidc.finish("/?error=oidc_conflict")
            db.add(OAuthIdentity(user_id=user.id, provider="oidc", issuer=config.issuer, subject=subject))
            try:
                await db.commit()
            except IntegrityError:
                await db.rollback()
                return oidc.finish("/?error=oidc_conflict")
        return oidc.finish("/?msg=oidc_linked")
    if not identity or identity.provider != "oidc":
        return oidc.finish("/login?error=oidc_unlinked")
    user = await db.get(User, identity.user_id)
    if not user or not user.is_active:
        return oidc.finish("/login?error=account_disabled")
    user.last_login_at = datetime.now(UTC)
    await db.commit()
    response = oidc.finish("/")
    set_auth_cookie(response, user)
    return response


@router.post("/api/auth/change-password", summary="当前用户修改密码")
async def auth_change_password(
    payload: ChangePasswordPayload,
    user: Annotated[User, Depends(require_interactive_session)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    if user.password_hash:
        if not payload.old_password or not verify_password(payload.old_password, user.password_hash):
            raise HTTPException(status_code=400, detail="原密码错误")

    valid, msg = validate_password(payload.new_password)
    if not valid:
        raise HTTPException(status_code=400, detail=msg)

    user.password_hash = hash_password(payload.new_password)
    await db.commit()
    return {"status": "ok", "message": "密码修改成功"}


