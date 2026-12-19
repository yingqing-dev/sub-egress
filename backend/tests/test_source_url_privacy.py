from contextlib import asynccontextmanager

import pytest
from app.api import admin_list_sources, list_sources
from app.models import Base, Source, User
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine


@asynccontextmanager
async def create_test_env():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        session_factory = async_sessionmaker(engine, expire_on_commit=False)
        async with session_factory() as session:
            admin = User(id=1, username="admin", role="admin", sub_hash_token="admin-token", is_active=True)
            alice = User(id=2, username="alice", role="user", sub_hash_token="alice-token", is_active=True)
            session.add_all([admin, alice])

            # Shared source containing an upstream airport token in its URL
            session.add(Source(
                id=10,
                name="Platform Shared",
                url="https://shared-provider.example/sub?token=SHARED_SECRET",
                is_shared=True,
                created_by_user_id=1,
                enabled=True,
            ))
            # Alice's own private source
            session.add(Source(
                id=20,
                name="Alice Private",
                url="https://alice-provider.example/sub?token=ALICE_SECRET",
                is_shared=False,
                owner_user_id=2,
                created_by_user_id=2,
                enabled=True,
            ))
            # Admin's own private local YAML source
            session.add(Source(
                id=30,
                name="Admin Own Local",
                url="local://admin-own",
                source_type="local_yaml",
                raw_content="proxies: []",
                is_shared=False,
                owner_user_id=1,
                created_by_user_id=1,
                enabled=True,
            ))
            await session.commit()
        yield session_factory
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_shared_source_url_is_masked_for_regular_users():
    async with create_test_env() as session_factory:
        async with session_factory() as db:
            alice = await db.get(User, 2)
            sources = {s["id"]: s for s in await list_sources(user=alice, db=db)}
            shared_url = sources[10]["url"]
            private_url = sources[20]["url"]

            # Shared source: token must never reach a regular user, only scheme+host mask
            assert "SHARED_SECRET" not in shared_url
            assert shared_url.startswith("https://shared-provider.example/")
            assert shared_url.endswith("/***")

            # Own private source: real URL is needed for editing
            assert private_url == "https://alice-provider.example/sub?token=ALICE_SECRET"


@pytest.mark.asyncio
async def test_admin_never_sees_raw_private_source_url_but_manages_shared():
    async with create_test_env() as session_factory:
        async with session_factory() as db:
            admin = await db.get(User, 1)
            rows = {s["id"]: s for s in await admin_list_sources(admin=admin, db=db, scope="all")}

            # Admin manages shared sources -> real URL available for editing
            assert rows[10]["url"] == "https://shared-provider.example/sub?token=SHARED_SECRET"

            # Private tenant source must stay private even to admin -> no token, not editable
            assert "ALICE_SECRET" not in rows[20]["url"]
            assert rows[20]["url"].endswith("/***")
            assert rows[20]["can_edit"] is False
            assert rows[20]["raw_content"] is None

            # Admin's own private source -> editable with full URL and raw_content
            assert rows[30]["can_edit"] is True
            assert rows[30]["is_shared"] is False
            assert rows[30]["url"] == "local://admin-own"
            assert rows[30]["raw_content"] == "proxies: []"
