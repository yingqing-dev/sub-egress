import os
import secrets
from dataclasses import dataclass
from urllib.parse import urlsplit

from authlib.integrations.starlette_client import OAuth
from fastapi import HTTPException, Request
from fastapi.responses import RedirectResponse

from . import identity_profile
from .security import create_session_token, verify_session_token

COOKIE = "__Host-sub-egress-oidc"
CALLBACK = "/api/auth/oidc/callback"


@dataclass(frozen=True)
class Settings:
    issuer: str
    client_id: str
    client_secret: str
    redirect_uri: str


def settings() -> Settings | None:
    values = [os.getenv(f"OIDC_{name}", "").strip() for name in ("ISSUER", "CLIENT_ID", "CLIENT_SECRET", "REDIRECT_URI")]
    if not all(values):
        return None
    config = Settings(*values)
    for address in (config.issuer, config.redirect_uri):
        parsed = urlsplit(address)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.query or parsed.fragment:
            return None
    if urlsplit(config.redirect_uri).path != CALLBACK or len(config.issuer) > 255:
        return None
    return config


async def client_for(config: Settings):
    client = OAuth().register(
        "oidc", client_id=config.client_id, client_secret=config.client_secret,
        server_metadata_url=config.issuer.rstrip("/") + "/.well-known/openid-configuration",
        client_kwargs={"scope": "openid", "code_challenge_method": "S256", "timeout": 10},
    )
    metadata = await client.load_server_metadata()
    if metadata.get("issuer") != config.issuer:
        raise ValueError("OIDC issuer mismatch")
    for field in ("authorization_endpoint", "token_endpoint", "jwks_uri"):
        if urlsplit(metadata[field]).scheme != "https":
            raise ValueError("Invalid OIDC endpoint")
    metadata["id_token_signing_alg_values_supported"] = ["RS256"]
    return client


async def start(config: Settings, user_id: int | None, signing_key: str, *, refresh=False) -> RedirectResponse:
    try:
        client = await client_for(config)
        scope = identity_profile.OIDC_SCOPES if refresh else "openid"
        params = await client.create_authorization_url(config.redirect_uri, scope=scope)
    except Exception:
        raise HTTPException(503, "暂时无法连接统一登录服务") from None
    response = RedirectResponse(params.pop("url"), status_code=302, headers={"Cache-Control": "no-store"})
    params.update(user_id=user_id, issuer=config.issuer, client_id=config.client_id, refresh=refresh)
    response.set_cookie(COOKIE, create_session_token(params, signing_key, 600), secure=True,
                        httponly=True, samesite="lax", max_age=600, path="/")
    return response


def read_flow(request: Request, config: Settings, signing_key: str) -> dict | None:
    flow = verify_session_token(request.cookies.get(COOKIE, ""), signing_key)
    state = request.query_params.get("state", "")
    if not flow or not state or not state.isascii() or not secrets.compare_digest(flow.get("state", ""), state):
        return None
    if flow.get("issuer") != config.issuer or flow.get("client_id") != config.client_id:
        return None
    return flow


async def verified_identity(config: Settings, flow: dict, code: str) -> tuple[str, dict | None]:
    client = await client_for(config)
    token = await client.fetch_access_token(redirect_uri=config.redirect_uri, code=code,
                                            code_verifier=flow["code_verifier"], grant_type="authorization_code")
    claims = await client.parse_id_token(token, nonce=flow["nonce"], leeway=30)
    if not claims or claims.get("iss") != config.issuer or claims.get("aud") not in (config.client_id, [config.client_id]):
        raise ValueError("Unexpected OIDC identity")
    subject = claims.get("sub")
    if not isinstance(subject, str) or not subject.strip() or len(subject) > 255:
        raise ValueError("Invalid OIDC subject")
    if not flow.get("refresh"):
        return subject, None
    metadata = await client.load_server_metadata()
    claims = dict(claims)
    status = "not_provided"
    if metadata.get("userinfo_endpoint", "").startswith("https://") and token.get("access_token"):
        try:
            info = await client.userinfo(token=token)
        except Exception:
            status = "failed"
        else:
            if info.get("sub") != subject:
                raise ValueError("UserInfo subject mismatch")
            claims = {**info, **claims}
            status = "ok"
    scopes = token.get("scope")
    profile = identity_profile.snapshot("oidc", config.issuer, claims, scopes.split() if isinstance(scopes, str) else None)
    profile["userinfo"] = status
    return subject, profile


def finish(target: str) -> RedirectResponse:
    response = RedirectResponse(target, status_code=302, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    response.delete_cookie(COOKIE, secure=True, httponly=True, path="/")
    return response
