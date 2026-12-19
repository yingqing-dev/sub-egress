import logging
import secrets
from typing import Annotated

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
)
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ..api_deps import (
    get_current_admin,
    get_system_settings,
    require_interactive_admin,
)
from ..builder import (
    DEFAULT_AI_PROXY_DOMAINS,
)
from ..db import get_db
from ..models import (
    OAuthIdentity,
    PasskeyCredential,
    Setting,
    User,
)
from ..security import (
    generate_secure_password,
    hash_password,
    validate_password,
    validate_username,
)

logger = logging.getLogger(__name__)
router = APIRouter()

# ==================== 管理员管理面板 API (独立页签与专属权限) ====================

class AdminResetPasswordPayload(BaseModel):
    new_password: str | None = None

class AdminCreateUserPayload(BaseModel):
    username: str
    password: str | None = None
    role: str = "user"

class AdminGlobalRulesPayload(BaseModel):
    admin_direct_domains: str = ""
    admin_proxy_domains: str = ""
    admin_premium_domains: str = ""
    admin_rules: str = ""

class AdminGlobalSettingsPayload(BaseModel):
    default_target: str
    update_interval: int
    region_selector_countries: str | None = None

@router.get("/api/admin/settings", summary="读取管理员全局设置")
async def admin_get_settings(admin: Annotated[User, Depends(get_current_admin)], db: Annotated[AsyncSession, Depends(get_db)]):
    settings = await get_system_settings(db)
    return {
        "default_target": settings.get("default_target", "clash"),
        "update_interval": settings.get("update_interval", "12"),
        "region_selector_countries": settings.get("region_selector_countries", "JP"),
    }

@router.put("/api/admin/settings", summary="更新管理员全局设置")
async def admin_put_settings(payload: AdminGlobalSettingsPayload, admin: Annotated[User, Depends(get_current_admin)], db: Annotated[AsyncSession, Depends(get_db)]):
    if payload.default_target not in {"clash", "sing-box", "base64"} or not 1 <= payload.update_interval <= 72:
        raise HTTPException(status_code=400, detail="默认内核或更新间隔无效")
    values = {"default_target": payload.default_target, "update_interval": str(payload.update_interval)}
    if payload.region_selector_countries is not None:
        normalized_cc = ",".join(
            c.strip().upper()
            for c in payload.region_selector_countries.replace("，", ",").split(",")
            if c.strip()
        )
        values["region_selector_countries"] = normalized_cc
    for key, value in values.items():
        result = await db.execute(select(Setting).where(Setting.key == key))
        setting = result.scalar_one_or_none()
        if setting:
            setting.value = value
        else:
            db.add(Setting(key=key, value=value))
    await db.commit()
    return {"status": "ok"}

@router.get("/api/admin/rules", summary="读取管理员全局规则")
async def admin_get_rules(admin: Annotated[User, Depends(get_current_admin)], db: Annotated[AsyncSession, Depends(get_db)]):
    settings = await get_system_settings(db)
    return {
        **{key: settings.get(key, "") for key in ("admin_direct_domains", "admin_proxy_domains", "admin_premium_domains", "admin_rules")},
        "default_premium_domains": list(DEFAULT_AI_PROXY_DOMAINS),
    }

@router.put("/api/admin/rules", summary="更新管理员全局规则")
async def admin_put_rules(payload: AdminGlobalRulesPayload, admin: Annotated[User, Depends(get_current_admin)], db: Annotated[AsyncSession, Depends(get_db)]):
    for key, value in payload.model_dump().items():
        result = await db.execute(select(Setting).where(Setting.key == key))
        setting = result.scalar_one_or_none()
        if setting:
            setting.value = value.strip()
        else:
            db.add(Setting(key=key, value=value.strip()))
    await db.commit()
    return {"status": "ok"}

@router.post("/api/admin/users", summary="管理员创建用户")
async def admin_create_user(
    payload: AdminCreateUserPayload,
    admin: Annotated[User, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    valid, message = validate_username(payload.username)
    if not valid:
        raise HTTPException(status_code=400, detail=message)
    if payload.role not in {"user", "admin"}:
        raise HTTPException(status_code=400, detail="角色只能是 user 或 admin")
    password = payload.password or generate_secure_password(32)
    valid, message = validate_password(password)
    if not valid:
        raise HTTPException(status_code=400, detail=message)
    existing = await db.execute(select(User).where(User.username == payload.username))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="用户名已存在")
    user = User(
        username=payload.username,
        password_hash=hash_password(password),
        role=payload.role,
        is_active=True,
        sub_hash_token=secrets.token_hex(24),
        subscription_title="sub-egress",
        clash_mixed_port="7897",
        clash_terminal_port="7898",
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return {"id": user.id, "username": user.username, "role": user.role, "initial_password": password}

@router.get("/api/admin/users", summary="管理员查看全量用户列表")
async def admin_list_users(
    admin: Annotated[User, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(User).options(selectinload(User.passkeys), selectinload(User.identities)).order_by(User.id)
    res = await db.execute(stmt)
    users = res.scalars().all()

    results = []
    for u in users:
        # 获取所有已绑定的第三方外部身份
        user_identities = [
            {
                "id": i.id,
                "provider": i.provider,
                "subject": i.subject,
                "issuer": i.issuer,
                "created_at": i.created_at.isoformat() if i.created_at else None,
            }
            for i in u.identities
        ]
        # 兼容历史数据：若 u.oauth_provider 存在但未在 identities 中建档，平滑合并展示
        providers_set = {i.provider for i in u.identities}
        if u.oauth_provider == "github" and u.oauth_provider not in providers_set:
            providers_set.add(u.oauth_provider)
            user_identities.append({
                "id": 0,
                "provider": u.oauth_provider,
                "subject": u.oauth_id or u.username,
                "issuer": u.oauth_provider,
                "created_at": None,
            })

        effective_provider = ", ".join(sorted(providers_set)) if providers_set else None

        results.append({
            "id": u.id,
            "username": u.username,
            "role": u.role,
            "is_active": u.is_active,
            "sub_hash_token": u.sub_hash_token,
            "subscription_title": u.subscription_title,
            "clash_mixed_port": u.clash_mixed_port,
            "clash_terminal_port": u.clash_terminal_port,
            "oauth_provider": effective_provider,
            "oauth_id": u.oauth_id or (u.identities[0].subject if u.identities else None),
            "identities": user_identities,
            "passkeys_count": len(u.passkeys),
            "passkeys": [
                {
                    "id": p.id,
                    "name": p.name,
                    "created_at": p.created_at.isoformat() if p.created_at else None,
                    "last_used_at": p.last_used_at.isoformat() if p.last_used_at else None,
                    "sign_count": p.sign_count
                }
                for p in u.passkeys
            ],
            "created_at": u.created_at.isoformat() if u.created_at else None,
            "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None
        })
    return results


@router.post("/api/admin/users/{user_id}/activate", summary="管理员激活指定用户")
async def admin_activate_user(
    user_id: int,
    admin: Annotated[User, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(User).where(User.id == user_id)
    res = await db.execute(stmt)
    user = res.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")
    user.is_active = True
    await db.commit()
    return {"status": "ok", "message": f"用户 {user.username} 已激活"}


@router.post("/api/admin/users/{user_id}/deactivate", summary="管理员禁用指定用户")
async def admin_deactivate_user(
    user_id: int,
    admin: Annotated[User, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="管理员不能禁用自身账号")
    stmt = select(User).where(User.id == user_id)
    res = await db.execute(stmt)
    user = res.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")
    user.is_active = False
    await db.commit()
    return {"status": "ok", "message": f"用户 {user.username} 已禁用"}


@router.post("/api/admin/users/{user_id}/reset-password", summary="管理员重置用户级别密码")
async def admin_reset_user_password(
    user_id: int,
    payload: AdminResetPasswordPayload,
    admin: Annotated[User, Depends(require_interactive_admin)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    # 严格硬拦截：管理员严禁在管理面板重设自身密码！
    if user_id == admin.id:
        raise HTTPException(
            status_code=400,
            detail="管理员严禁在管理页面重设自身密码！若需修改自身密码请使用个人修改密码功能，若遗忘密码请通过服务器重启环境变量 RESET_ADMIN_PASSWORD 重设。"
        )

    stmt = select(User).where(User.id == user_id)
    res = await db.execute(stmt)
    user = res.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="目标用户不存在")

    if payload.new_password:
        p_valid, p_msg = validate_password(payload.new_password)
        if not p_valid:
            raise HTTPException(status_code=400, detail=p_msg)
        new_pwd = payload.new_password
    else:
        new_pwd = generate_secure_password(32)

    user.password_hash = hash_password(new_pwd)
    await db.commit()

    return {
        "status": "ok",
        "username": user.username,
        "new_password": new_pwd,
        "message": f"已成功重置用户 {user.username} 的密码！"
    }


@router.delete("/api/admin/users/{user_id}/passkeys/{key_id}", summary="管理员解绑用户的通行密钥")
async def admin_unbind_user_passkey(
    user_id: int,
    key_id: int,
    admin: Annotated[User, Depends(require_interactive_admin)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(PasskeyCredential).where(PasskeyCredential.id == key_id, PasskeyCredential.user_id == user_id)
    res = await db.execute(stmt)
    k = res.scalar_one_or_none()
    if not k:
        raise HTTPException(status_code=404, detail="未找到该通行密钥")
    await db.delete(k)
    await db.commit()
    return {"status": "ok", "message": "已成功解绑该通行密钥"}


@router.post("/api/admin/users/{user_id}/unbind-oauth", summary="管理员解绑用户的第三方授权")
async def admin_unbind_user_oauth(
    user_id: int,
    admin: Annotated[User, Depends(require_interactive_admin)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(User).where(User.id == user_id)
    res = await db.execute(stmt)
    user = res.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")
    user.oauth_provider = None
    user.oauth_id = None
    await db.execute(delete(OAuthIdentity).where(OAuthIdentity.user_id == user.id))
    await db.commit()
    return {"status": "ok", "message": f"用户 {user.username} 的第三方授权已解除"}
