import base64
import json

import yaml
from app.builder import (
    DYNAMIC_GLOBAL_GROUP_NAME,
    MANUAL_GROUP_NAME,
    build_base64_config,
    build_clash_config,
    build_singbox_config,
    extract_dynamic_groups,
)


def _ss_node(display_name: str, server: str, manual_only: bool = False) -> dict:
    config = {
        "type": "ss",
        "name": display_name,
        "server": server,
        "port": 443,
        "cipher": "aes-128-gcm",
        "password": "test-only-password",
    }
    if manual_only:
        config["manual_only"] = True
    return {
        "display_name": display_name,
        "country_code": "OTHER" if manual_only else "US",
        "source_tier": "standard",
        "config_json": config,
    }


def _manual_socks5_node() -> dict:
    return {
        "display_name": "[MC] 🌐 公司 WiFi",
        "country_code": "OTHER",
        "source_tier": "standard",
        "config_json": {
            "type": "socks5",
            "name": "公司 WiFi",
            "server": "100.113.13.25",
            "port": 1080,
            "udp": False,
            "manual_only": True,
        },
    }


def _collect_members(groups: dict[str, dict], group_name: str, visited: set[str] | None = None) -> set[str]:
    visited = visited or set()
    if group_name in visited or group_name not in groups:
        return set()
    visited.add(group_name)
    members: set[str] = set()
    for item in groups[group_name].get("proxies", []):
        if item in groups:
            members.update(_collect_members(groups, item, visited))
        else:
            members.add(item)
    return members


def test_manual_socks5_node_is_only_in_manual_group():
    manual = _manual_socks5_node()
    standard = _ss_node("[SD] 🇺🇸 美国日常", "us.example.test")
    config = yaml.safe_load(build_clash_config(
        [standard, manual],
        custom_rules=["DOMAIN-SUFFIX,intranet.example.com,[手动] 专用节点"],
    ))

    proxies = {proxy["name"]: proxy for proxy in config["proxies"]}
    assert "manual_only" not in proxies[manual["display_name"]]
    assert proxies[manual["display_name"]]["type"] == "socks5"

    groups = {group["name"]: group for group in config["proxy-groups"]}
    assert groups[MANUAL_GROUP_NAME]["proxies"] == [manual["display_name"], "DIRECT"]
    for group_name in ("[7897] 主出站", "[7898] 副出站", "GLOBAL", DYNAMIC_GLOBAL_GROUP_NAME):
        assert manual["display_name"] not in _collect_members(groups, group_name)
    assert "DOMAIN-SUFFIX,intranet.example.com,[手动] 专用节点" in config["rules"]

    # 即使存在承接手动节点的分流卡片，只要仍有规则直接指向 [手动] 专用节点，也必须保留该组
    config_with_card_and_rule = yaml.safe_load(build_clash_config(
        [standard, manual],
        custom_rules=["DOMAIN-SUFFIX,intranet.example.com,[手动] 专用节点"],
        custom_route_groups=[
            {"name": "1️⃣ 公司内网", "enabled": True, "default_target": MANUAL_GROUP_NAME, "domains": ["git.example.test"]},
        ],
    ))
    groups_both = {group["name"]: group for group in config_with_card_and_rule["proxy-groups"]}
    assert MANUAL_GROUP_NAME in groups_both
    assert groups_both["1️⃣ 公司内网"]["proxies"] == [manual["display_name"], "DIRECT"]


def test_manual_nodes_never_enter_dynamic_groups():
    manual = _ss_node("[MC] 公司 WiFi", "100.113.13.25", manual_only=True)
    standard = _ss_node("[SD] 🇺🇸 美国日常", "us.example.test")
    groups = extract_dynamic_groups([standard, manual])
    assert all(manual["display_name"] not in group["proxies"] for group in groups)


def test_manual_nodes_are_skipped_by_singbox_and_base64():
    manual = _ss_node("[MC] 公司 WiFi", "manual.example.test", manual_only=True)
    standard = _ss_node("[SD] 🇺🇸 美国日常", "us.example.test")

    singbox = json.loads(build_singbox_config([standard, manual]))
    tags = {outbound.get("tag") for outbound in singbox["outbounds"]}
    assert manual["display_name"] not in tags
    assert standard["display_name"] in tags

    links = base64.b64decode(build_base64_config([standard, manual])).decode().splitlines()
    assert len(links) == 1
    assert "manual.example.test" not in "\n".join(links)
