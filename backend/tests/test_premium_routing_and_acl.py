import base64
import json

import pytest
import yaml
from app.api import (
    SettingsPayload,
    SourceCreate,
    SourceUpdate,
    UserSettingsPayload,
    admin_create_source,
    admin_list_sources,
    admin_update_source,
    batch_ping_nodes,
    check_domain_routing,
    export_subscription,
    get_routing_overview,
    list_nodes,
    list_sources,
    ping_node_endpoint,
    toggle_shared_source_for_user,
    update_settings,
    update_user_settings,
)
from app.builder import (
    DYNAMIC_GLOBAL_GROUP_NAME,
    DYNAMIC_PREMIUM_GROUP_NAME,
    PREMIUM_GROUP_NAME,
    build_clash_config,
    build_singbox_config,
)
from app.models import Base, Node, Setting, Source, SourceUserGrant, User
from app.syncer import sync_single_source
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.requests import Request


def _ss_node(display_name: str, server: str, country_code: str, source_tier: str) -> dict:
    return {
        "display_name": display_name,
        "country_code": country_code,
        "source_tier": source_tier,
        "is_residential": source_tier == "premium",
        "config_json": {
            "type": "ss",
            "name": display_name,
            "server": server,
            "port": 443,
            "cipher": "aes-128-gcm",
            "password": "test-only-password",
        },
    }


def _collect_group_members(groups_by_name: dict[str, dict], group_name: str, visited: set[str] | None = None) -> set[str]:
    visited = visited or set()
    if group_name in visited or group_name not in groups_by_name:
        return set()
    visited.add(group_name)
    members: set[str] = set()
    for item in groups_by_name[group_name].get("proxies", []):
        if item in groups_by_name:
            members.update(_collect_group_members(groups_by_name, item, visited))
        else:
            members.add(item)
    return members


def _assert_no_group_cycles(groups_by_name: dict[str, dict]) -> None:
    state: dict[str, int] = {}

    def visit(name: str, stack: list[str]) -> None:
        if state.get(name) == 1:
            raise AssertionError(f"group cycle: {' -> '.join([*stack, name])}")
        if state.get(name) == 2:
            return
        state[name] = 1
        for member in groups_by_name[name].get("proxies", []):
            if member in groups_by_name:
                visit(member, [*stack, name])
        state[name] = 2

    for name in groups_by_name:
        if state.get(name, 0) == 0:
            visit(name, [])


@pytest.mark.asyncio
async def test_sync_uses_explicit_source_tier_not_keywords(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async def noop(*args, **kwargs):
        return None

    monkeypatch.setattr("app.syncer.ping_source_nodes", noop)

    async with factory() as db:
        standard_src = Source(
            name="Standard Airport",
            code="ST",
            url="local://std",
            source_type="local_yaml",
            tier="standard",
            is_shared=True,
            raw_content=yaml.safe_dump({
                "proxies": [{
                    "name": "🇺🇸 美国家宽住宅-01",
                    "type": "ss",
                    "server": "std.example.test",
                    "port": 443,
                    "cipher": "aes-128-gcm",
                    "password": "test-only-password",
                }]
            }),
        )
        premium_src = Source(
            name="Clean Line",
            code="PR",
            url="local://prem",
            source_type="local_yaml",
            tier="premium",
            is_shared=True,
            raw_content=yaml.safe_dump({
                "proxies": [{
                    "name": "🇯🇵 东京普通线路",
                    "type": "ss",
                    "server": "prem.example.test",
                    "port": 443,
                    "cipher": "aes-128-gcm",
                    "password": "test-only-password",
                }]
            }),
        )
        db.add_all([standard_src, premium_src])
        await db.commit()

        assert await sync_single_source(standard_src.id, db)
        assert await sync_single_source(premium_src.id, db)

        std_node = await db.scalar(select(Node).where(Node.source_id == standard_src.id))
        prem_node = await db.scalar(select(Node).where(Node.source_id == premium_src.id))
        assert std_node.is_residential is False
        assert std_node.display_name == "[ST] 🇺🇸 美国家宽住宅-01"
        assert prem_node.is_residential is True
        assert prem_node.display_name == "[PR] 🇯🇵 东京普通线路"

    await engine.dispose()


def test_clash_routing_isolates_premium_and_locks_global():
    nodes = [
        _ss_node("[SD] 🇺🇸 美国日常", "std-us.example.test", "US", "standard"),
        _ss_node("[SD] 🇯🇵 日本日常", "std-jp.example.test", "JP", "standard"),
        _ss_node("[RE] 🇺🇸 美国-01 A", "prem-1.example.test", "US", "premium"),
        _ss_node("[RE] 🇺🇸 美国-02 V", "prem-2.example.test", "US", "premium"),
    ]
    config = yaml.safe_load(build_clash_config(
        nodes,
        mixed_port=7897,
        terminal_port=7898,
        custom_proxy_domains=["openai.com"],
        custom_premium_domains=["sora.com"],
        custom_rules=["DOMAIN-SUFFIX,work-ai.example,__PREMIUM_PROXY__"],
    ))
    groups = {g["name"]: g for g in config["proxy-groups"]}
    group_order = [g["name"] for g in config["proxy-groups"]]
    _assert_no_group_cycles(groups)

    assert group_order[:4] == ["[7897] 主出站", PREMIUM_GROUP_NAME, "[7898] 副出站", "GLOBAL"]
    assert groups["GLOBAL"]["proxies"][0] == "[7897] 主出站"

    # 副出站、标准动态组、标准供应商组仍严格排除高级节点
    for std_group in ("[7898] 副出站", DYNAMIC_GLOBAL_GROUP_NAME, "[动态·美区] 🇺🇸 美国最佳低延迟", "[源·SD] 🌐 供应商 SD 专区"):
        members = _collect_group_members(groups, std_group)
        assert "[RE] 🇺🇸 美国-01 A" not in members
        assert "[RE] 🇺🇸 美国-02 V" not in members

    # 主出站默认仍走标准，但末尾追加高级组/节点供手动选择；
    # 不能包含 精选高级 本身，否则与 精选高级 -> 主出站 形成环。
    main_members = groups["[7897] 主出站"]["proxies"]
    assert main_members[0] == DYNAMIC_GLOBAL_GROUP_NAME
    assert DYNAMIC_PREMIUM_GROUP_NAME in main_members
    assert any(name.startswith("[源·RE]") for name in main_members)
    assert "[RE] 🇺🇸 美国-01 A" in main_members
    assert "[RE] 🇺🇸 美国-02 V" in main_members
    assert PREMIUM_GROUP_NAME not in main_members

    # Premium group defaults to premium fallback and includes AnyTLS first
    assert groups[PREMIUM_GROUP_NAME]["proxies"][0] == DYNAMIC_PREMIUM_GROUP_NAME
    assert groups[PREMIUM_GROUP_NAME]["proxies"][-1] == "[7897] 主出站"
    assert groups[DYNAMIC_PREMIUM_GROUP_NAME]["proxies"] == ["[RE] 🇺🇸 美国-01 A", "[RE] 🇺🇸 美国-02 V"]

    rules = config["rules"]
    assert "DOMAIN-SUFFIX,sora.com,精选高级" in rules
    assert "DOMAIN-SUFFIX,work-ai.example,精选高级" in rules
    assert "DOMAIN-SUFFIX,claude.ai,Claude" in rules
    assert "DOMAIN-SUFFIX,gemini.google.com,Gemini" in rules
    assert "DOMAIN-SUFFIX,geminiweb-pa.clients6.google.com,Gemini" in rules
    assert "DOMAIN-SUFFIX,gemini.gstatic.com,Gemini" in rules
    assert "+.tailscale.com" in config["dns"]["fake-ip-filter"]
    assert "+.ts.net" in config["dns"]["fake-ip-filter"]
    assert "DOMAIN-SUFFIX,google.com,[7897] 主出站" in rules
    assert rules[-1] == "MATCH,[7897] 主出站"
    # custom_proxy_domains overrides built-in AI rule to cheap main proxy
    assert rules.index("DOMAIN-SUFFIX,openai.com,[7897] 主出站") < rules.index("DOMAIN-SUFFIX,openai.com,OpenAI")


def test_clash_fallbacks_for_standard_only_and_premium_only():
    std_only = yaml.safe_load(build_clash_config([_ss_node("[SD] 🇯🇵 日本-01", "jp.example.test", "JP", "standard")]))
    std_groups = {g["name"]: g for g in std_only["proxy-groups"]}
    assert std_groups[PREMIUM_GROUP_NAME]["proxies"][0] == "[7897] 主出站"
    assert DYNAMIC_PREMIUM_GROUP_NAME not in std_groups
    assert PREMIUM_GROUP_NAME not in std_groups["[7897] 主出站"]["proxies"]

    prem_only = yaml.safe_load(build_clash_config([_ss_node("[RE] 🇺🇸 美国-01", "us.example.test", "US", "premium")]))
    prem_groups = {g["name"]: g for g in prem_only["proxy-groups"]}
    assert DYNAMIC_PREMIUM_GROUP_NAME in prem_groups["[7897] 主出站"]["proxies"]
    assert PREMIUM_GROUP_NAME not in prem_groups["[7897] 主出站"]["proxies"]


def test_singbox_premium_routing_parity():
    nodes = [
        _ss_node("[SD] 🇯🇵 日本日常", "std-jp.example.test", "JP", "standard"),
        _ss_node("[RE] 🇺🇸 美国高级", "prem-us.example.test", "US", "premium"),
    ]
    config = json.loads(build_singbox_config(
        nodes,
        custom_premium_domains=["sora.com"],
        custom_rules=["DOMAIN-SUFFIX,custom-ai.test,__PREMIUM_PROXY__"],
    ))
    outbounds = {o["tag"]: o for o in config["outbounds"]}
    proxy_members = outbounds["PROXY"]["outbounds"]
    assert proxy_members[0] == DYNAMIC_GLOBAL_GROUP_NAME
    assert "[RE] 🇺🇸 美国高级" in proxy_members
    assert DYNAMIC_PREMIUM_GROUP_NAME in proxy_members
    assert "PREMIUM" not in proxy_members
    assert outbounds["PREMIUM"]["default"] == DYNAMIC_PREMIUM_GROUP_NAME

    rules = config["route"]["rules"]
    assert {"domain_suffix": ["sora.com"], "outbound": "PREMIUM"} in rules
    assert {"domain_suffix": ["custom-ai.test"], "outbound": "PREMIUM"} in rules
    assert any(r.get("outbound") == "Claude" and "claude.ai" in r.get("domain_suffix", []) for r in rules)


@pytest.mark.asyncio
async def test_shared_source_whitelist_acl_and_admin_tier_updates(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async def noop_sync(source_id, db):
        return True

    async def fake_ping(host, port, ntype, timeout=2.5, **kwargs):
        return {"latency": 12.3, "status": "ok", "error": None}

    monkeypatch.setattr("app.routers.sources.sync_single_source", noop_sync)
    monkeypatch.setattr("app.routers.admin_sources.sync_single_source", noop_sync)
    monkeypatch.setattr("app.routers.nodes.ping_single_node", fake_ping)

    async with factory() as db:
        admin = User(id=1, username="admin", role="admin", sub_hash_token="admin-tok", is_active=True)
        sister = User(id=2, username="sister", role="user", sub_hash_token="sister-tok", is_active=True)
        friend = User(id=3, username="friend", role="user", sub_hash_token="friend-tok", is_active=True)
        db.add_all([admin, sister, friend])
        db.add(Setting(key="admin_premium_domains", value="sora.com"))
        await db.flush()

        create_res = await admin_create_source(
            SourceCreate(
                name="Cheap Airport",
                url="https://cheap.example.test/sub",
                tier="standard",
                share_scope="all",
            ),
            admin=admin,
            db=db,
        )
        cheap_id = create_res["id"]

        prem_res = await admin_create_source(
            SourceCreate(
                name="US Residential",
                url="https://res.example.test/sub",
                tier="premium",
                share_scope="selected",
                granted_user_ids=[1, 2],
            ),
            admin=admin,
            db=db,
        )
        prem_id = prem_res["id"]

        cheap_node = Node(
            id=101,
            source_id=cheap_id,
            original_name="JP-01",
            display_name="[CH] 🇯🇵 JP-01",
            node_type="ss",
            server="cheap.example.test",
            port=443,
            country_code="JP",
            is_residential=False,
            config_json={"type": "ss", "server": "cheap.example.test", "port": 443, "cipher": "aes-128-gcm", "password": "pw"},
        )
        prem_node = Node(
            id=102,
            source_id=prem_id,
            original_name="US-Res",
            display_name="[US] 🇺🇸 US-Res",
            node_type="ss",
            server="res.example.test",
            port=443,
            country_code="US",
            is_residential=True,
            config_json={"type": "ss", "server": "res.example.test", "port": 443, "cipher": "aes-128-gcm", "password": "pw"},
        )
        db.add_all([cheap_node, prem_node])
        await db.commit()

        # Sister sees both sources & nodes; friend sees only cheap
        sister_sources = await list_sources(user=sister, db=db)
        friend_sources = await list_sources(user=friend, db=db)
        assert {s["id"] for s in sister_sources} == {cheap_id, prem_id}
        assert {s["id"] for s in friend_sources} == {cheap_id}

        sister_nodes = await list_nodes(user=sister, db=db)
        friend_nodes = await list_nodes(user=friend, db=db)
        assert {n["id"] for n in sister_nodes["nodes"]} == {101, 102}
        assert {n["id"] for n in friend_nodes["nodes"]} == {101}

        # Friend cannot ping or toggle ungranted shared source
        with pytest.raises(HTTPException) as ping_err:
            await ping_node_endpoint(node_id=102, user=friend, db=db)
        assert ping_err.value.status_code == 404

        with pytest.raises(HTTPException) as toggle_err:
            await toggle_shared_source_for_user(source_id=prem_id, user=friend, db=db)
        assert toggle_err.value.status_code == 404

        friend_batch = await batch_ping_nodes(user=friend, db=db, payload=None)
        assert friend_batch["total"] == 1 and "101" in friend_batch["results"]

        # Export endpoints enforce ACL across all formats
        req = Request({"type": "http", "method": "GET", "path": "/c/tok", "headers": [(b"host", b"example.test")], "scheme": "https", "query_string": b""})
        sister_clash = yaml.safe_load((await export_subscription(req, db, sister.sub_hash_token, target="clash")).body)
        friend_clash = yaml.safe_load((await export_subscription(req, db, friend.sub_hash_token, target="clash")).body)
        assert {p["name"] for p in sister_clash["proxies"]} == {"[CH] 🇯🇵 JP-01", "[US] 🇺🇸 US-Res"}
        assert {p["name"] for p in friend_clash["proxies"]} == {"[CH] 🇯🇵 JP-01"}
        assert "DOMAIN-SUFFIX,sora.com,精选高级" in sister_clash["rules"]

        friend_sb = json.loads((await export_subscription(req, db, friend.sub_hash_token, target="sing-box")).body)
        assert not any(o.get("server") == "res.example.test" for o in friend_sb["outbounds"])

        friend_links = base64.b64decode((await export_subscription(req, db, friend.sub_hash_token, target="base64")).body).decode().splitlines()
        friend_ss_hosts = {
            base64.b64decode(link.removeprefix("ss://").split("#")[0]).decode().rsplit("@", 1)[1].rsplit(":", 1)[0]
            for link in friend_links
        }
        assert friend_ss_hosts == {"cheap.example.test"}

        # Admin listing includes whitelist metadata; updating tier updates existing nodes immediately
        admin_sources = await admin_list_sources(admin=admin, db=db, scope="shared")
        prem_meta = next(s for s in admin_sources if s["id"] == prem_id)
        assert prem_meta["tier"] == "premium"
        assert prem_meta["share_scope"] == "selected"
        assert prem_meta["granted_usernames"] == ["admin", "sister"]

        await admin_update_source(
            cheap_id,
            SourceUpdate(tier="premium"),
            admin=admin,
            db=db,
        )
        updated_cheap_node = await db.get(Node, 101)
        assert updated_cheap_node.is_residential is True

        # Switching share_scope back to "all" clears grant rows
        await admin_update_source(
            prem_id,
            SourceUpdate(share_scope="all"),
            admin=admin,
            db=db,
        )
        grants_left = (await db.execute(select(SourceUserGrant).where(SourceUserGrant.source_id == prem_id))).scalars().all()
        assert grants_left == []

    await engine.dispose()


@pytest.mark.asyncio
async def test_db_init_adds_tier_and_share_scope_preserving_existing_residential(monkeypatch):
    from app import db as db_module

    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async with engine.begin() as conn:
        await conn.execute(text("""
            CREATE TABLE users (
                id INTEGER PRIMARY KEY,
                username VARCHAR(64) NOT NULL UNIQUE,
                password_hash VARCHAR(255),
                role VARCHAR(32) NOT NULL DEFAULT 'user',
                is_active BOOLEAN NOT NULL DEFAULT 1,
                sub_hash_token VARCHAR(64) NOT NULL UNIQUE,
                theme_mode VARCHAR(16) NOT NULL DEFAULT 'system',
                subscription_title VARCHAR(128) NOT NULL DEFAULT 'sub-egress',
                clash_mixed_port VARCHAR(16) NOT NULL DEFAULT '7897',
                clash_terminal_port VARCHAR(16) NOT NULL DEFAULT '7898',
                custom_direct_domains TEXT DEFAULT 'corp.example.test',
                custom_proxy_domains TEXT DEFAULT '',
                custom_rules TEXT DEFAULT '',
                disabled_shared_sources TEXT DEFAULT '',
                oauth_provider VARCHAR(32),
                oauth_id VARCHAR(128),
                last_login_at TIMESTAMP,
                created_at TIMESTAMP,
                updated_at TIMESTAMP
            )
        """))
        await conn.execute(text("""
            CREATE TABLE sources (
                id INTEGER PRIMARY KEY,
                owner_user_id INTEGER,
                created_by_user_id INTEGER,
                is_shared BOOLEAN NOT NULL DEFAULT 1,
                name VARCHAR(64) NOT NULL,
                code VARCHAR(8),
                url TEXT NOT NULL,
                source_type VARCHAR(32),
                enabled BOOLEAN NOT NULL DEFAULT 1,
                status VARCHAR(32),
                error_message TEXT,
                node_count INTEGER,
                traffic_used BIGINT,
                traffic_total BIGINT,
                expire_at TIMESTAMP,
                last_sync_at TIMESTAMP,
                raw_content TEXT,
                created_at TIMESTAMP,
                updated_at TIMESTAMP
            )
        """))
        await conn.execute(text("""
            CREATE TABLE nodes (
                id INTEGER PRIMARY KEY,
                source_id INTEGER NOT NULL,
                original_name TEXT NOT NULL,
                display_name TEXT NOT NULL,
                node_type VARCHAR(32) NOT NULL,
                server VARCHAR(255) NOT NULL,
                port INTEGER NOT NULL,
                country_code VARCHAR(16),
                country_flag VARCHAR(8),
                is_residential BOOLEAN DEFAULT 0,
                config_json JSON NOT NULL,
                created_at TIMESTAMP
            )
        """))
        await conn.execute(text("INSERT INTO users (id, username, role, sub_hash_token) VALUES (1, 'admin', 'admin', 'tok')"))
        await conn.execute(text("CREATE TABLE settings (key VARCHAR(64) PRIMARY KEY, value TEXT NOT NULL, description VARCHAR(255), updated_at TIMESTAMP)"))
        await conn.execute(text("INSERT INTO settings (key, value) VALUES ('custom_direct_domains', 'legacy.example.test')"))
        await conn.execute(text("INSERT INTO sources (id, is_shared, name, url) VALUES (1, 1, 'Res', 'local://1'), (2, 1, 'Std', 'local://2')"))
        await conn.execute(text("""
            INSERT INTO nodes (id, source_id, original_name, display_name, node_type, server, port, is_residential, config_json)
            VALUES
              (1, 1, 'us', 'us', 'ss', '1.1.1.1', 443, 1, '{}'),
              (2, 2, 'jp', 'jp', 'ss', '2.2.2.2', 443, 0, '{}')
        """))

    monkeypatch.setattr(db_module, "engine", engine)
    monkeypatch.setattr(db_module, "AsyncSessionLocal", factory)
    monkeypatch.setattr(db_module, "DATABASE_URL", "sqlite+aiosqlite:///:memory:")

    await db_module.init_db()

    async with engine.begin() as conn:
        rows = (await conn.execute(text("SELECT id, tier, share_scope FROM sources ORDER BY id"))).all()
        assert rows == [(1, "premium", "all"), (2, "standard", "all")]
        u_cols = {row[1] for row in (await conn.execute(text("PRAGMA table_info(users)"))).all()}
        assert "custom_premium_domains" in u_cols
        assert "fake_ip_bypass_domains" in u_cols
        assert "custom_direct_domains" not in u_cols
        migrated_user_val = (await conn.execute(text("SELECT fake_ip_bypass_domains FROM users WHERE id = 1"))).scalar_one()
        assert migrated_user_val == "corp.example.test"
        setting_rows = dict((await conn.execute(text("SELECT key, value FROM settings"))).all())
        assert setting_rows.get("fake_ip_bypass_domains") == "legacy.example.test"
        assert "custom_direct_domains" not in setting_rows

    await engine.dispose()


@pytest.mark.asyncio
async def test_user_custom_premium_domains_and_routing_overview_check():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async with factory() as db:
        sister = User(
            id=1,
            username="sister",
            role="user",
            sub_hash_token="sister-tok",
            clash_mixed_port="7897",
            fake_ip_bypass_domains="corp.example.test, my-nas.local",
            custom_proxy_domains="openai.com",
            is_active=True,
        )
        friend = User(
            id=2,
            username="friend",
            role="user",
            sub_hash_token="friend-tok",
            clash_mixed_port="7897",
            is_active=True,
        )
        db.add_all([sister, friend])
        db.add(Setting(key="admin_premium_domains", value="sora.com"))
        await db.flush()

        std_src = Source(id=1, name="Cheap", url="local://std", is_shared=True, tier="standard", share_scope="all", enabled=True)
        prem_src = Source(id=2, name="HomeIP", url="local://prem", is_shared=False, owner_user_id=1, tier="premium", enabled=True)
        db.add_all([std_src, prem_src])
        db.add_all([
            Node(id=1, source_id=1, original_name="jp", display_name="[CH] 🇯🇵 jp", node_type="ss", server="std.test", port=443, country_code="JP", is_residential=False, config_json={"type": "ss", "server": "std.test", "port": 443, "cipher": "aes-128-gcm", "password": "pw"}),
            Node(id=2, source_id=2, original_name="us", display_name="[HM] 🇺🇸 us", node_type="ss", server="prem.test", port=443, country_code="US", is_residential=True, config_json={"type": "ss", "server": "prem.test", "port": 443, "cipher": "aes-128-gcm", "password": "pw"}),
        ])
        await db.commit()

        # User updates their own custom_premium_domains via both endpoints
        await update_settings(SettingsPayload(custom_premium_domains="my-ai.example"), user=sister, db=db)
        await update_user_settings(UserSettingsPayload(custom_premium_domains="my-ai.example\nmy-ai2.example"), user=sister, db=db)

        req = Request({"type": "http", "method": "GET", "path": "/c/tok", "headers": [(b"host", b"example.test")], "scheme": "https", "query_string": b""})
        sister_clash = yaml.safe_load((await export_subscription(req, db, sister.sub_hash_token, target="clash")).body)
        friend_clash = yaml.safe_load((await export_subscription(req, db, friend.sub_hash_token, target="clash")).body)
        sister_sb = json.loads((await export_subscription(req, db, sister.sub_hash_token, target="sing-box")).body)
        friend_sb = json.loads((await export_subscription(req, db, friend.sub_hash_token, target="sing-box")).body)

        assert "DOMAIN-SUFFIX,my-ai.example,精选高级" in sister_clash["rules"]
        assert "DOMAIN-SUFFIX,my-ai2.example,精选高级" in sister_clash["rules"]
        assert "DOMAIN-SUFFIX,my-ai.example,精选高级" not in friend_clash["rules"]
        assert any(r.get("outbound") == "PREMIUM" and "my-ai.example" in r.get("domain_suffix", []) for r in sister_sb["route"]["rules"])
        assert not any(r.get("outbound") == "PREMIUM" and "my-ai.example" in r.get("domain_suffix", []) for r in friend_sb["route"]["rules"])

        sister_overview = await get_routing_overview(user=sister, db=db)
        friend_overview = await get_routing_overview(user=friend, db=db)
        assert sister_overview["has_premium_nodes"] is True
        assert friend_overview["has_premium_nodes"] is False
        assert sister_overview["premium"]["user"] == ["my-ai.example", "my-ai2.example"]
        assert sister_overview["premium"]["admin"] == ["sora.com"]
        assert friend_overview["premium"]["user"] == []

        # URL normalization & exact priority checks
        c_chatgpt = await check_domain_routing(user=sister, db=db, query="https://ChatGPT.com/c/123?foo=1")
        assert c_chatgpt["normalized"] == "chatgpt.com"
        assert c_chatgpt["target_group"] == "OpenAI" and c_chatgpt["category"] == "premium"

        c_direct = await check_domain_routing(user=sister, db=db, query="sub.my-nas.local")
        assert c_direct["target_group"] == "DIRECT" and c_direct["category"] == "direct"

        # sister pulled openai.com back to main proxy via custom_proxy_domains
        c_override = await check_domain_routing(user=sister, db=db, query="api.openai.com")
        assert c_override["target_group"] == "[7897] 主出站" and c_override["category"] == "main"

        c_user_prem = await check_domain_routing(user=sister, db=db, query="app.my-ai.example")
        assert c_user_prem["target_group"] == "精选高级" and c_user_prem["source"] == "我的精选高级域名"

        c_admin_prem = await check_domain_routing(user=sister, db=db, query="sora.com")
        assert c_admin_prem["target_group"] == "精选高级" and c_admin_prem["source"] == "管理员精选高级域名"

        c_gemini = await check_domain_routing(user=friend, db=db, query="gemini.google.com")
        assert c_gemini["target_group"] == "Gemini" and c_gemini["effective_note"] != ""

        for gemini_sub in ("geminiweb-pa.clients6.google.com", "gemini.gstatic.com"):
            c_sub = await check_domain_routing(user=sister, db=db, query=gemini_sub)
            assert c_sub["target_group"] == "Gemini" and c_sub["category"] == "premium"

        c_google = await check_domain_routing(user=sister, db=db, query="www.google.com")
        assert c_google["target_group"] == "[7897] 主出站" and c_google["category"] == "main"

        c_ip = await check_domain_routing(user=sister, db=db, query="192.168.1.1")
        assert c_ip["target_group"] == "DIRECT" and c_ip["category"] == "direct"

        c_fallback = await check_domain_routing(user=sister, db=db, query="youtube.com")
        assert c_fallback["target_group"] == "[7897] 主出站" and c_fallback["matched_rule"] == "MATCH,[7897] 主出站"

    await engine.dispose()


@pytest.mark.asyncio
async def test_user_route_groups_crud_and_export():
    from app.api import (
        RouteGroupItem,
        RouteGroupsPayload,
        get_user_route_groups,
        reset_user_route_groups,
        update_user_route_groups,
    )

    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async with factory() as db:
        user = User(
            id=1,
            username="alice",
            role="user",
            sub_hash_token="alice-tok",
            clash_mixed_port="7897",
            is_active=True,
        )
        src = Source(id=1, name="Cheap", url="local://std", is_shared=True, tier="standard", share_scope="all", enabled=True)
        db.add_all([user, src])
        db.add(Node(id=1, source_id=1, original_name="jp", display_name="[SD] 🇯🇵 jp", node_type="ss", server="std.test", port=443, country_code="JP", is_residential=False, config_json={"type": "ss", "server": "std.test", "port": 443, "cipher": "aes-128-gcm", "password": "pw"}))
        await db.commit()

        # Default cards are returned
        res = await get_user_route_groups(user=user)
        assert res["is_custom"] is False
        assert [g["name"] for g in res["groups"]] == ["Gemini", "Claude", "OpenAI", "AI 编程"]

        # Customize Gemini to main, add custom direct card, region card, and nonexistent fallback card
        updated = await update_user_route_groups(
            RouteGroupsPayload(groups=[
                RouteGroupItem(id="gemini", name="Gemini", default_target="main", enabled=True, domains=["gemini.google.com"]),
                RouteGroupItem(id="apple", name="苹果服务", default_target="direct", enabled=True, domains=["apple.com"]),
                RouteGroupItem(id="google_jp", name="谷歌其他", default_target="[地区·日区] 🇯🇵 日本节点", enabled=True, domains=["play.google.com"]),
                RouteGroupItem(id="missing_target", name="容错测试", default_target="不存在的组", enabled=True, domains=["example.org"]),
            ]),
            user=user,
            db=db,
        )
        assert updated["is_custom"] is True

        req = Request({"type": "http", "method": "GET", "path": "/c/tok", "headers": [(b"host", b"example.test")], "scheme": "https", "query_string": b""})
        clash_cfg = yaml.safe_load((await export_subscription(req, db, user.sub_hash_token, target="clash")).body)
        groups = {g["name"]: g for g in clash_cfg["proxy-groups"]}
        assert groups["Gemini"]["proxies"][0] == "[7897] 主出站"
        assert groups["苹果服务"]["proxies"][0] == "DIRECT"
        assert groups["谷歌其他"]["proxies"][0] == "[地区·日区] 🇯🇵 日本节点"
        assert groups["[地区·日区] 🇯🇵 日本节点"]["type"] == "select"
        assert groups["[地区·日区] 🇯🇵 日本节点"]["proxies"][0] == "[动态·日区] 🇯🇵 日本最佳低延迟"
        assert len(groups["[地区·日区] 🇯🇵 日本节点"]["proxies"]) >= 2
        assert "[地区·美区] 🇺🇸 美国节点" not in groups
        assert "[地区·日区] 🇯🇵 日本节点" in groups["[7897] 主出站"]["proxies"]
        assert groups["容错测试"]["proxies"][0] == "精选高级"
        assert "DOMAIN-SUFFIX,apple.com,苹果服务" in clash_cfg["rules"]
        assert "DOMAIN-SUFFIX,play.google.com,谷歌其他" in clash_cfg["rules"]

        c_apple = await check_domain_routing(user=user, db=db, query="www.apple.com")
        assert c_apple["target_group"] == "苹果服务" and c_apple["category"] == "direct"
        c_play = await check_domain_routing(user=user, db=db, query="play.google.com")
        assert c_play["target_group"] == "谷歌其他" and "[地区·日区]" in c_play["effective_note"]

        # Reset restores defaults
        reset_res = await reset_user_route_groups(user=user, db=db)
        assert reset_res["is_custom"] is False
        assert [g["name"] for g in reset_res["groups"]] == ["Gemini", "Claude", "OpenAI", "AI 编程"]

    await engine.dispose()
