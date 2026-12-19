import json

import yaml
from app.builder import (
    DEFAULT_GOOGLE_PROXY_DOMAINS,
    PREMIUM_GROUP_NAME,
    build_clash_config,
    build_singbox_config,
)


def _sample_node():
    return {
        "display_name": "[RE] 🇺🇸 US-01",
        "country_code": "US",
        "is_residential": True,
        "config_json": {
            "type": "ss",
            "name": "us-01",
            "server": "us.example.test",
            "port": 443,
            "cipher": "aes-128-gcm",
            "password": "test-only-password",
        },
    }


def test_clash_default_google_rules_order_and_port_binding():
    rendered = build_clash_config(
        [_sample_node()],
        mixed_port=8897,
        fake_ip_bypass_domains=["corp.example.test"],
    )
    config = yaml.safe_load(rendered)
    rules = config["rules"]
    main_group = "[8897] 主出站"

    direct_idx = rules.index("DOMAIN-SUFFIX,corp.example.test,DIRECT")
    ads_idx = rules.index("GEOSITE,category-ads-all,REJECT")
    quic_idx = rules.index("AND,((NETWORK,udp),(DST-PORT,443)),REJECT")
    stun_idx = rules.index("DOMAIN-KEYWORD,stun,REJECT")
    geosite_cn_idx = rules.index("GEOSITE,cn,DIRECT")
    geoip_cn_idx = rules.index("GEOIP,CN,DIRECT")

    for domain in DEFAULT_GOOGLE_PROXY_DOMAINS:
        rule = f"DOMAIN-SUFFIX,{domain},{main_group}"
        assert rule in rules
        idx = rules.index(rule)
        assert direct_idx < ads_idx < quic_idx < stun_idx < idx < geosite_cn_idx < geoip_cn_idx

    # Spot-check regular Google domains stay on main_group, while AI domains go to 精选高级
    for required in ("google.com", "googleapis.com", "gstatic.com", "google"):
        assert f"DOMAIN-SUFFIX,{required},{main_group}" in rules
    expected_ai_groups = {
        "ai.google.dev": "Gemini",
        "gemini.google.com": "Gemini",
        "openai.com": "OpenAI",
        "anthropic.com": "Claude",
    }
    for ai_domain, group_name in expected_ai_groups.items():
        ai_rule = f"DOMAIN-SUFFIX,{ai_domain},{group_name}"
        assert ai_rule in rules
        assert direct_idx < rules.index(ai_rule) < geosite_cn_idx
        group = next(g for g in config["proxy-groups"] if g["name"] == group_name)
        assert group["type"] == "select"
        assert group["proxies"][0] == PREMIUM_GROUP_NAME

    global_group = next(g for g in config["proxy-groups"] if g["name"] == "GLOBAL")
    assert global_group["proxies"][0] == main_group

    tun = config["tun"]
    assert tun["enable"] is False
    assert "100.64.0.0/10" in tun["route-exclude-address"]
    assert "192.168.0.0/16" in tun["route-exclude-address"]

    fake_ip_filter = config["dns"]["fake-ip-filter"]
    assert "corp.example.test" in fake_ip_filter
    assert "*.corp.example.test" in fake_ip_filter
    assert "+.tailscale.com" in fake_ip_filter


def test_singbox_default_google_rules_precede_cn_direct_without_remote_google_ruleset():
    rendered = build_singbox_config(
        [_sample_node()],
        fake_ip_bypass_domains=["corp.example.test"],
        custom_rules=["DOMAIN-SUFFIX,custom.example.test,PROXY"],
    )
    config = json.loads(rendered)
    rules = config["route"]["rules"]

    direct_idx = rules.index({"domain_suffix": ["corp.example.test"], "outbound": "direct"})
    custom_idx = rules.index({"domain_suffix": ["custom.example.test"], "outbound": "PROXY"})
    ai_idx = next(
        i
        for i, rule in enumerate(rules)
        if rule.get("outbound") == "Gemini"
        and "ai.google.dev" in rule.get("domain_suffix", [])
    )
    gemini_outbound = next(o for o in config["outbounds"] if o.get("tag") == "Gemini")
    assert gemini_outbound["type"] == "selector"
    assert gemini_outbound["outbounds"][0] == "PREMIUM"
    google_idx = next(
        i
        for i, rule in enumerate(rules)
        if rule.get("outbound") == "PROXY"
        and set(DEFAULT_GOOGLE_PROXY_DOMAINS).issubset(set(rule.get("domain_suffix", [])))
    )
    geoip_cn_idx = rules.index({"rule_set": ["geoip-cn"], "outbound": "direct"})
    geosite_cn_idx = rules.index({"rule_set": ["geosite-cn"], "outbound": "direct"})

    assert direct_idx < custom_idx < ai_idx < google_idx < geoip_cn_idx < geosite_cn_idx

    ruleset_tags = {item["tag"] for item in config["route"]["rule_set"]}
    assert "geosite-google" not in ruleset_tags


def test_tailscale_dialer_only_node_parsed_and_rewritten_in_clash():
    from app.parsers.clash import parse_clash_yaml

    parsed = parse_clash_yaml("""
proxies:
  - name: Tailnet 通道
    type: tailscale
    auth-key: tskey-auth-test-only
    hostname: flclash-test
    dialer_only: true
  - name: 公司 WiFi
    type: socks5
    server: 100.64.0.10
    port: 1080
    udp: false
    dialer-proxy: Tailnet 通道
    manual_only: true
""")
    assert [p["name"] for p in parsed] == ["Tailnet 通道", "公司 WiFi"]

    nodes = [
        _sample_node(),
        {
            "display_name": "[MC] 🌐 Tailnet 通道",
            "original_name": "Tailnet 通道",
            "source_name": "MC",
            "country_code": "OTHER",
            "is_residential": False,
            "config_json": parsed[0],
        },
        {
            "display_name": "[MC] 🌐 公司 WiFi",
            "original_name": "公司 WiFi",
            "source_name": "MC",
            "country_code": "OTHER",
            "is_residential": False,
            "config_json": parsed[1],
        },
    ]
    config = yaml.safe_load(build_clash_config(nodes, include_tailscale=True))
    proxies_by_name = {p["name"]: p for p in config["proxies"]}
    assert "[MC] 🌐 Tailnet 通道" in proxies_by_name
    assert "dialer_only" not in proxies_by_name["[MC] 🌐 Tailnet 通道"]
    assert proxies_by_name["[MC] 🌐 公司 WiFi"]["dialer-proxy"] == "[MC] 🌐 Tailnet 通道"

    manual_group = next(g for g in config["proxy-groups"] if g["name"] == "[手动] 专用节点")
    assert manual_group["proxies"] == ["[MC] 🌐 公司 WiFi", "DIRECT"]
    for g in config["proxy-groups"]:
        assert "[MC] 🌐 Tailnet 通道" not in g.get("proxies", [])
    assert "IP-CIDR,100.64.0.0/10,[MC] 🌐 Tailnet 通道,no-resolve" in config["rules"]
    assert "IP-CIDR,100.64.0.0/10,DIRECT,no-resolve" not in config["rules"]

    config_no_ts = yaml.safe_load(build_clash_config(nodes, include_tailscale=False))
    assert "IP-CIDR,100.64.0.0/10,DIRECT,no-resolve" in config_no_ts["rules"]


def test_tailscale_proxy_placeholder_precedes_fake_ip_bypass_direct():
    nodes = [
        {
            "display_name": "[MC] 🌐 Tailnet 通道",
            "original_name": "Tailnet 通道",
            "source_name": "MC",
            "country_code": "OTHER",
            "is_residential": False,
            "config_json": {"type": "tailscale", "name": "Tailnet 通道", "auth-key": "tskey-auth-test", "dialer_only": True},
        },
        _sample_node(),
    ]
    custom_rules = [
        "DOMAIN,cloud.example.test,__TAILSCALE_PROXY__",
        "DOMAIN,video.example.test,__TAILSCALE_PROXY__",
        "DOMAIN,other.example.test,__MAIN_PROXY__",
    ]
    cfg_on = yaml.safe_load(
        build_clash_config(
            nodes,
            fake_ip_bypass_domains=["example.test"],
            custom_rules=custom_rules,
            include_tailscale=True,
        )
    )
    rules_on = cfg_on["rules"]
    bypass_idx = rules_on.index("DOMAIN-SUFFIX,example.test,DIRECT")
    cloud_idx = rules_on.index("DOMAIN,cloud.example.test,[MC] 🌐 Tailnet 通道")
    video_idx = rules_on.index("DOMAIN,video.example.test,[MC] 🌐 Tailnet 通道")
    other_idx = rules_on.index("DOMAIN,other.example.test,[7897] 主出站")
    assert cloud_idx < bypass_idx
    assert video_idx < bypass_idx
    assert bypass_idx < other_idx

    cfg_off = yaml.safe_load(
        build_clash_config(
            nodes,
            fake_ip_bypass_domains=["example.test"],
            custom_rules=custom_rules,
            include_tailscale=False,
        )
    )
    rules_off = cfg_off["rules"]
    assert "DOMAIN,cloud.example.test,DIRECT" in rules_off
    assert "DOMAIN,video.example.test,DIRECT" in rules_off
    assert all("__TAILSCALE_PROXY__" not in r for r in rules_off)


def test_tailscale_route_group_hoisted_above_fake_ip_bypass_and_lookup():
    from app.builders.routing import evaluate_domain_route

    nodes = [
        {
            "display_name": "[MC] 🌐 Tailnet 通道",
            "original_name": "Tailnet 通道",
            "source_name": "MC",
            "country_code": "OTHER",
            "is_residential": False,
            "config_json": {"type": "tailscale", "name": "Tailnet 通道", "auth-key": "tskey-auth-test", "dialer_only": True},
        },
        _sample_node(),
    ]
    route_groups = [
        {
            "name": "0️⃣ 私人内网",
            "default_target": "__TAILSCALE_PROXY__",
            "enabled": True,
            "domains": ["cloud.example.test", "k3s.example.test", "video.example.test"],
        },
    ]
    cfg_on = yaml.safe_load(
        build_clash_config(
            nodes,
            fake_ip_bypass_domains=["example.test"],
            custom_route_groups=route_groups,
            include_tailscale=True,
        )
    )
    private_grp_on = next(g for g in cfg_on["proxy-groups"] if g["name"] == "0️⃣ 私人内网")
    assert private_grp_on["proxies"] == ["[MC] 🌐 Tailnet 通道", "DIRECT"]
    rules_on = cfg_on["rules"]
    bypass_idx = rules_on.index("DOMAIN-SUFFIX,example.test,DIRECT")
    cloud_rule = "DOMAIN-SUFFIX,cloud.example.test,0️⃣ 私人内网"
    assert rules_on.count(cloud_rule) == 1
    assert rules_on.index(cloud_rule) < bypass_idx

    cfg_off = yaml.safe_load(
        build_clash_config(
            nodes,
            fake_ip_bypass_domains=["example.test"],
            custom_route_groups=route_groups,
            include_tailscale=False,
        )
    )
    private_grp_off = next(g for g in cfg_off["proxy-groups"] if g["name"] == "0️⃣ 私人内网")
    assert private_grp_off["proxies"] == ["DIRECT"]
    assert cfg_off["rules"].index(cloud_rule) < cfg_off["rules"].index("DOMAIN-SUFFIX,example.test,DIRECT")

    res_private = evaluate_domain_route(
        "video.example.test",
        admin_direct_domains=["example.test"],
        custom_route_groups=route_groups,
    )
    assert res_private["target_group"] == "0️⃣ 私人内网"
    assert "策略组卡片 · 0️⃣ 私人内网" == res_private["source"]

    res_public = evaluate_domain_route(
        "sub.example.test",
        admin_direct_domains=["example.test"],
        custom_route_groups=route_groups,
    )
    assert res_public["target_group"] == "DIRECT"
    assert "默认直连域名" in res_public["source"]


def test_manual_route_group_is_manual_only_and_region_selector_dedupes_dynamic():
    from app.builder import MANUAL_GROUP_NAME

    nodes = [
        {
            "display_name": "[SD] 🇯🇵 JP-01",
            "country_code": "JP",
            "is_residential": False,
            "config_json": {"type": "ss", "name": "jp-01", "server": "jp.example.test", "port": 443, "cipher": "aes-128-gcm", "password": "pw"},
        },
        {
            "display_name": "[SD] 🇭🇰 HK-01",
            "country_code": "HK",
            "is_residential": False,
            "config_json": {"type": "ss", "name": "hk-01", "server": "hk.example.test", "port": 443, "cipher": "aes-128-gcm", "password": "pw"},
        },
        {
            "display_name": "[MC] 🌐 公司 WiFi",
            "country_code": "OTHER",
            "is_residential": False,
            "config_json": {"type": "socks5", "name": "公司 WiFi", "server": "100.64.0.10", "port": 1080, "manual_only": True},
        },
    ]
    custom_groups = [
        {"name": "1️⃣ 公司内网", "enabled": True, "default_target": MANUAL_GROUP_NAME, "domains": ["git.example.test"]},
        {"name": "2️⃣ 常规出海", "enabled": True, "default_target": "main", "domains": ["app.example.test"]},
    ]
    config = yaml.safe_load(build_clash_config(nodes, custom_route_groups=custom_groups, region_selector_countries="JP"))
    groups = {g["name"]: g for g in config["proxy-groups"]}

    assert groups["1️⃣ 公司内网"]["proxies"] == ["[MC] 🌐 公司 WiFi", "DIRECT"]
    assert MANUAL_GROUP_NAME not in groups
    normal_proxies = groups["2️⃣ 常规出海"]["proxies"]
    assert "[地区·日区] 🇯🇵 日本节点" in normal_proxies
    assert "[动态·日区] 🇯🇵 日本最佳低延迟" not in normal_proxies
    assert "[动态·港区] 🇭🇰 香港最佳低延迟" in normal_proxies
