import httpx
import pytest
from app.api import (
    ProbeSourcePayload,
    SourceUpdate,
    admin_update_source,
    probe_subscription_source,
    update_source,
)
from app.models import Base, Node, Source, User
from app.syncer import (
    fetch_remote_subscription,
    get_sync_interval_seconds,
    sync_single_source,
)
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine


def test_sync_interval_defaults_and_clamps(monkeypatch):
    monkeypatch.delenv("SYNC_INTERVAL_MINUTES", raising=False)
    assert get_sync_interval_seconds() == 7200

    monkeypatch.setenv("SYNC_INTERVAL_MINUTES", "2")
    assert get_sync_interval_seconds() == 300

    monkeypatch.setenv("SYNC_INTERVAL_MINUTES", "2000")
    assert get_sync_interval_seconds() == 86400

    monkeypatch.setenv("SYNC_INTERVAL_MINUTES", "not-a-number")
    assert get_sync_interval_seconds() == 7200


PROXY = "http://proxy.example.test:7897"
URL = "https://sub.example.test"
CLASH_PAYLOAD = """proxies:
  - {name: Japan, type: ss, server: node.example.test, port: 443, cipher: aes-128-gcm, password: test-placeholder}
"""


@pytest.fixture
def subscription_requests(monkeypatch):
    routes = []
    outcomes = []
    monkeypatch.delenv("SUBSCRIPTION_SYNC_PROXY", raising=False)

    class FakeClient:
        def __init__(self, *, proxy, **kwargs):
            routes.append(proxy)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, headers=None):
            assert url == URL
            outcome = outcomes.pop(0)
            if isinstance(outcome, Exception):
                raise outcome
            return outcome

    monkeypatch.setattr("app.syncer.httpx.AsyncClient", FakeClient)
    return routes, outcomes


@pytest.mark.asyncio
async def test_fetch_remote_subscription_retries_transient_errors(subscription_requests):
    routes, outcomes = subscription_requests
    outcomes.extend([httpx.ConnectTimeout("timed out"), httpx.Response(502), httpx.Response(200, text=CLASH_PAYLOAD)])

    response = await fetch_remote_subscription(URL, backoff_seconds=(0.0, 0.0))

    assert routes == [None, None, None]
    assert response.text == CLASH_PAYLOAD


@pytest.mark.asyncio
async def test_fetch_remote_subscription_does_not_retry_404(monkeypatch, subscription_requests):
    monkeypatch.setenv("SUBSCRIPTION_SYNC_PROXY", PROXY)
    routes, outcomes = subscription_requests
    outcomes.append(httpx.Response(404))

    with pytest.raises(ValueError, match="HTTP Status 404"):
        await fetch_remote_subscription(URL, backoff_seconds=(0.0, 0.0))

    assert routes == [None]


@pytest.mark.asyncio
async def test_successful_direct_request_does_not_use_proxy(monkeypatch, subscription_requests):
    monkeypatch.setenv("SUBSCRIPTION_SYNC_PROXY", PROXY)
    routes, outcomes = subscription_requests
    outcomes.append(httpx.Response(200, text=CLASH_PAYLOAD))

    assert (await fetch_remote_subscription(URL)).text == CLASH_PAYLOAD
    assert routes == [None]


@pytest.mark.asyncio
async def test_subscription_probe_uses_proxy_after_dns_failure(monkeypatch, subscription_requests):
    monkeypatch.setenv("SUBSCRIPTION_SYNC_PROXY", PROXY)
    routes, outcomes = subscription_requests
    outcomes.extend([
        httpx.ConnectError("DNS failed"),
        httpx.Response(200, text=CLASH_PAYLOAD, headers={"profile-title": "Proxy test"}),
    ])

    result = await probe_subscription_source(ProbeSourcePayload(url=URL), user=User())

    assert routes == [None, PROXY]
    assert result["suggested_name"] == "Proxy test"
    assert result["node_count"] == 1


@pytest.mark.asyncio
async def test_sync_preserves_nodes_when_both_routes_fail(monkeypatch, subscription_requests):
    monkeypatch.setenv("SUBSCRIPTION_SYNC_PROXY", PROXY)
    routes, outcomes = subscription_requests
    outcomes.extend([httpx.ConnectTimeout("timed out"), httpx.Response(404)])
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with factory() as db:
            source = Source(name="Test source", url=URL, raw_content=CLASH_PAYLOAD, node_count=1)
            db.add(source)
            await db.flush()
            node = Node(
                source_id=source.id, original_name="Japan", display_name="Japan", node_type="ss",
                server="node.example.test", port=443, config_json={},
            )
            db.add(node)
            await db.commit()
            source_id, node_id = source.id, node.id
            assert not await sync_single_source(source_id, db)
            await db.refresh(source)
            assert source.status == "error"
            assert source.raw_content == CLASH_PAYLOAD
            assert source.node_count == 1
            assert await db.get(Node, node_id) is not None
            assert routes == [None, PROXY]
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_metadata_only_source_updates_skip_remote_sync(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    synced_ids: list[int] = []

    async def fake_sync(source_id: int, db):
        synced_ids.append(source_id)
        return True

    monkeypatch.setattr("app.routers.sources.sync_single_source", fake_sync)
    monkeypatch.setattr("app.routers.admin_sources.sync_single_source", fake_sync)

    async with factory() as db:
        admin = User(id=1, username="admin", role="admin", sub_hash_token="adm-tok", is_active=True)
        shared_src = Source(id=10, name="Shared", url="https://a.example.test/sub", is_shared=True, tier="standard")
        private_src = Source(id=11, name="Private", url="https://b.example.test/sub", is_shared=False, owner_user_id=1, tier="standard")
        db.add_all([admin, shared_src, private_src])
        await db.commit()

        await admin_update_source(10, SourceUpdate(name="Shared Renamed", tier="premium"), admin=admin, db=db)
        await update_source(11, SourceUpdate(name="Private Renamed", tier="premium"), user=admin, db=db)
        assert synced_ids == []

        # Passing unchanged URL also skips sync
        await update_source(11, SourceUpdate(url="https://b.example.test/sub"), user=admin, db=db)
        assert synced_ids == []

        # Changing URL triggers sync
        await admin_update_source(10, SourceUpdate(url="https://a2.example.test/sub"), admin=admin, db=db)
        await update_source(11, SourceUpdate(url="https://b2.example.test/sub"), user=admin, db=db)
        assert synced_ids == [10, 11]

    await engine.dispose()
