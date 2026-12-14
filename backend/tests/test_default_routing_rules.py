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
