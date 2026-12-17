from contextlib import asynccontextmanager

import httpx
import pytest
from app.api import (
    admin_list_users,
    router,
    user_list_identities,
    user_unlink_identity,
)
from app.models import Base, OAuthIdentity, User
from fastapi import FastAPI, HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine


@asynccontextmanager
async def create_test_env():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        session_factory = async_sessionmaker(engine, expire_on_commit=False)
        async with session_factory() as session:
            # 用户 1: admin (已设置密码)
            admin = User(
                id=1,
                username="admin",
                role="admin",
                sub_hash_token="admin-token",
                password_hash="pbkdf2:sha256:200000$fakepasswordhash",
                is_active=True,
            )
            # 用户 2: pkman (普通用户，有密码，无第三方账号)
            pkman = User(
                id=2,
                username="pkman",
                role="user",
                sub_hash_token="pkman-token",
                password_hash="pbkdf2:sha256:200000$fakepasswordhash",
                is_active=True,
            )
            # 用户 3: bob (已绑定 OIDC 账号)
            bob = User(
                id=3,
                username="bob",
                role="user",
                sub_hash_token="bob-token",
                password_hash="pbkdf2:sha256:200000$fakepasswordhash",
                oauth_provider="oidc",
                oauth_id="bob_sso",
                is_active=True,
            )
            session.add_all([admin, pkman, bob])
            session.add(
                OAuthIdentity(
                    id=1,
                    user_id=3,
                    provider="oidc",
                    issuer="https://id.example.com",
                    subject="oidc-uid-bob",
                )
            )
            await session.commit()
        yield session_factory
    finally:
        await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize(("method", "path"), [
    ("GET", "/api/auth/sso/start"),
    ("GET", "/api/auth/sso/callback"),
    ("POST", "/api/user/bind-oauth"),
])
async def test_retired_proxy_routes_are_unavailable(method, path):
    app = FastAPI()
    app.include_router(router)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://example.org") as client:
        response = await client.request(method, path)
        assert response.status_code == 404
        assert not response.cookies


@pytest.mark.asyncio
async def test_retired_provider_not_recreated():
    async with create_test_env() as session_factory:
        async with session_factory() as session:
            pkman = await session.get(User, 2)
            pkman.oauth_provider = "retired"
            pkman.oauth_id = "legacy-id"
            await session.commit()
            assert await user_list_identities(user=pkman, db=session) == []


@pytest.mark.asyncio
async def test_user_list_identities_returns_subject_and_migrates_legacy():
    """验证列表接口返回中包含 subject 字段（修复前端渲染为空的问题），并兼容补齐 legacy 数据"""
    async with create_test_env() as session_factory:
        async with session_factory() as session:
            # 创建一个只有 legacy oauth 字段但无 OAuthIdentity 的用户
            legacy_user = User(
                id=4,
                username="legacyuser",
                role="user",
                sub_hash_token="legacy-token",
                password_hash="pbkdf2:sha256:200000$fakepasswordhash",
                oauth_provider="github",
                oauth_id="legacy_sso_id",
                is_active=True,
            )
            session.add(legacy_user)
            await session.commit()

            identities = await user_list_identities(user=legacy_user, db=session)
            assert len(identities) == 1
            assert identities[0]["provider"] == "github"
            assert identities[0]["issuer"] == "https://github.com"
            # 关键：检查 subject 字段存在且非空
            assert identities[0]["subject"] == "legacy_sso_id"
            assert identities[0]["id"] is not None


@pytest.mark.asyncio
async def test_user_unlink_identity_cleans_both_tables():
    """验证解绑身份时，同步清理 OAuthIdentity 与 User.oauth_provider 字段"""
    async with create_test_env() as session_factory:
        async with session_factory() as session:
            bob = await session.get(User, 3)
            identities = await user_list_identities(user=bob, db=session)
            identity_id = identities[0]["id"]

            res = await user_unlink_identity(identity_id=identity_id, user=bob, db=session)
            assert res["status"] == "ok"

            # 验证两表均已清理
            assert bob.oauth_provider is None
            assert bob.oauth_id is None
            identities_after = await user_list_identities(user=bob, db=session)
            assert len(identities_after) == 0


@pytest.mark.asyncio
async def test_prevent_unlinking_last_login_method_when_no_password():
    """验证安全防自锁：若用户没有本地密码且没有通行密钥，禁止解绑唯一的外部身份"""
    async with create_test_env() as session_factory:
        async with session_factory() as session:
            oauth_only_user = User(
                id=5,
                username="nopassuser",
                role="user",
                sub_hash_token="nopass-token",
                password_hash=None,  # 无密码
                oauth_provider="oidc",
                oauth_id="nopass_sso",
                is_active=True,
            )
            session.add(oauth_only_user)
            id_entry = OAuthIdentity(
                id=50,
                user_id=5,
                provider="oidc",
                issuer="https://id.example.com",
                subject="nopass_sso_sub",
            )
            session.add(id_entry)
            await session.commit()

            with pytest.raises(HTTPException) as exc_info:
                await user_unlink_identity(identity_id=50, user=oauth_only_user, db=session)

            assert exc_info.value.status_code == 400
            assert "请先设置密码或绑定其他通行密钥" in exc_info.value.detail


@pytest.mark.asyncio
async def test_admin_list_users_displays_all_identities():
    """验证管理员用户大盘能够正确加载并展示所有第三方外部身份 (解决 GitHub 绑定后显示为未绑定的 Bug)"""
    async with create_test_env() as session_factory:
        async with session_factory() as session:
            admin = await session.get(User, 1)
            # 为 admin 绑定 GitHub
            session.add(
                OAuthIdentity(
                    id=77,
                    user_id=1,
                    provider="github",
                    issuer="https://github.com",
                    subject="128617637",
                )
            )
            await session.commit()

            users_list = await admin_list_users(admin=admin, db=session)
            admin_item = next(u for u in users_list if u["id"] == 1)
            assert admin_item["oauth_provider"] == "github"
            assert len(admin_item["identities"]) == 1
            assert admin_item["identities"][0]["provider"] == "github"
            assert admin_item["identities"][0]["subject"] == "128617637"

            # bob 绑定了 OIDC
            bob_item = next(u for u in users_list if u["id"] == 3)
            assert "oidc" in bob_item["oauth_provider"]
            assert len(bob_item["identities"]) >= 1
            assert bob_item["identities"][0]["subject"] == "oidc-uid-bob"
