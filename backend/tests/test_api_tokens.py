from datetime import UTC, datetime, timedelta

import httpx
import pytest
from app.api import SECRET_KEY, get_db, router
from app.models import ApiToken, Base, User
from app.security import API_TOKEN_PREFIX, create_session_token, hash_api_token
from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine


async def _make_test_app():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    app = FastAPI()
    app.include_router(router)

    async def override_get_db():
        async with factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    return app, engine, factory


@pytest.mark.asyncio
async def test_api_token_lifecycle_permissions_and_high_risk_blocks():
    app, engine, factory = await _make_test_app()
    try:
        async with factory() as db:
            admin = User(id=1, username="admin", role="admin", sub_hash_token="adm-sub", is_active=True)
            alice = User(id=2, username="alice", role="user", sub_hash_token="ali-sub", is_active=True)
            db.add_all([admin, alice])
            await db.commit()

        admin_cookie = create_session_token({"sub": 1, "username": "admin", "role": "admin"}, SECRET_KEY)
        alice_cookie = create_session_token({"sub": 2, "username": "alice", "role": "user"}, SECRET_KEY)

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            # 1. Validation & creation via interactive session cookie
            bad_name = await client.post(
                "/api/user/api-tokens",
                json={"name": "   "},
                cookies={"sub_egress_session": admin_cookie},
            )
            assert bad_name.status_code == 400

            create_resp = await client.post(
                "/api/user/api-tokens",
                json={"name": "Mac15-Agent", "expires_in_days": 90},
                cookies={"sub_egress_session": admin_cookie},
            )
            assert create_resp.status_code == 200
            created = create_resp.json()
            raw_admin_pat = created["token"]
            assert raw_admin_pat.startswith(API_TOKEN_PREFIX)
            assert created["token_prefix"] == raw_admin_pat[:14]

            # Database stores SHA-256 hash only, never plaintext
            async with factory() as db:
                row = await db.scalar(select(ApiToken).where(ApiToken.id == created["id"]))
                assert row is not None
                assert row.token_hash == hash_api_token(raw_admin_pat)
                assert row.token_hash != raw_admin_pat
                assert row.last_used_at is None

            # 2. Admin PAT works on normal user + admin operational APIs and records last_used_at
            pat_headers = {"Authorization": f"Bearer {raw_admin_pat}"}
            me_resp = await client.get("/api/auth/me", headers=pat_headers)
            assert me_resp.status_code == 200 and me_resp.json()["username"] == "admin"

            chk_resp = await client.get("/api/routing/check", params={"query": "gemini.google.com"}, headers=pat_headers)
            assert chk_resp.status_code == 200 and chk_resp.json()["target_group"] == "Gemini"

            rules_resp = await client.get("/api/admin/rules", headers=pat_headers)
            assert rules_resp.status_code == 200

            put_rules = await client.put(
                "/api/admin/rules",
                json={
                    "admin_direct_domains": "corp.example.test",
                    "admin_proxy_domains": "",
                    "admin_premium_domains": "sora.com",
                    "admin_rules": "",
                },
                headers=pat_headers,
            )
            assert put_rules.status_code == 200

            async with factory() as db:
                row = await db.scalar(select(ApiToken).where(ApiToken.id == created["id"]))
                assert row.last_used_at is not None

            # 3. High-risk endpoints reject PAT with 403
            for method, path, body in (
                ("GET", "/api/user/api-tokens", None),
                ("POST", "/api/user/api-tokens", {"name": "nested"}),
                ("DELETE", f"/api/user/api-tokens/{created['id']}", None),
                ("POST", "/api/auth/change-password", {"new_password": "a" * 24}),
                ("POST", "/api/auth/passkey/register/start", None),
                ("DELETE", "/api/user/passkeys/1", None),
                ("DELETE", "/api/user/identities/1", None),
                ("POST", "/api/admin/users/2/reset-password", {}),
                ("DELETE", "/api/admin/users/2/passkeys/1", None),
                ("POST", "/api/admin/users/2/unbind-oauth", None),
            ):
                resp = await client.request(method, path, json=body, headers=pat_headers)
                assert resp.status_code == 403, f"Expected 403 for {method} {path}, got {resp.status_code}"

            # 4. Non-admin PAT can use own operational endpoints, gets 403 on admin endpoints
            alice_pat_resp = await client.post(
                "/api/user/api-tokens",
                json={"name": "alice-script"},
                cookies={"sub_egress_session": alice_cookie},
            )
            alice_pat = alice_pat_resp.json()["token"]
            alice_headers = {"Authorization": f"Bearer {alice_pat}"}

            assert (await client.get("/api/sources", headers=alice_headers)).status_code == 200
            assert (await client.get("/api/admin/rules", headers=alice_headers)).status_code == 403

            # 5. Revoked PAT returns 401
            rev_resp = await client.delete(
                f"/api/user/api-tokens/{created['id']}",
                cookies={"sub_egress_session": admin_cookie},
            )
            assert rev_resp.status_code == 200
            assert (await client.get("/api/auth/me", headers=pat_headers)).status_code == 401

            # 6. Expired PAT returns 401
            async with factory() as db:
                alice_row = await db.scalar(select(ApiToken).where(ApiToken.token_hash == hash_api_token(alice_pat)))
                alice_row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
                await db.commit()
            assert (await client.get("/api/auth/me", headers=alice_headers)).status_code == 401

            # 7. Deactivated user PAT returns 401 & 10-token cap enforced
            fresh_alice = await client.post(
                "/api/user/api-tokens",
                json={"name": "alice-fresh"},
                cookies={"sub_egress_session": alice_cookie},
            )
            fresh_tok = fresh_alice.json()["token"]
            async with factory() as db:
                u = await db.get(User, 2)
                u.is_active = False
                await db.commit()
            assert (await client.get("/api/auth/me", headers={"Authorization": f"Bearer {fresh_tok}"})).status_code == 401

            # Re-enable alice and fill up to 10 active tokens
            async with factory() as db:
                u = await db.get(User, 2)
                u.is_active = True
                await db.commit()
            for idx in range(8):
                r = await client.post(
                    "/api/user/api-tokens",
                    json={"name": f"extra-{idx}"},
                    cookies={"sub_egress_session": alice_cookie},
                )
                assert r.status_code == 200
            cap_resp = await client.post(
                "/api/user/api-tokens",
                json={"name": "over-limit"},
                cookies={"sub_egress_session": alice_cookie},
            )
            assert cap_resp.status_code == 400
    finally:
        await engine.dispose()
