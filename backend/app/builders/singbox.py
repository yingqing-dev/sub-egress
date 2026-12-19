import base64
import copy
import json
import re
import urllib.parse
from typing import Any

from .defaults import (
    DEFAULT_GOOGLE_PROXY_DOMAINS,
    DYNAMIC_GLOBAL_GROUP_NAME,
    MANUAL_GROUP_NAME,
    PREMIUM_GROUP_NAME,
    get_effective_route_groups,
)
from .groups import (
    DEFAULT_REGION_SELECTOR_COUNTRIES,
    _dedupe_names,
    _is_manual_node,
    _is_premium_node,
    _resolve_route_group_candidates,
    extract_dynamic_groups,
    extract_region_selectors,
)


def build_singbox_config(
    raw_nodes: list[dict[str, Any]],
    fake_ip_bypass_domains: list[str] = None,
    custom_proxy_domains: list[str] = None,
    custom_rules: list[str] = None,
    custom_premium_domains: list[str] = None,
    custom_route_groups: list[dict[str, Any]] | None = None,
    region_selector_countries: str | list[str] | set[str] | None = DEFAULT_REGION_SELECTOR_COUNTRIES,
) -> str:
    """
    Builds a complete, modern Sing-box JSON configuration with PROXY & PREMIUM separation.
    """
    outbounds: list[dict[str, Any]] = []
    standard_tags: list[str] = []
    premium_tags: list[str] = []
    supported_nodes: list[dict[str, Any]] = []

    for item in raw_nodes:
        if _is_manual_node(item):
            # Manual-only nodes are Clash-only for now; never enter Sing-box auto pools.
            continue
        config = item.get("config_json")
        s = copy.deepcopy(config if isinstance(config, dict) else item)
        tag = item.get("display_name")
        ntype = s.get("type", "").lower()

        outbound = None
        if ntype == "ss":
            outbound = {
                "type": "shadowsocks",
                "tag": tag,
                "server": s.get("server"),
                "server_port": int(s.get("port")),
                "method": s.get("cipher"),
                "password": s.get("password")
            }
        elif ntype == "trojan":
            outbound = {
                "type": "trojan",
                "tag": tag,
                "server": s.get("server"),
                "server_port": int(s.get("port")),
                "password": s.get("password"),
                "tls": {
                    "enabled": True,
                    "server_name": s.get("sni") or s.get("server"),
                    "insecure": bool(s.get("skip-cert-verify", False))
                }
            }
        elif ntype == "vless":
            # Official sing-box has no XHTTP transport; exclude it rather than emit an invalid outbound.
            if s.get("network") in ("xhttp", "splithttp"):
                continue
            outbound = {
                "type": "vless",
                "tag": tag,
                "server": s.get("server"),
                "server_port": int(s.get("port")),
                "uuid": s.get("uuid", ""),
                "flow": s.get("flow") or ""
            }
            if s.get("tls"):
                tls_cfg: dict[str, Any] = {
                    "enabled": True,
                    "server_name": s.get("servername") or s.get("server"),
                    "insecure": bool(s.get("skip-cert-verify", False))
                }
                ropts = s.get("reality-opts")
                if s.get("client-fingerprint") or ropts:
                    tls_cfg["utls"] = {"enabled": True, "fingerprint": s.get("client-fingerprint") or "chrome"}
                if ropts:
                    tls_cfg["reality"] = {
                        "enabled": True,
                        "public_key": ropts.get("public-key", ""),
                        "short_id": ropts.get("short-id", "")
                    }
                outbound["tls"] = tls_cfg
            if s.get("network") and s.get("network") != "tcp":
                outbound["transport"] = {"type": s.get("network")}
        elif ntype == "anytls":
            tls_cfg = {
                "enabled": True,
                "server_name": s.get("sni") or s.get("server"),
                "insecure": bool(s.get("skip-cert-verify", False)),
            }
            if s.get("alpn"):
                tls_cfg["alpn"] = s["alpn"]
            if s.get("client-fingerprint"):
                tls_cfg["utls"] = {"enabled": True, "fingerprint": s["client-fingerprint"]}
            outbound = {
                "type": "anytls", "tag": tag, "server": s.get("server"),
                "server_port": int(s.get("port")), "password": s.get("password", ""), "tls": tls_cfg,
            }
            for clash_key, sing_key in (("idle-session-check-interval", "idle_session_check_interval"), ("idle-session-timeout", "idle_session_timeout"), ("min-idle-session", "min_idle_session")):
                if clash_key in s:
                    outbound[sing_key] = s[clash_key]
        elif ntype in ("hysteria2", "hy2"):
            outbound = {
                "type": "hysteria2",
                "tag": tag,
                "server": s.get("server"),
                "server_port": int(s.get("port")),
                "password": s.get("password", ""),
                "tls": {
                    "enabled": True,
                    "server_name": s.get("sni") or s.get("server"),
                    "insecure": bool(s.get("skip-cert-verify", False))
                }
            }

        if outbound:
            outbounds.append(outbound)
            supported_nodes.append(item)
            if _is_premium_node(item):
                premium_tags.append(tag)
            else:
                standard_tags.append(tag)

    # 动态组 (使用统一的 extract_dynamic_groups)
    dyn_groups = extract_dynamic_groups(supported_nodes)
    group_outbounds: list[dict[str, Any]] = []
    standard_dyn_tags: list[str] = []
    premium_dyn_tags: list[str] = []

    for g in dyn_groups:
        if g.get("is_premium"):
            premium_dyn_tags.append(g["name"])
        else:
            standard_dyn_tags.append(g["name"])
        group_outbounds.append({
            "type": "urltest",
            "tag": g["name"],
            "outbounds": g["proxies"],
            "url": g["url"],
            "interval": "5m"
        })

    region_selectors = extract_region_selectors(dyn_groups, region_selector_countries)
    region_selector_outbounds = [
        {
            "type": "selector",
            "tag": g["name"],
            "outbounds": g["proxies"],
            "default": g["proxies"][0],
        }
        for g in region_selectors
    ]
    region_selector_tags = [g["name"] for g in region_selectors]

    # 主选择器 PROXY：普通节点在前（默认仍走标准），
    # 之后追加高级组/节点供手动选择；不追加 PREMIUM 选择器本身。
    if standard_tags:
        proxy_candidates = _dedupe_names([
            *([DYNAMIC_GLOBAL_GROUP_NAME] if DYNAMIC_GLOBAL_GROUP_NAME in standard_dyn_tags else []),
            *region_selector_tags,
            *standard_dyn_tags,
            *standard_tags,
            *premium_dyn_tags,
            *premium_tags,
        ])
    elif premium_tags:
        proxy_candidates = _dedupe_names([*premium_dyn_tags, *premium_tags])
    else:
        proxy_candidates = ["direct"]

    proxy_selector = {
        "type": "selector",
        "tag": "PROXY",
        "outbounds": proxy_candidates,
        "default": proxy_candidates[0]
    }

    # 精选高级选择器 PREMIUM（对齐 Clash 的 精选高级）
    if premium_tags:
        premium_candidates = _dedupe_names([*premium_dyn_tags, *premium_tags, "PROXY"])
    else:
        premium_candidates = ["PROXY"]

    premium_selector = {
        "type": "selector",
        "tag": "PREMIUM",
        "outbounds": premium_candidates,
        "default": premium_candidates[0]
    }

    route_groups = [
        g for g in get_effective_route_groups(custom_route_groups)
        if g.get("enabled", True) and g.get("name")
    ]
    available_sb_targets = {
        "direct",
        "PROXY",
        "PREMIUM",
        *region_selector_tags,
        *(g["tag"] for g in group_outbounds),
    }
    route_group_outbounds = []
    covered_sb_dyn = {
        g["proxies"][0] for g in region_selectors if g.get("proxies")
    }
    deduped_sb_dyn_tags = [t for t in standard_dyn_tags if t not in covered_sb_dyn]
    for g in route_groups:
        target = g.get("default_target", "premium")
        if target == MANUAL_GROUP_NAME:
            cand = ["direct"]
        else:
            cand = _resolve_route_group_candidates(
                target,
                available_sb_targets,
                ["PREMIUM", "PROXY", "direct"],
                main_tag="PROXY",
                premium_tag="PREMIUM",
                direct_tag="direct",
                extra_candidates=[*region_selector_tags, *deduped_sb_dyn_tags],
            )
        route_group_outbounds.append({
            "type": "selector",
            "tag": g["name"],
            "outbounds": cand,
            "default": cand[0],
        })

    # 基础出站
    system_outbounds = [{"type": "direct", "tag": "direct"}]
    all_outbounds = [proxy_selector, premium_selector, *route_group_outbounds, *region_selector_outbounds, *group_outbounds, *outbounds, *system_outbounds]

    rule_sets: dict[str, dict[str, str]] = {}

    def add_rule_set(kind: str, value: str) -> str | None:
        name = value.lower()
        if not re.fullmatch(r"[a-z0-9_-]+", name):
            return None
        tag = f"{kind}-{name}"
        rule_sets[tag] = {
            "type": "remote", "tag": tag, "format": "binary",
            "url": f"https://cdn.jsdelivr.net/gh/SagerNet/sing-{kind}@rule-set/{tag}.srs",
            "download_detour": "PROXY",
        }
        return tag

    route_rules: list[dict[str, Any]] = [
        {"protocol": "dns", "action": "hijack-dns"},
        {"ip_is_private": True, "outbound": "direct"},
    ]
    if fake_ip_bypass_domains:
        domains = [domain.strip() for domain in fake_ip_bypass_domains if domain.strip()]
        if domains:
            route_rules.append({"domain_suffix": domains, "outbound": "direct"})
    if custom_proxy_domains:
        domains = [domain.strip() for domain in custom_proxy_domains if domain.strip()]
        if domains:
            route_rules.append({"domain_suffix": domains, "outbound": "PROXY"})
    if custom_premium_domains:
        domains = [domain.strip() for domain in custom_premium_domains if domain.strip()]
        if domains:
            route_rules.append({"domain_suffix": domains, "outbound": "PREMIUM"})
    type_map = {"DOMAIN": "domain", "DOMAIN-SUFFIX": "domain_suffix", "DOMAIN-KEYWORD": "domain_keyword", "IP-CIDR": "ip_cidr", "IP-CIDR6": "ip_cidr", "GEOIP": "rule_set", "GEOSITE": "rule_set"}
    target_map = {
        "DIRECT": "direct",
        "PROXY": "PROXY",
        "__MAIN_PROXY__": "PROXY",
        "PREMIUM": "PREMIUM",
        "__PREMIUM_PROXY__": "PREMIUM",
        "__AI_PROXY__": "PREMIUM",
        PREMIUM_GROUP_NAME: "PREMIUM",
    }
    for raw_rule in custom_rules or []:
        parts = [part.strip() for part in raw_rule.split(",")]
        if len(parts) < 3 or parts[0].upper() not in type_map:
            continue
        rule_type, value, target = parts[0].upper(), parts[1], parts[2]
        if rule_type in ("GEOIP", "GEOSITE"):
            if rule_type == "GEOIP" and value.lower() == "private":
                match = {"ip_is_private": True}
            else:
                tag = add_rule_set(rule_type.lower(), value)
                if not tag:
                    continue
                match = {"rule_set": [tag]}
        else:
            match = {type_map[rule_type]: [value]}
        target_key = target.upper()
        if target_key == "REJECT":
            match["action"] = "reject"
        else:
            match["outbound"] = target_map.get(target_key, target_map.get(target, target))
        route_rules.append(match)

    for g in route_groups:
        g_name = g["name"]
        if g.get("domains"):
            route_rules.append({"domain_suffix": list(g["domains"]), "outbound": g_name})
        if g.get("exact_domains"):
            route_rules.append({"domain": list(g["exact_domains"]), "outbound": g_name})
        if g.get("keywords"):
            route_rules.append({"domain_keyword": list(g["keywords"]), "outbound": g_name})
        if g.get("ip_cidrs"):
            route_rules.append({"ip_cidr": list(g["ip_cidrs"]), "outbound": g_name})

    route_rules.append({"domain_suffix": list(DEFAULT_GOOGLE_PROXY_DOMAINS), "outbound": "PROXY"})

    geoip_cn = add_rule_set("geoip", "cn")
    geosite_cn = add_rule_set("geosite", "cn")
    route_rules.extend([
        {"rule_set": [geoip_cn], "outbound": "direct"},
        {"rule_set": [geosite_cn], "outbound": "direct"},
    ])

    singbox_config = {
        "log": {"level": "info", "timestamp": True},
        "dns": {
            "servers": [{"type": "udp", "tag": "dns-direct", "server": "223.5.5.5"}],
            "final": "dns-direct",
        },
        "inbounds": [{"type": "mixed", "tag": "mixed-in", "listen": "127.0.0.1", "listen_port": 7890}],
        "outbounds": all_outbounds,
        "route": {
            "rules": route_rules,
            "rule_set": list(rule_sets.values()),
            "auto_detect_interface": True,
            "default_domain_resolver": "dns-direct",
            "final": "PROXY",
        },
        "experimental": {"cache_file": {"enabled": True}},
    }

    return json.dumps(singbox_config, ensure_ascii=False, indent=2)


def build_base64_config(raw_nodes: list[dict[str, Any]]) -> str:
    """
    Builds a standard Base64 URI subscription containing all valid node links.
    """
    uris: list[str] = []
    for item in raw_nodes:
        if _is_manual_node(item):
            continue
        config = item.get("config_json")
        s = config if isinstance(config, dict) else item
        tag = item.get("display_name", "")
        ntype = s.get("type", "").lower()
        tag_encoded = urllib.parse.quote(tag)

        if ntype == "ss":
            userinfo = f"{s.get('cipher')}:{s.get('password')}@{s.get('server')}:{s.get('port')}"
            b64_user = base64.b64encode(userinfo.encode()).decode()
            uris.append(f"ss://{b64_user}#{tag_encoded}")
        elif ntype == "trojan":
            uris.append(f"trojan://{s.get('password')}@{s.get('server')}:{s.get('port')}?sni={s.get('sni') or s.get('server')}#{tag_encoded}")
        elif ntype == "vless":
            if s.get("network") in ("xhttp", "splithttp"):
                continue
            sec = "reality" if s.get("reality-opts") else ("tls" if s.get("tls") else "none")
            uris.append(f"vless://{s.get('uuid')}@{s.get('server')}:{s.get('port')}?security={sec}&sni={s.get('servername') or s.get('server')}#{tag_encoded}")
        elif ntype == "anytls":
            server = str(s.get("server", ""))
            host = f"[{server}]" if ":" in server and not server.startswith("[") else server
            password = urllib.parse.quote(str(s.get("password", "")), safe="")
            params = {}
            if s.get("sni"):
                params["sni"] = s["sni"]
            if s.get("skip-cert-verify"):
                params["insecure"] = "1"
            # fp and alpn are widely used extensions to the AnyTLS base URI.
            if s.get("client-fingerprint"):
                params["fp"] = s["client-fingerprint"]
            if s.get("alpn"):
                params["alpn"] = ",".join(s["alpn"])
            query = urllib.parse.urlencode(params)
            uris.append(f"anytls://{password}@{host}:{s.get('port')}/?{query}#{tag_encoded}")
        elif ntype in ("hysteria2", "hy2"):
            uris.append(f"hy2://{s.get('password')}@{s.get('server')}:{s.get('port')}?sni={s.get('sni') or s.get('server')}#{tag_encoded}")

    text = "\n".join(uris)
    return base64.b64encode(text.encode()).decode()


