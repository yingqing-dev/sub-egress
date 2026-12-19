import pytest
import yaml
from app.api import export_subscription
from app.builder import build_clash_config
from app.models import Base, Node, Source, User
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.requests import Request


def _sample_dirty_nodes() -> list[dict]:
    return [
        {
            "display_name": "[SD] 🇩🇪 德国-02 V 1.0x",
            "country_code": "DE",
            "source_name": "SD",
            "source_tier": "standard",
            "config_json": {
                "name": "de-xhttp",
                "type": "vless",
                "server": "de.example.test",
                "port": 443,
                "uuid": "00000000-0000-4000-8000-000000000001",
                "tls": True,
                "udp": True,
                "flow": None,
                "cipher": "auto",
                "alterId": 0,
                "network": "xhttp",
                "servername": "cdn.example.test",
            },
        },
        {
            "display_name": "[MY] 🇭🇰 香港 HY2",
            "country_code": "HK",
            "source_name": "MY",
            "source_tier": "standard",
            "config_json": {
                "name": "hk-hy2",
                "type": "hysteria2",
                "server": "hk.example.test",
                "port": 27624,
                "ports": "20000-30000",
                "password": "test-only-password",
                "up": 0,
                "down": 0,
                "sni": "hk.example.test",
                "hop-interval": 30,
            },
        },
        {
            "display_name": "[RE] 🇺🇸 美国主线 AnyTLS",
            "country_code": "US",
            "source_name": "RE",
            "source_tier": "premium",
            "is_residential": True,
            "config_json": {
                "name": "us-anytls",
                "type": "anytls",
                "server": "us.example.test",
                "port": 8443,
                "password": "test-only-password",
                "sni": "us.example.test",
                "padding-scheme": "stop=7\n0=36-36\n1=112-341",
                "client-fingerprint": "chrome",
            },
        },
        {
            "display_name": "[MC] 🌐 Tailnet 通道",
            "country_code": "OTHER",
            "source_name": "MC",
            "source_tier": "standard",
            "config_json": {
                "name": "tailnet-dialer",
                "type": "tailscale",
                "auth-key": "tskey-auth-test-placeholder",
                "hostname": "test-client",
                "state-dir": "ts-state",
                "dialer_only": True,
            },
        },
        {
            "display_name": "[MC] 🌐 公司 WiFi",
            "country_code": "OTHER",
            "source_name": "MC",
            "source_tier": "standard",
            "config_json": {
                "name": "corp-socks",
                "type": "socks5",
                "server": "100.64.0.10",
                "port": 1080,
                "udp": False,
                "dialer-proxy": "tailnet-dialer",
                "manual_only": True,
            },
        },
    ]


def _assert_group_integrity(config: dict) -> None:
    proxies = config.get("proxies") or []
    groups = config.get("proxy-groups") or []
    valid = {p["name"] for p in proxies} | {g["name"] for g in groups} | {"DIRECT", "REJECT"}

    for g in groups:
        gp = g.get("proxies") or []
        assert gp, f"Empty proxy group: {g['name']}"
        missing = [x for x in gp if x not in valid]
        assert not missing, f"Group {g['name']} references missing targets: {missing}"
        if g.get("type") == "fallback":
            assert "tolerance" not in g, f"Fallback group {g['name']} should not carry tolerance"


def test_clash_and_stash_sanitize_dirty_proxy_fields():
    nodes = _sample_dirty_nodes()

    clash_cfg = yaml.safe_load(build_clash_config(nodes, client="clash", include_tailscale=True))
    stash_cfg = yaml.safe_load(build_clash_config(nodes, client="stash", include_tailscale=True))

    _assert_group_integrity(clash_cfg)
    _assert_group_integrity(stash_cfg)

    for cfg in (clash_cfg, stash_cfg):
        by_name = {p["name"]: p for p in cfg["proxies"]}
        vless = by_name["[SD] 🇩🇪 德国-02 V 1.0x"]
        assert "flow" not in vless
        assert vless["xhttp-opts"] == {"mode": "auto"}

        hy2 = by_name["[MY] 🇭🇰 香港 HY2"]
        assert "up" not in hy2 and "down" not in hy2

        anytls = by_name["[RE] 🇺🇸 美国主线 AnyTLS"]
        assert "padding-scheme" not in anytls

        corp = by_name["[MC] 🌐 公司 WiFi"]
        assert corp["dialer-proxy"] == "[MC] 🌐 Tailnet 通道"

    # Clash keeps Mihomo desktop structures
    clash_group_names = {g["name"] for g in clash_cfg["proxy-groups"]}
    assert "GLOBAL" in clash_group_names
    assert "[7898] 副出站" in clash_group_names
    assert "listeners" in clash_cfg
    assert "tun" in clash_cfg
    clash_ts = next(p for p in clash_cfg["proxies"] if p["type"] == "tailscale")
    assert clash_ts["state-dir"] == "ts-state"

    # Stash strips Mihomo-only top-level keys, GLOBAL/7898 groups, and incompatible fields
    stash_group_names = {g["name"] for g in stash_cfg["proxy-groups"]}
    assert "GLOBAL" not in stash_group_names
    assert "[7898] 副出站" not in stash_group_names
    assert "[7897] 主出站" in stash_group_names
    assert "精选高级" in stash_group_names
    for key in ("listeners", "tun", "sniffer", "find-process-mode", "unified-delay", "tcp-concurrent"):
        assert key not in stash_cfg

    stash_by_name = {p["name"]: p for p in stash_cfg["proxies"]}
    assert "state-dir" not in stash_by_name["[MC] 🌐 Tailnet 通道"]
    assert "alterId" not in stash_by_name["[SD] 🇩🇪 德国-02 V 1.0x"]
    assert "cipher" not in stash_by_name["[SD] 🇩🇪 德国-02 V 1.0x"]


def test_empty_stash_config_omits_global_and_terminal_groups():
    cfg = yaml.safe_load(build_clash_config([], client="stash"))
    names = {g["name"] for g in cfg["proxy-groups"]}
    assert "GLOBAL" not in names
    assert "[7898] 副出站" not in names
    assert "[7897] 主出站" in names


@pytest.mark.asyncio
async def test_export_subscription_target_stash_and_ua_autodetect():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async with factory() as db:
        user = User(id=1, username="alice", sub_hash_token="alice-stash-token")
        source = Source(id=1, name="SD", url="local://sd", is_shared=False, owner_user_id=1)
        db.add_all([user, source])
        db.add(
            Node(
                source_id=1,
                original_name="de-xhttp",
                display_name="[SD] 🇩🇪 德国-02 V 1.0x",
                country_code="DE",
                node_type="vless",
                server="de.example.test",
                port=443,
                config_json={
                    "name": "de-xhttp",
                    "type": "vless",
                    "server": "de.example.test",
                    "port": 443,
                    "uuid": "00000000-0000-4000-8000-000000000001",
                    "tls": True,
                    "flow": None,
                    "alterId": 0,
                    "cipher": "auto",
                    "network": "xhttp",
                },
            )
        )
        await db.commit()

        def make_request(ua: str) -> Request:
            return Request(
                {
                    "type": "http",
                    "method": "GET",
                    "path": f"/c/{user.sub_hash_token}",
                    "headers": [(b"host", b"example.test"), (b"user-agent", ua.encode())],
                    "scheme": "https",
                    "query_string": b"",
                }
            )

        # 1. Explicit target=stash
        resp_stash = await export_subscription(
            request=make_request("curl/8.0"),
            db=db,
            token=user.sub_hash_token,
            target="stash",
            type=None,
            name=None,
            title=None,
        )
        assert resp_stash.status_code == 200
        cfg_stash = yaml.safe_load(resp_stash.body.decode())
        assert "GLOBAL" not in {g["name"] for g in cfg_stash["proxy-groups"]}
        assert "listeners" not in cfg_stash

        # 2. target=clash with Stash User-Agent auto-switches to Stash mode
        resp_ua = await export_subscription(
            request=make_request("Stash/3.4.0 Clash/1.18.0"),
            db=db,
            token=user.sub_hash_token,
            target="clash",
            type=None,
            name=None,
            title=None,
        )
        assert resp_ua.status_code == 200
        cfg_ua = yaml.safe_load(resp_ua.body.decode())
        assert "GLOBAL" not in {g["name"] for g in cfg_ua["proxy-groups"]}
        assert "listeners" not in cfg_ua
        assert "alterId" not in cfg_ua["proxies"][0]

        # 3. target=clash with Mihomo/FlClash User-Agent stays full Clash mode
        resp_clash = await export_subscription(
            request=make_request("FlClash/0.8.90 clash-verge"),
            db=db,
            token=user.sub_hash_token,
            target="clash",
            type=None,
            name=None,
            title=None,
        )
        assert resp_clash.status_code == 200
        cfg_clash = yaml.safe_load(resp_clash.body.decode())
        assert "GLOBAL" in {g["name"] for g in cfg_clash["proxy-groups"]}
        assert "listeners" in cfg_clash
        assert "flow" not in cfg_clash["proxies"][0]

    await engine.dispose()


def test_tailscale_client_variants_and_hostname_override():
    nodes = _sample_dirty_nodes()
    for node in nodes:
        if node["config_json"].get("type") == "tailscale":
            node["config_json"]["hostname"] = "flclash-client"

    flclash_cfg = yaml.safe_load(build_clash_config(nodes, client="flclash"))
    _assert_group_integrity(flclash_cfg)
    assert not [p for p in flclash_cfg["proxies"] if p["type"] == "tailscale"]
    flclash_by_name = {p["name"]: p for p in flclash_cfg["proxies"]}
    assert "[MC] 🌐 公司 WiFi" in flclash_by_name
    assert "dialer-proxy" not in flclash_by_name["[MC] 🌐 公司 WiFi"]
    assert "GLOBAL" in {g["name"] for g in flclash_cfg["proxy-groups"]}
    assert "listeners" in flclash_cfg

    stash_default = yaml.safe_load(build_clash_config(nodes, client="stash"))
    assert not [p for p in stash_default["proxies"] if p["type"] == "tailscale"]
    stash_default_corp = next(p for p in stash_default["proxies"] if p["name"] == "[MC] 🌐 公司 WiFi")
    assert "dialer-proxy" not in stash_default_corp

    stash_opt_in = yaml.safe_load(build_clash_config(nodes, client="stash", include_tailscale=True))
    stash_ts = next(p for p in stash_opt_in["proxies"] if p["type"] == "tailscale")
    assert stash_ts["hostname"] == "stash-ios"
    assert "state-dir" not in stash_ts
    stash_corp = next(p for p in stash_opt_in["proxies"] if p["name"] == "[MC] 🌐 公司 WiFi")
    assert stash_corp["dialer-proxy"] == "[MC] 🌐 Tailnet 通道"

    stash_custom = yaml.safe_load(
        build_clash_config(nodes, client="stash", include_tailscale=True, ts_hostname="iphone-12-mini")
    )
    stash_custom_ts = next(p for p in stash_custom["proxies"] if p["type"] == "tailscale")
    assert stash_custom_ts["hostname"] == "iphone-12-mini"

    # Generic Mihomo (e.g. HarmonyOS ClashBox) with explicit include_tailscale + hostname
    clashbox_cfg = yaml.safe_load(
        build_clash_config(nodes, client="clash", include_tailscale=True, ts_hostname="clashbox-harmony")
    )
    clashbox_ts = next(p for p in clashbox_cfg["proxies"] if p["type"] == "tailscale")
    assert clashbox_ts["hostname"] == "clashbox-harmony"
    assert clashbox_ts["state-dir"] == "ts-state"

    # Generic Mihomo default (e.g. OpenClash router / WSL Mihomo) omits embedded tailscale safely
    desktop_cfg = yaml.safe_load(build_clash_config(nodes, client="clash"))
    assert not [p for p in desktop_cfg["proxies"] if p["type"] == "tailscale"]
    desktop_corp = next(p for p in desktop_cfg["proxies"] if p["name"] == "[MC] 🌐 公司 WiFi")
    assert "dialer-proxy" not in desktop_corp

    # Explicit include_tailscale=False also overrides stash default
    stash_no_ts = yaml.safe_load(build_clash_config(nodes, client="stash", include_tailscale=False))
    assert not [p for p in stash_no_ts["proxies"] if p["type"] == "tailscale"]
    stash_no_ts_corp = next(p for p in stash_no_ts["proxies"] if p["name"] == "[MC] 🌐 公司 WiFi")
    assert "dialer-proxy" not in stash_no_ts_corp


@pytest.mark.asyncio
async def test_export_subscription_rejects_invalid_ts_hostname():
    from app.models import Base, User
    from fastapi import HTTPException
    from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
    from sqlalchemy.orm import sessionmaker
    from starlette.requests import Request

    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with factory() as db:
        user = User(username="u2", password_hash="x", role="user", is_active=True, sub_hash_token="tok-ts-invalid")
        db.add(user)
        await db.commit()
        req = Request({"type": "http", "method": "GET", "path": "/c/tok-ts-invalid", "headers": [], "scheme": "https", "server": ("sub.example.test", 443)})
        with pytest.raises(HTTPException) as exc:
            await export_subscription(
                request=req,
                db=db,
                token=user.sub_hash_token,
                target="stash",
                ts_hostname="bad hostname!",
            )
        assert exc.value.status_code == 400

    await engine.dispose()

