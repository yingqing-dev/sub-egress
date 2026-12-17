import base64
import hashlib
import time
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
import pytest_asyncio
from app import api, identity_profile, oidc
from app.db import ensure_identity_profile, get_db
from app.models import Base, OAuthIdentity, User
from app.security import create_session_token, verify_session_token
from fastapi import FastAPI
from joserfc import jwt
from joserfc.jwk import RSAKey
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

ISSUER = "https://id.example.com"
ORIGIN = "https://sub.example.com"
START = "/api/auth/oidc/start"
SESSION = "sub_egress_session"


@pytest_asyncio.fixture
async def portal(monkeypatch):
    for name, value in {"ISSUER": ISSUER, "CLIENT_ID": "sub", "CLIENT_SECRET": "example",
                        "REDIRECT_URI": ORIGIN + oidc.CALLBACK}.items():
        monkeypatch.setenv("OIDC_" + name, value)
    app = FastAPI()
    app.include_router(api.router)
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as db:
        db.add_all([User(id=index, username=f"local{index}", sub_hash_token=f"test{index}", role="user")
                    for index in (1, 2)])
        db.add(OAuthIdentity(user_id=1, provider="github", issuer=api.GITHUB_OAUTH_ISSUER, subject="legacy"))
        await db.commit()

    async def session():
        async with factory() as db:
            yield db

    app.dependency_overrides[get_db] = session
    metadata = {"issuer": ISSUER, "authorization_endpoint": ISSUER + "/authorize",
                "token_endpoint": ISSUER + "/token", "jwks_uri": ISSUER + "/keys"}

    async def load_metadata(client):
        return metadata

    from authlib.integrations.starlette_client.apps import StarletteOAuth2App
    monkeypatch.setattr(StarletteOAuth2App, "load_server_metadata", load_metadata)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=ORIGIN) as browser:
        yield browser, factory, metadata
    await engine.dispose()


def sign_in(browser, user_id):
    browser.cookies.set(SESSION, create_session_token({"sub": user_id}, api.SECRET_KEY), domain="sub.example.com")


async def begin(browser, mode="login"):
    response = await browser.get(START, params={"mode": mode})
    assert response.status_code == 302
    params = parse_qs(urlsplit(response.headers["location"]).query)
    flow = verify_session_token(browser.cookies[oidc.COOKIE], api.SECRET_KEY)
    digest = hashlib.sha256(flow["code_verifier"].encode()).digest()
    assert params["code_challenge"] == [base64.urlsafe_b64encode(digest).decode().rstrip("=")]
    assert params["code_challenge_method"] == ["S256"]
    assert params["nonce"] == [flow["nonce"]]
    return {"state": params["state"][0], "code": "once"}


@pytest.mark.asyncio
async def test_explicit_link_login_and_conflict(portal, monkeypatch):
    browser, factory, _ = portal

    async def subject(*args):
        return "local1", None

    monkeypatch.setattr(oidc, "verified_identity", subject)
    response = await browser.get(oidc.CALLBACK, params=await begin(browser))
    assert response.headers["location"] == "/login?error=oidc_unlinked"
    assert SESSION not in browser.cookies
    for user_id, expected in [(1, "oidc_linked"), (1, "oidc_linked"), (2, "oidc_conflict")]:
        sign_in(browser, user_id)
        response = await browser.get(oidc.CALLBACK, params=await begin(browser, "link"))
        assert response.headers["location"].endswith(expected)
    browser.cookies.clear()
    params = await begin(browser)
    response = await browser.get(oidc.CALLBACK, params=params)
    assert response.headers["location"] == "/"
    assert verify_session_token(browser.cookies[SESSION], api.SECRET_KEY)["sub"] == 1
    assert oidc.COOKIE not in browser.cookies
    assert (await browser.get(oidc.CALLBACK, params=params)).headers["location"].endswith("oidc_invalid")
    async with factory() as db:
        assert await db.scalar(select(func.count(User.id))) == 2
        assert set(await db.scalars(select(OAuthIdentity.provider))) == {"github", "oidc"}
        user = await db.get(User, 1)
        assert user.sub_hash_token == "test1"
        user.is_active = False
        await db.commit()
    browser.cookies.clear()
    response = await browser.get(oidc.CALLBACK, params=await begin(browser))
    assert response.headers["location"].endswith("account_disabled") and SESSION not in browser.cookies


@pytest.mark.asyncio
async def test_cancel_state_and_switched_session(portal, monkeypatch):
    browser, factory, _ = portal
    assert (await browser.get(START + "?mode=link")).headers["location"].endswith("session_expired")
    params = await begin(browser)
    response = await browser.get(oidc.CALLBACK, params={**params, "state": "wrong"})
    assert response.headers["location"].endswith("oidc_invalid")
    params = await begin(browser)
    response = await browser.get(oidc.CALLBACK, params={**params, "error": "access_denied"})
    assert response.headers["location"].endswith("oidc_cancelled") and oidc.COOKIE not in browser.cookies

    async def subject(*args):
        return "another", None

    monkeypatch.setattr(oidc, "verified_identity", subject)
    sign_in(browser, 1)
    params = await begin(browser, "link")
    sign_in(browser, 2)
    response = await browser.get(oidc.CALLBACK, params=params)
    assert response.headers["location"].endswith("session_expired")
    async with factory() as db:
        assert await db.scalar(select(func.count(OAuthIdentity.id))) == 1
    monkeypatch.delenv("OIDC_CLIENT_SECRET")
    assert (await browser.get(START)).status_code == 503
    assert not (await browser.get("/api/auth/oidc/config")).json()["enabled"]


@pytest.mark.asyncio
async def test_signed_claims(portal, monkeypatch):
    browser, _, metadata = portal
    key = RSAKey.generate_key(2048, private=True)
    metadata["jwks"] = {"keys": [key.as_dict(private=False)]}
    now = int(time.time())
    changes = {}
    signing_key = key

    async def exchange(client, **kwargs):
        flow = verify_session_token(browser.cookies[oidc.COOKIE], api.SECRET_KEY)
        assert kwargs["code_verifier"] == flow["code_verifier"]
        claims = {"iss": ISSUER, "aud": "sub", "nonce": flow["nonce"], "sub": "person",
                  "exp": now + 300, "iat": now, **changes}
        return {"id_token": jwt.encode({"alg": "RS256"}, claims, signing_key), "access_token": "example"}

    from authlib.integrations.starlette_client.apps import StarletteOAuth2App
    monkeypatch.setattr(StarletteOAuth2App, "fetch_access_token", exchange)
    for changes in [{"iss": "https://other.example.com"}, {"nonce": "wrong"}, {"aud": "other"}, {"exp": now - 3600}, {}]:
        response = await browser.get(oidc.CALLBACK, params=await begin(browser))
        assert response.headers["location"].endswith("oidc_invalid" if changes else "oidc_unlinked")
    signing_key = RSAKey.generate_key(2048, private=True)
    response = await browser.get(oidc.CALLBACK, params=await begin(browser))
    assert response.headers["location"].endswith("oidc_invalid")


@pytest.mark.asyncio
async def test_profile_refresh_bound_user_only(portal, monkeypatch):
    browser, factory, _ = portal
    sign_in(browser, 1)
    monkeypatch.setenv("IDENTITY_PROFILE_SYNC", "false")
    assert (await browser.get(START + "?mode=refresh")).status_code == 403
    monkeypatch.setenv("IDENTITY_PROFILE_SYNC", "true")
    monkeypatch.setenv("OIDC_PROFILE_MAPPING", "display_name=custom.fullName")
    data = {"custom": {"fullName": "测试名字"}, "username": "sample", "picture": ISSUER + "/avatar.png",
            "email_verified": False, "access_token": "must-not-persist", "groups": ["test"]}
    profile = identity_profile.snapshot("oidc", ISSUER, data, ["openid", "profile"])
    subject = "original"

    async def verified(*args):
        return subject, profile

    monkeypatch.setattr(oidc, "verified_identity", verified)
    await browser.get(oidc.CALLBACK, params=await begin(browser, "link"))
    start = await browser.get(START + "?mode=refresh")
    assert parse_qs(urlsplit(start.headers["location"]).query)["scope"] == [identity_profile.OIDC_SCOPES]
    response = await browser.get(oidc.CALLBACK, params=await begin(browser, "refresh"))
    assert response.headers["location"] == "/?msg=profile_updated"
    profiles = "/api/user/identity-profiles"
    result = await browser.get(profiles)
    assert "no-store" in result.headers["cache-control"]
    saved = next(iter(result.json().values()))
    assert saved["fields"][saved["sources"]["display_name"]] == "测试名字"
    assert saved["fields"]["email_verified"] is False
    assert "must-not-persist" not in result.text
    assert "测试名字" not in (await browser.get("/api/user/identities")).text
    subject = "different"
    response = await browser.get(oidc.CALLBACK, params=await begin(browser, "refresh"))
    assert response.headers["location"] == "/?error=profile_mismatch"
    assert (await browser.get(profiles)).json() == result.json()
    assert (await browser.get(profiles, headers={"sec-fetch-site": "cross-site"})).status_code == 403
    sign_in(browser, 2)
    assert (await browser.get(profiles)).json() == {}
    browser.cookies.clear()
    assert (await browser.get(profiles, headers={"Authorization": "Bearer se_pat_test"})).status_code == 401
    async with factory() as db:
        assert await db.scalar(select(func.count(OAuthIdentity.id))) == 2


@pytest.mark.asyncio
async def test_github_pagination_restricted_scopes_and_failure():
    def handler(request):
        assert request.url.host == "api.github.com"
        if request.url.path == "/user/emails":
            page = request.url.params["page"]
            headers = {"Link": '<https://api.github.com/user/emails?page=2>; rel="next"'} if page == "1" else {}
            return httpx.Response(200, json=[{"email": f"{page}@example.com", "token": "ignored"}], headers=headers)
        raise httpx.ConnectTimeout("offline")

    profile = identity_profile.snapshot("github", "https://github.com", {
        "avatar_url": "https://avatars.githubusercontent.com.other.example/avatar",
        "login": "octocat", "followers": 0, "password": "ignored",
    }, ["read:user", "user:email"])
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        await identity_profile.github_extras(client, {}, profile)
    assert profile["extra"]["teams"] == "not_granted"
    assert profile["extra"]["social_accounts"] == "failed"
    assert len(profile["extra"]["emails"]) == 2
    assert profile["fields"] == {"login": "octocat", "followers": 0}
    assert "ignored" not in str(profile)


@pytest.mark.asyncio
async def test_upgrade_preserves_old_identity():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.execute(text("CREATE TABLE oauth_identities (id INTEGER PRIMARY KEY, subject TEXT)"))
        await conn.execute(text("INSERT INTO oauth_identities VALUES (1, 'original')"))
        await ensure_identity_profile(conn)
        await ensure_identity_profile(conn)
        assert (await conn.execute(text("SELECT subject, profile FROM oauth_identities"))).one() == ("original", None)
    await engine.dispose()


@pytest.mark.asyncio
async def test_oidc_profile_userinfo_subject_and_filter(portal, monkeypatch):
    from authlib.integrations.starlette_client.apps import StarletteOAuth2App
    _, _, metadata = portal
    metadata["userinfo_endpoint"] = ISSUER + "/userinfo"
    returned = {"sub": "wrong", "picture": ISSUER + "/image.png", "email_verified": True, "refresh_token": "excluded"}

    async def exchange(*args, **kwargs):
        return {"access_token": "example", "scope": "openid profile"}

    async def parse(*args, **kwargs):
        return {"sub": "bound", "iss": ISSUER, "aud": "sub", "name": "Signed"}

    async def userinfo(*args, **kwargs):
        return returned

    monkeypatch.setattr(StarletteOAuth2App, "fetch_access_token", exchange)
    monkeypatch.setattr(StarletteOAuth2App, "parse_id_token", parse)
    monkeypatch.setattr(StarletteOAuth2App, "userinfo", userinfo)
    flow = {"refresh": True, "nonce": "test", "code_verifier": "test"}
    with pytest.raises(ValueError, match="subject mismatch"):
        await oidc.verified_identity(oidc.settings(), flow, "test")
    returned.update(sub="bound", name="Different")
    subject, details = await oidc.verified_identity(oidc.settings(), flow, "test")
    assert subject == "bound" and details["fields"]["name"] == "Signed"
    assert details["fields"]["picture"] == ISSUER + "/image.png"
    assert "excluded" not in str(details)


@pytest.mark.asyncio
async def test_github_refresh_original_account_only(portal, monkeypatch):
    browser, factory, _ = portal
    for field in ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_REDIRECT_URI"]:
        monkeypatch.setenv(field, "sample")
    monkeypatch.setenv("IDENTITY_PROFILE_SYNC", "true")
    async with factory() as db:
        db.add(OAuthIdentity(user_id=1, provider="github", issuer=api.GITHUB_OAUTH_ISSUER, subject="123"))
        await db.commit()

    account = {"id": 124, "login": "demo", "name": "Example", "avatar_url": "https://avatars.githubusercontent.com/u/123"}

    def github(request):
        if request.url.path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "example", "scope": "read:user,user:email,read:org"})
        if request.url.path == "/user":
            return httpx.Response(200, json=account)
        return httpx.Response(200, json=[])

    client_type = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: client_type(transport=httpx.MockTransport(github)))
    sign_in(browser, 1)
    for expected in ("profile_mismatch", "profile_updated"):
        start = await browser.get("/api/auth/github/start?mode=refresh")
        query = parse_qs(urlsplit(start.headers["location"]).query)
        assert query["scope"] == [identity_profile.GITHUB_SCOPES]
        response = await browser.get("/api/auth/github/callback", params={"code": "test", "state": query["state"][0]})
        assert response.headers["location"].endswith(expected)
        account["id"] = 123
    profiles = (await browser.get("/api/user/identity-profiles")).json()
    assert len(profiles) == 1
    identity_id, profile = next(iter(profiles.items()))
    assert profile["fields"]["login"] == "demo" and profile["extra"]["teams"] == []
    assert (await browser.delete(f"/api/user/identities/{identity_id}")).status_code == 200
    assert (await browser.get("/api/user/identity-profiles")).json() == {}
