import ssl

import httpx
import pytest
from app.api import ProbeSourcePayload, _mask_source_url, probe_subscription_source
from app.models import Base, Node, Source, User
from app.syncer import (
    _resolve_tls_verify_sni,
    ping_single_node,
    split_source_urls,
    sync_single_source,
)
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

VLESS_URL = "https://sub.example.test/sub/secret-token-1?type=clash"
ANYTLS_URL = "https://sub.example.test/sub/secret-token-1/anytls?type=clash"

VLESS_YAML = """proxies:
  - {name: "美国 RCN · 主线", type: vless, server: p3.example.test, port: 443, uuid: "00000000-0000-0000-0000-000000000001", tls: true}
  - {name: "美国 RCN · 备用", type: vless, server: p3-b.example.test, port: 443, uuid: "00000000-0000-0000-0000-000000000001", tls: true}
"""

ANYTLS_YAML = """proxies:
  - {name: "美国 RCN · 主线 AnyTLS", type: anytls, server: p3.example.test, port: 8443, password: "test-password", sni: p3.example.test}
  - {name: "美国 RCN · 备用 AnyTLS", type: anytls, server: p3-b.example.test, port: 8443, password: "test-password", sni: p3-b.example.test}
"""

SAME_NAME_ANYTLS_YAML = """proxies:
  - {name: "美国 RCN · 主线", type: anytls, server: p3.example.test, port: 8443, password: "test-password", sni: p3.example.test}
"""


@pytest.mark.asyncio
async def test_multi_url_source_merges_nodes_and_counts_traffic_once(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async def fake_fetch(url, **kwargs):
        headers = {"subscription-userinfo": "upload=100; download=200; total=1000; expire=1900000000"}
        if url == VLESS_URL:
            return httpx.Response(200, text=VLESS_YAML, headers=headers)
        if url == ANYTLS_URL:
            return httpx.Response(200, text=ANYTLS_YAML, headers=headers)
        raise AssertionError(f"Unexpected URL: {url}")

    monkeypatch.setattr("app.syncer.fetch_remote_subscription", fake_fetch)
    monkeypatch.setattr("app.syncer.ping_source_nodes", lambda source_id: _noop())

    async with session_factory() as session:
        src = Source(
            name="RESIP纯净住宅IP",
            code="RE",
            url=f"  {VLESS_URL}\n\n{ANYTLS_URL}\n{VLESS_URL}  ",
            is_shared=True,
            tier="premium",
        )
        session.add(src)
        await session.commit()

        ok = await sync_single_source(src.id, session)
        assert ok is True

        await session.refresh(src)
        assert src.status == "healthy"
        assert src.error_message is None
        assert src.node_count == 4
        # 同套餐多条链接只计一次流量，不能翻倍成 600 / 2000
        assert src.traffic_used == 300
        assert src.traffic_total == 1000

        nodes = (await session.execute(select(Node).where(Node.source_id == src.id))).scalars().all()
        assert len(nodes) == 4
        assert {(n.node_type, n.port) for n in nodes} == {("vless", 443), ("anytls", 8443)}

    await engine.dispose()


@pytest.mark.asyncio
async def test_multi_url_source_disambiguates_identical_node_names_across_protocols(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async def fake_fetch(url, **kwargs):
        if url == VLESS_URL:
            return httpx.Response(200, text=VLESS_YAML)
        if url == ANYTLS_URL:
            return httpx.Response(200, text=SAME_NAME_ANYTLS_YAML)
        raise AssertionError(f"Unexpected URL: {url}")

    monkeypatch.setattr("app.syncer.fetch_remote_subscription", fake_fetch)
    monkeypatch.setattr("app.syncer.ping_source_nodes", lambda source_id: _noop())

    async with session_factory() as session:
        src = Source(
            name="RESIP纯净住宅IP",
            code="RE",
            url=f"{VLESS_URL}\n{ANYTLS_URL}",
            is_shared=True,
            tier="premium",
        )
        session.add(src)
        await session.commit()

        assert await sync_single_source(src.id, session) is True
        nodes = (await session.execute(select(Node).where(Node.source_id == src.id))).scalars().all()
        display_names = [n.display_name for n in nodes]
        assert len(display_names) == 3
        assert len(set(display_names)) == 3
        assert any(name.endswith("ANYTLS") for name in display_names)

    await engine.dispose()


@pytest.mark.asyncio
async def test_multi_url_source_keeps_healthy_nodes_on_partial_failure(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async def fake_fetch(url, **kwargs):
        if url == VLESS_URL:
            return httpx.Response(200, text=VLESS_YAML)
        raise ValueError("HTTP Status 502")

    monkeypatch.setattr("app.syncer.fetch_remote_subscription", fake_fetch)
    monkeypatch.setattr("app.syncer.ping_source_nodes", lambda source_id: _noop())

    async with session_factory() as session:
        src = Source(
            name="RESIP纯净住宅IP",
            code="RE",
            url=f"{VLESS_URL}\n{ANYTLS_URL}",
            is_shared=True,
            tier="premium",
        )
        session.add(src)
        await session.commit()

        assert await sync_single_source(src.id, session) is True
        await session.refresh(src)
        assert src.status == "healthy"
        assert src.node_count == 2
        assert src.error_message is not None
        assert "部分链接同步失败 (1/2)" in src.error_message
        assert "secret-token-1" not in src.error_message

    await engine.dispose()


@pytest.mark.asyncio
async def test_probe_multi_url_merges_nodes_and_counts_traffic_once(monkeypatch):
    async def fake_fetch(url, **kwargs):
        headers = {
            "subscription-userinfo": "upload=50; download=150; total=500",
            "profile-title": "RESIP",
        }
        if url == VLESS_URL:
            return httpx.Response(200, text=VLESS_YAML, headers=headers)
        if url == ANYTLS_URL:
            return httpx.Response(200, text=ANYTLS_YAML, headers=headers)
        raise AssertionError(f"Unexpected URL: {url}")

    monkeypatch.setattr("app.routers.sources.fetch_remote_subscription", fake_fetch)
    dummy_user = User(id=1, username="tester", password_hash="x", role="user")

    res = await probe_subscription_source(
        ProbeSourcePayload(url=f"{VLESS_URL}\n{ANYTLS_URL}"),
        user=dummy_user,
    )
    assert res["success"] is True
    assert res["suggested_name"] == "RESIP"
    assert res["node_count"] == 4
    assert res["traffic_used"] == 200
    assert res["traffic_total"] == 500


def test_split_and_mask_multi_url():
    raw = f"  {VLESS_URL}\n\n{ANYTLS_URL}  \n{VLESS_URL}"
    assert split_source_urls(raw) == [VLESS_URL, ANYTLS_URL]
    masked = _mask_source_url(raw)
    assert masked == "https://sub.example.test/***\nhttps://sub.example.test/***"
    assert "secret-token-1" not in masked


def test_resolve_tls_verify_sni_rules():
    assert _resolve_tls_verify_sni("p3.example.test", "anytls", {"sni": "p3.example.test"}) == "p3.example.test"
    assert _resolve_tls_verify_sni("p3.example.test", "trojan", {}) == "p3.example.test"
    assert _resolve_tls_verify_sni("p3.example.test", "vless", {"tls": True, "servername": "sni.example.test"}) == "sni.example.test"
    assert _resolve_tls_verify_sni("p3.example.test", "vless", {"tls": True, "reality-opts": {"public-key": "abc"}}) is None
    assert _resolve_tls_verify_sni("p3.example.test", "anytls", {"sni": "p3.example.test", "skip-cert-verify": True}) is None
    assert _resolve_tls_verify_sni("p3.example.test", "hysteria2", {"sni": "p3.example.test"}) is None


@pytest.mark.asyncio
async def test_ping_single_node_reports_tls_cert_error(monkeypatch):
    calls = []

    class FakeWriter:
        def close(self):
            pass

        async def wait_closed(self):
            pass

    async def fake_open_connection(host, port, **kwargs):
        calls.append((host, port, kwargs))
        if kwargs.get("ssl") is not None:
            raise ssl.SSLCertVerificationError(1, "certificate has expired")
        return None, FakeWriter()

    monkeypatch.setattr("app.ping_worker.asyncio.open_connection", fake_open_connection)

    res_expired = await ping_single_node(
        "p3.example.test",
        8443,
        "anytls",
        config={"type": "anytls", "sni": "p3.example.test"},
    )
    assert res_expired["status"] == "tls_error"
    assert res_expired["latency"] is None
    assert "expired" in (res_expired["error"] or "")
    assert calls[-1][2]["server_hostname"] == "p3.example.test"

    res_skip = await ping_single_node(
        "p3.example.test",
        8443,
        "anytls",
        config={"type": "anytls", "sni": "p3.example.test", "skip-cert-verify": True},
    )
    assert res_skip["status"] == "ok"
    assert res_skip["latency"] is not None
    assert "ssl" not in calls[-1][2]


async def _noop():
    return None
