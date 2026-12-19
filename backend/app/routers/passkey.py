import logging
import os
import secrets
import time
import urllib.parse
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import (
    APIRouter,
    Cookie,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
)
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ..api_deps import (
    require_interactive_session,
    set_auth_cookie,
)
from ..auth_webauthn import (
    encode_b64url,
    generate_challenge,
    parse_and_verify_registration,
    verify_and_consume_challenge,
    verify_authentication_assertion,
)
from ..db import get_db
from ..models import (
    PasskeyCredential,
    User,
)

logger = logging.getLogger(__name__)
router = APIRouter()

# ==================== 通行密钥 (Passkey / WebAuthn) API ====================

class PasskeyRegisterFinishPayload(BaseModel):
    id: str
    rawId: str
    type: str
    name: str | None = "我的通行密钥"
    response: dict[str, Any]

class PasskeyLoginFinishPayload(BaseModel):
    id: str
    rawId: str
    type: str
    response: dict[str, Any]


def _webauthn_site(request: Request) -> tuple[str, str]:
    origin = os.getenv("WEBAUTHN_ORIGIN", "").strip().rstrip("/")
    parsed = urllib.parse.urlsplit(origin)
    if (not parsed.hostname or parsed.username or parsed.password or parsed.path
            or parsed.query or parsed.fragment
            or (parsed.scheme != "https" and not (parsed.scheme == "http" and parsed.hostname == "localhost"))):
        raise HTTPException(status_code=503, detail="请配置有效的 WEBAUTHN_ORIGIN 后使用通行密钥")
    if request.headers.get("host", "").lower() != parsed.netloc.lower():
        raise HTTPException(status_code=400, detail="请求域名与通行密钥配置不一致")
    return parsed.hostname, origin

@router.post("/api/auth/passkey/register/start", summary="发起通行密钥注册挑战")
async def passkey_register_start(
    request: Request,
    user: Annotated[User, Depends(require_interactive_session)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    # 硬限制：每个账号最多只允许绑定 5 个通行密钥
    count_stmt = select(func.count(PasskeyCredential.id)).where(PasskeyCredential.user_id == user.id)
    pk_count = (await db.execute(count_stmt)).scalar() or 0
    if pk_count >= 5:
        raise HTTPException(
            status_code=400,
            detail="每个账号最多只允许绑定 5 个通行密钥。请在安全中心解绑多余设备后再添加新密钥。"
        )

    host, _ = _webauthn_site(request)
    challenge = generate_challenge(f"reg:{user.id}", ttl_seconds=300)

    return {
        "challenge": challenge,
        "rp": {
            "name": "订阅调度 · sub-egress",
            "id": host
        },
        "user": {
            "id": encode_b64url(str(user.id).encode("utf-8")),
            "name": user.username,
            "displayName": user.username
        },
        "pubKeyCredParams": [
            {"type": "public-key", "alg": -7},    # ES256 (P-256)
            {"type": "public-key", "alg": -257}   # RS256
        ],
        "authenticatorSelection": {
            "residentKey": "preferred",
            "userVerification": "preferred"
        },
        "timeout": 60000,
        "attestation": "none"
    }


@router.post("/api/auth/passkey/register/finish", summary="完成通行密钥注册并存储公钥")
async def passkey_register_finish(
    request: Request,
    payload: PasskeyRegisterFinishPayload,
    user: Annotated[User, Depends(require_interactive_session)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    host, origin = _webauthn_site(request)
    reg_key = f"reg:{user.id}"
    
    # 获取之前缓存的 challenge
    stored = _get_stored_challenge(reg_key)
    if not stored:
        raise HTTPException(status_code=400, detail="通行密钥注册挑战已过期，请重试")

    client_data_b64 = payload.response.get("clientDataJSON")
    attestation_b64 = payload.response.get("attestationObject")
    if not client_data_b64 or not attestation_b64:
        raise HTTPException(status_code=400, detail="缺少 WebAuthn 注册凭证数据")
    if payload.type != "public-key" or payload.id != payload.rawId:
        raise HTTPException(status_code=400, detail="通行密钥凭证标识无效")

    try:
        cred_info = parse_and_verify_registration(
            client_data_json_b64=client_data_b64,
            attestation_obj_b64=attestation_b64,
            expected_challenge=stored,
            rp_id=host,
            expected_origin=origin,
        )
        if payload.id != cred_info["credential_id"]:
            raise ValueError("WebAuthn credential ID mismatch")
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"通行密钥注册校验失败: {e}") from e

    # 消费 Challenge
    if not verify_and_consume_challenge(reg_key, stored):
        raise HTTPException(status_code=400, detail="通行密钥注册挑战已失效")

    # 硬限制：每个账号最多只允许绑定 5 个通行密钥
    count_stmt = select(func.count(PasskeyCredential.id)).where(PasskeyCredential.user_id == user.id)
    pk_count = (await db.execute(count_stmt)).scalar() or 0
    if pk_count >= 5:
        raise HTTPException(status_code=400, detail="每个账号最多只允许绑定 5 个通行密钥，已达到上限")

    # 检查是否重复注册
    stmt = select(PasskeyCredential).where(PasskeyCredential.credential_id == cred_info["credential_id"])
    res = await db.execute(stmt)
    if res.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="该通行密钥凭证已绑定过，请勿重复注册")

    passkey = PasskeyCredential(
        user_id=user.id,
        credential_id=cred_info["credential_id"],
        public_key=cred_info["public_key_pem"],
        sign_count=cred_info["sign_count"],
        name=payload.name or "我的通行密钥",
        aaguid=cred_info.get("aaguid")
    )
    db.add(passkey)
    await db.commit()

    return {"status": "ok", "message": "通行密钥绑定成功！"}


@router.post("/api/auth/passkey/login/start", summary="发起通行密钥免密登录挑战")
async def passkey_login_start(
    request: Request,
    response: Response,
    username: Annotated[str | None, Query()] = None
):
    host, origin = _webauthn_site(request)
    login_id = secrets.token_urlsafe(32)
    challenge = generate_challenge(f"login:{login_id}", ttl_seconds=300)
    response.set_cookie("webauthn_login", login_id, max_age=300, httponly=True,
                        secure=origin.startswith("https://"), samesite="strict",
                        path="/api/auth/passkey/login")

    return {
        "challenge": challenge,
        "rpId": host,
        "timeout": 60000,
        "userVerification": "preferred"
    }


@router.post("/api/auth/passkey/login/finish", summary="校验通行密钥并完成登录")
async def passkey_login_finish(
    request: Request,
    payload: PasskeyLoginFinishPayload,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    webauthn_login: Annotated[str | None, Cookie()] = None,
):
    host, origin = _webauthn_site(request)
    login_key = f"login:{webauthn_login}"
    stored = _get_stored_challenge(login_key) if webauthn_login else None
    if not stored:
        raise HTTPException(status_code=400, detail="登录挑战已失效或过期，请重新点击登录")

    client_data_b64 = payload.response.get("clientDataJSON")
    auth_data_b64 = payload.response.get("authenticatorData")
    sig_b64 = payload.response.get("signature")

    if not client_data_b64 or not auth_data_b64 or not sig_b64:
        raise HTTPException(status_code=400, detail="缺少通行密钥认证数据")
    if payload.type != "public-key" or payload.id != payload.rawId:
        raise HTTPException(status_code=400, detail="通行密钥凭证标识无效")

    # 根据 credential_id 查找绑定记录
    cred_id = payload.id
    stmt = (
        select(PasskeyCredential)
        .options(selectinload(PasskeyCredential.user))
        .where(PasskeyCredential.credential_id == cred_id)
    )
    res = await db.execute(stmt)
    passkey = res.scalar_one_or_none()
    if not passkey:
        raise HTTPException(status_code=400, detail="未找到与该设备匹配的通行密钥，请先使用密码登录后在个人安全中心绑定")

    user = passkey.user
    if not user or not user.is_active:
        raise HTTPException(status_code=403, detail="该账户已被管理员禁用，请联系管理员")

    try:
        new_sign_count = verify_authentication_assertion(
            client_data_json_b64=client_data_b64,
            authenticator_data_b64=auth_data_b64,
            signature_b64=sig_b64,
            expected_challenge=stored,
            public_key_pem=passkey.public_key,
            expected_rp_id=host,
            expected_origin=origin,
            stored_sign_count=passkey.sign_count
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"通行密钥验签失败: {e}") from e

    # 消费 challenge
    if not verify_and_consume_challenge(login_key, stored):
        raise HTTPException(status_code=400, detail="登录挑战已失效")
    response.delete_cookie("webauthn_login", path="/api/auth/passkey/login")

    passkey.sign_count = new_sign_count
    passkey.last_used_at = datetime.now(UTC)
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
            "subscription_title": user.subscription_title
        }
    }


def _get_stored_challenge(key: str) -> str | None:
    from .auth_webauthn import _CHALLENGES
    item = _CHALLENGES.get(key)
    if item and item[1] > time.time():
        return item[0]
    return None


