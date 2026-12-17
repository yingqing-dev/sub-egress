import base64
import copy
import ipaddress
import json
import re
import urllib.parse
from typing import Any

import yaml

DEFAULT_DNS_CONFIG = {
    "enable": True,
    "ipv6": False,
    "enhanced-mode": "fake-ip",
    "fake-ip-range": "198.18.0.1/16",
    "use-hosts": True,
    "default-nameserver": ["223.5.5.5", "119.29.29.29"],
    "proxy-server-nameserver": [
        "223.5.5.5",
        "119.29.29.29",
        "https://doh.pub/dns-query"
    ],
    "nameserver": [
        "223.5.5.5",
        "119.29.29.29",
        "https://doh.pub/dns-query",
        "https://dns.alidns.com/dns-query"
    ],
    "nameserver-policy": {
        "geosite:cn": ["223.5.5.5", "119.29.29.29"]
    },
    "fake-ip-filter": [
        "*.lan", "*.local", "*.localhost", "*.test",
        "+.stun.*", "+.msftncsi.com", "+.msftconnecttest.com",
        "+.tailscale.com", "+.tailscale.io", "+.ts.net"
    ]
}

DEFAULT_SNIFFER_CONFIG = {
    "enable": True,
    "parse-pure-ip": True,
    "sniff": {
        "HTTP": {
            "ports": [80, "8080-8880"],
            "override-destination": True
        },
        "TLS": {
            "ports": [443, 8443],
            "override-destination": True
        }
    }
}

# 默认 TUN 模板（默认关闭，不强行接管客户端路由；一旦用户在客户端开启 TUN，
# 显式排除 CGNAT / Tailscale 100.64.0.0/10 与常规私网/组播网段，防止劫持虚拟组网流量）
DEFAULT_TUN_CONFIG = {
    "enable": False,
    "stack": "system",
    "auto-route": True,
    "auto-detect-interface": True,
    "dns-hijack": ["any:53"],
    "route-exclude-address": [
        "0.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "224.0.0.0/4",
        "255.255.255.255/32",
        "fc00::/7",
        "fe80::/10",
        "ff00::/8",
    ],
}

PREMIUM_GROUP_NAME = "精选高级"
DYNAMIC_PREMIUM_GROUP_NAME = "[动态·精选高级] ⭐ 精选高级主备"
DYNAMIC_GLOBAL_GROUP_NAME = "[动态·全局] 🌐 日常全网优选"
MANUAL_GROUP_NAME = "[手动] 专用节点"

DEFAULT_ROUTE_GROUPS: list[dict[str, Any]] = [
    {
        "name": "Gemini",
        "enabled": True,
        "default_target": "premium",
        "domains": [
            "gemini.google.com",
            "geminiweb-pa.clients6.google.com",
            "gemini.gstatic.com",
            "bard.google.com",
            "aistudio.google.com",
            "ai.google.dev",
            "generativelanguage.googleapis.com",
            "makersuite.google.com",
            "alkalimakersuite-pa.clients6.google.com",
            "aisandbox-pa.googleapis.com",
            "proactivebackend-pa.googleapis.com",
            "geller-pa.googleapis.com",
            "deepmind.com",
            "deepmind.google",
            "notebooklm.google.com",
            "notebooklm.google",
            "labs.google",
        ],
        "exact_domains": [],
        "keywords": [],
        "ip_cidrs": [],
    },
    {
        "name": "Claude",
        "enabled": True,
        "default_target": "premium",
        "domains": [
            "anthropic.com",
            "claude.ai",
            "claude.com",
            "claudeusercontent.com",
            "statsigapi.net",
        ],
        "exact_domains": [],
        "keywords": [],
        "ip_cidrs": ["160.79.104.0/21"],
    },
    {
        "name": "OpenAI",
        "enabled": True,
        "default_target": "premium",
        "domains": [
            "openai.com",
            "chatgpt.com",
            "oaistatic.com",
            "oaiusercontent.com",
            "arkoselabs.com",
            "statsig.com",
            "featuregates.org",
        ],
        "exact_domains": ["challenges.cloudflare.com"],
        "keywords": ["arkose"],
        "ip_cidrs": [],
    },
    {
        "name": "AI 编程",
        "enabled": True,
        "default_target": "premium",
        "domains": [
            "cursor.sh",
            "cursor.com",
            "cursorapi.com",
            "copilot.github.com",
            "api.githubcopilot.com",
            "windsurf.com",
            "codeium.com",
            "x.ai",
            "grok.com",
            "perplexity.ai",
        ],
        "exact_domains": [],
        "keywords": [],
        "ip_cidrs": [],
    },
]

DEFAULT_AI_PROXY_DOMAINS = tuple(
    dom for grp in DEFAULT_ROUTE_GROUPS for dom in grp["domains"]
)
DEFAULT_AI_EXACT_DOMAINS = tuple(
    dom for grp in DEFAULT_ROUTE_GROUPS for dom in grp["exact_domains"]
)
DEFAULT_AI_DOMAIN_KEYWORDS = tuple(
    kw for grp in DEFAULT_ROUTE_GROUPS for kw in grp["keywords"]
)
DEFAULT_AI_IP_CIDRS = tuple(
    cidr for grp in DEFAULT_ROUTE_GROUPS for cidr in grp["ip_cidrs"]
)


def get_effective_route_groups(custom_route_groups: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """Return normalized route group cards, defaulting to DEFAULT_ROUTE_GROUPS when unset."""
    raw_list = DEFAULT_ROUTE_GROUPS if custom_route_groups is None else custom_route_groups
    normalized: list[dict[str, Any]] = []
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name", "")).strip()
        if not name:
            continue
        raw_target = str(item.get("default_target", "premium")).strip()
        lower_target = raw_target.lower()
        if lower_target in ("premium", "main", "direct"):
            target = lower_target
        elif raw_target:
            target = raw_target
        else:
            target = "premium"
        normalized.append({
            "name": name,
            "enabled": bool(item.get("enabled", True)),
            "default_target": target,
            "domains": [str(x).strip() for x in (item.get("domains") or []) if str(x).strip()],
            "exact_domains": [str(x).strip() for x in (item.get("exact_domains") or []) if str(x).strip()],
            "keywords": [str(x).strip() for x in (item.get("keywords") or []) if str(x).strip()],
            "ip_cidrs": [str(x).strip() for x in (item.get("ip_cidrs") or []) if str(x).strip()],
        })
    return normalized

DEFAULT_GOOGLE_PROXY_DOMAINS = (
    "google.com",
    "googleapis.com",
    "gstatic.com",
    "googleusercontent.com",
    "gvt1.com",
    "gvt2.com",
    "withgoogle.com",
    "ggpht.com",
    "google",
    "g.co",
    "goo.gl",
)

DEFAULT_RULES = [
    # 1. 基础广告过滤
    "GEOSITE,category-ads-all,REJECT",
    # 2. 阻断 UDP 443 (防 QUIC 降级与探测泄露)
    "AND,((NETWORK,udp),(DST-PORT,443)),REJECT",
    # 3. 阻断 WebRTC STUN 泄露
    "DOMAIN-KEYWORD,stun,REJECT",
    "AND,((NETWORK,udp),(DST-PORT,3478)),REJECT",
    # 4. 私网及局域网直连 (避免 fake-ip 劫持局域网通信)
    "DOMAIN-SUFFIX,local,DIRECT",
    "DOMAIN-SUFFIX,localhost,DIRECT",
    "IP-CIDR,127.0.0.0/8,DIRECT,no-resolve",
    "IP-CIDR,10.0.0.0/8,DIRECT,no-resolve",
    "IP-CIDR,172.16.0.0/12,DIRECT,no-resolve",
    "IP-CIDR,192.168.0.0/16,DIRECT,no-resolve",
    "IP-CIDR,100.64.0.0/10,DIRECT,no-resolve",
    "IP-CIDR,169.254.0.0/16,DIRECT,no-resolve",
    "IP-CIDR6,::1/128,DIRECT,no-resolve",
    "IP-CIDR6,fc00::/7,DIRECT,no-resolve",
    "IP-CIDR6,fe80::/10,DIRECT,no-resolve",
    # 5. 常用邮件端口直连 (防代理拦截或账号风控)
    "DST-PORT,25,DIRECT",
    "DST-PORT,465,DIRECT",
    "DST-PORT,587,DIRECT",
    "DST-PORT,110,DIRECT",
    "DST-PORT,143,DIRECT",
    "DST-PORT,993,DIRECT",
    "DST-PORT,995,DIRECT",
    # 6. Google 常规服务走主出站 (置于 GEOSITE/GEOIP,CN 之前，防止解析到国内节点直连泄露)
    *[f"DOMAIN-SUFFIX,{domain},__MAIN_PROXY__" for domain in DEFAULT_GOOGLE_PROXY_DOMAINS],
    # 8. IP 与 DNS 泄露检测站点
    "DOMAIN-SUFFIX,browserleaks.com,__MAIN_PROXY__",
    "DOMAIN-SUFFIX,ipleak.net,__MAIN_PROXY__",
    "DOMAIN-SUFFIX,dnsleaktest.com,__MAIN_PROXY__",
    # 9. 中国大陆网站与 IP 直连
    "GEOSITE,cn,DIRECT",
    "GEOIP,CN,DIRECT",
    # 10. 全局兜底
    "MATCH,__MAIN_PROXY__"
]

DYNAMIC_REGIONS = [
    ("HK", "🇭🇰", "港区", "香港最佳低延迟"),
    ("JP", "🇯🇵", "日区", "日本最佳低延迟"),
    ("SG", "🇸🇬", "狮城", "新加坡最佳低延迟"),
    ("TW", "🇨🇳", "台区", "台湾最佳低延迟"),
    ("US", "🇺🇸", "美区", "美国最佳低延迟"),
    ("KR", "🇰🇷", "韩区", "韩国最佳低延迟"),
    ("GB", "🇬🇧", "英区", "英国最佳低延迟"),
    ("DE", "🇩🇪", "德区", "德国最佳低延迟"),
]


def sort_residential_nodes(names: list[str]) -> list[str]:
    """
    家宽住宅主备优先排序：
    1. 协议优先：AnyTLS (' A ' 或 'AnyTLS') 作为第一顺位主选，优于 VLESS (' V ')
    2. 线路优先：主线 ('01' / '主线') 优先于 备用 ('02' / '备用')
    """
    def key_fn(n: str):
        proto_score = 0 if (' A ' in n or 'AnyTLS' in n) else 1
        line_score = 0 if ('01' in n or '主线' in n) else 1
        return (proto_score, line_score, n)
    return sorted(names, key=key_fn)


def _is_premium_node(item: dict[str, Any]) -> bool:
    tier = item.get("source_tier")
    if tier is not None:
        return tier == "premium"
    return bool(item.get("is_residential"))


def _is_dialer_only_node(item: dict[str, Any]) -> bool:
    """Nodes marked dialer_only are emitted in proxies solely as dialer-proxy hops."""
    config = item.get("config_json")
    if isinstance(config, dict) and config.get("dialer_only"):
        return True
    return bool(item.get("dialer_only"))


def _is_manual_node(item: dict[str, Any]) -> bool:
    """Nodes marked manual_only (or dialer_only) stay out of every automatic selection pool."""
    if _is_dialer_only_node(item):
        return True
    config = item.get("config_json")
    if isinstance(config, dict) and config.get("manual_only"):
        return True
    return bool(item.get("manual_only"))


def _dedupe_names(items: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for name in items:
        if name and name not in seen:
            seen.add(name)
            result.append(name)
    return result


def _resolve_route_group_candidates(
    target: str,
    available_targets: set[str],
    default_order: list[str],
    *,
    main_tag: str,
    premium_tag: str,
    direct_tag: str,
    extra_candidates: list[str],
) -> list[str]:
    if target == "direct":
        cand = [direct_tag, main_tag, premium_tag, *extra_candidates]
    elif target == "main":
        cand = [main_tag, premium_tag, direct_tag, *extra_candidates]
    elif target == "premium":
        cand = [premium_tag, main_tag, direct_tag, *extra_candidates]
    elif target in available_targets:
        cand = [target, *default_order, *extra_candidates]
    else:
        cand = [*default_order, *extra_candidates]
    return _dedupe_names(cand)


def extract_dynamic_groups(raw_nodes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    根据接入的可用物理节点，自动计算带边界的聚合动态策略组 (URL-Test / Fallback)。
    普通日常组与精选高级组严格隔离，既用于下发配置生成，也用于 Web 仪表盘展示。
    """
    if not raw_nodes:
        return []

    by_country: dict[str, list[str]] = {}
    standard_names: list[str] = []
    premium_names: list[str] = []

    for item in raw_nodes:
        name = item.get("display_name") or item.get("name")
        if not name:
            continue
        if _is_manual_node(item):
            continue
        if _is_premium_node(item):
            premium_names.append(name)
        else:
            cc = (item.get("country_code") or "OTHER").upper()
            by_country.setdefault(cc, []).append(name)
            standard_names.append(name)

    groups = []

    # 1. 重点地区同国巡检低延迟动态组 (仅纳入普通日常节点，绝不混入精选高级)
    for code, flag, short_name, desc in DYNAMIC_REGIONS:
        node_names = by_country.get(code, [])
        if node_names:
            groups.append({
                "name": f"[动态·{short_name}] {flag} {desc}",
                "type": "url-test",
                "strategy": "同国低延迟自动优选",
                "country_code": code,
                "country_flag": flag,
                "is_premium": False,
                "node_count": len(node_names),
                "proxies": list(node_names),
                "url": "http://www.gstatic.com/generate_204",
                "interval": 300,
                "tolerance": 50
            })

    # 2. 精选高级主备组 (仅纳入显式标记为精选高级的节点)
    if premium_names:
        sorted_res = sort_residential_nodes(premium_names)
        groups.append({
            "name": DYNAMIC_PREMIUM_GROUP_NAME,
            "type": "fallback",
            "strategy": "精选高级节点主备容灾",
            "country_code": "PREMIUM",
            "country_flag": "⭐",
            "is_premium": True,
            "node_count": len(sorted_res),
            "proxies": sorted_res,
            "url": "http://www.gstatic.com/generate_204",
            "interval": 300,
            "tolerance": 50
        })

    # 3. 日常全网全局优选兜底组 (仅纳入普通日常节点)
    if standard_names:
        groups.append({
            "name": DYNAMIC_GLOBAL_GROUP_NAME,
            "type": "url-test",
            "strategy": "日常普通节点全网低延迟优选",
            "country_code": "ALL",
            "country_flag": "🌐",
            "is_premium": False,
            "node_count": len(standard_names),
            "proxies": list(standard_names),
            "url": "http://www.gstatic.com/generate_204",
            "interval": 300,
            "tolerance": 100
        })

    return groups


DEFAULT_REGION_SELECTOR_COUNTRIES = "JP"


def parse_region_selector_countries(
    raw: str | list[str] | set[str] | None,
) -> set[str] | None:
    """
    解析启用「地区手选/自动双层入口」的国家码集合。
    返回 None 表示全部 DYNAMIC_REGIONS；返回空集表示不生成任何地区入口组。
    """
    if raw is None:
        raw = DEFAULT_REGION_SELECTOR_COUNTRIES
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return set()
        tokens = [t.strip().upper() for t in text.replace("，", ",").split(",") if t.strip()]
    else:
        tokens = [str(t).strip().upper() for t in raw if str(t).strip()]
    if any(t in ("ALL", "*") for t in tokens):
        return None
    return set(tokens)


def extract_region_selectors(
    dyn_groups: list[dict[str, Any]],
    countries: str | list[str] | set[str] | None = DEFAULT_REGION_SELECTOR_COUNTRIES,
) -> list[dict[str, Any]]:
    """
    为指定重点地区生成“自动优选 + 手动单节点”二合一的地区 select 入口组，
    默认排第一的是同国 url-test 自动优选组，其后列出该地区全部物理节点。
    """
    allowed = parse_region_selector_countries(countries)
    if allowed is not None and not allowed:
        return []
    region_meta = {
        code: (flag, short_name, desc.removesuffix("最佳低延迟") + "节点")
        for code, flag, short_name, desc in DYNAMIC_REGIONS
    }
    selectors: list[dict[str, Any]] = []
    for g in dyn_groups:
        if g.get("is_premium"):
            continue
        code = g.get("country_code")
        if code not in region_meta or not g.get("proxies"):
            continue
        if allowed is not None and code not in allowed:
            continue
        flag, short_name, label = region_meta[code]
        selectors.append({
            "name": f"[地区·{short_name}] {flag} {label}",
            "type": "select",
            "proxies": _dedupe_names([g["name"], *g["proxies"]]),
        })
    return selectors


def extract_source_groups(raw_nodes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    按供应商前缀 [XX] 与节点等级聚合生成供应商专属策略组。
    """
    by_source: dict[tuple[str, bool], list[str]] = {}
    for item in raw_nodes:
        name = item.get("display_name") or item.get("name")
        if not name:
            continue
        if _is_manual_node(item):
            continue
        m = re.match(r'^\[([A-Za-z0-9]+)\]', name)
        code = m.group(1).upper() if m else "OTHER"
        by_source.setdefault((code, _is_premium_node(item)), []).append(name)

    source_groups = []
    for (code, is_prem), n_names in by_source.items():
        if not n_names:
            continue
        if is_prem:
            s_name = f"[源·{code}] ⭐ {code} 精选高级专区"
            s_type = "fallback"
            s_flag = "⭐"
            n_names = sort_residential_nodes(n_names)
        else:
            s_name = f"[源·{code}] 🌐 供应商 {code} 专区"
            s_type = "url-test"
            s_flag = "🌐"

        source_groups.append({
            "name": s_name,
            "type": s_type,
            "country_flag": s_flag,
            "is_premium": is_prem,
            "proxies": n_names,
            "url": "http://www.gstatic.com/generate_204",
            "interval": 300,
            "tolerance": 50
        })
    return source_groups


def _is_zero_bandwidth(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, bool):
        return False
    if isinstance(value, (int, float)):
        return value <= 0
    if isinstance(value, str):
        stripped = value.strip().lower()
        if not stripped:
            return True
        num = stripped.split()[0]
        try:
            return float(num) <= 0
        except ValueError:
            return False
    return False


def _sanitize_clash_proxy(node_cfg: dict[str, Any], *, for_stash: bool = False) -> dict[str, Any]:
    """清理上游透传的脏字段，并在 Stash 模式下移除 Mihomo 专属/不兼容字段。"""
    cleaned = {k: v for k, v in node_cfg.items() if v is not None}
    ntype = str(cleaned.get("type") or "").strip().lower()

    if ntype == "anytls":
        # AnyTLS 协议中 padding-scheme 由服务端下发，客户端出站透传多行字符串会导致严格解析器失败
        cleaned.pop("padding-scheme", None)
    elif ntype == "hysteria2":
        if "up" in cleaned and _is_zero_bandwidth(cleaned.get("up")):
            cleaned.pop("up", None)
        if "down" in cleaned and _is_zero_bandwidth(cleaned.get("down")):
            cleaned.pop("down", None)
    elif ntype == "vless":
        if str(cleaned.get("network") or "").strip().lower() == "xhttp":
            xhttp_opts = cleaned.get("xhttp-opts")
            if not isinstance(xhttp_opts, dict) or not xhttp_opts:
                cleaned["xhttp-opts"] = {"mode": "auto"}
        if for_stash:
            cleaned.pop("alterId", None)
            cleaned.pop("cipher", None)
    elif ntype == "tailscale" and for_stash:
        cleaned.pop("state-dir", None)

    return cleaned


def build_clash_config(
    raw_nodes: list[dict[str, Any]],
    mixed_port: int = 7897,
    terminal_port: int = 7898,
    fake_ip_bypass_domains: list[str] = None,
    custom_proxy_domains: list[str] = None,
    custom_rules: list[str] = None,
    custom_nameserver_policy: dict[str, Any] = None,
    custom_premium_domains: list[str] = None,
    custom_route_groups: list[dict[str, Any]] | None = None,
    region_selector_countries: str | list[str] | set[str] | None = DEFAULT_REGION_SELECTOR_COUNTRIES,
    client: str = "clash",
) -> str:
    """
    Builds a clean, production-grade Mihomo / ClashMeta (or Stash) YAML configuration with:
    - Primary mixed port (default 7897) for general traffic & TUN bound to [{mixed_port}] 主出站 (standard nodes)
    - Dedicated 精选高级 selector for AI & high-risk domains (premium nodes)
    - Secondary listeners mixed port (default 7898) directly bound to [{terminal_port}] 副出站 (standard nodes, Clash/Mihomo only)
    - Explicit GLOBAL selector defaulting to [{mixed_port}] 主出站 to avoid accidental premium burn in global mode (Clash/Mihomo only)
    """
    for_stash = (client or "clash").strip().lower() == "stash"
    main_group_name = f"[{mixed_port}] 主出站"
    terminal_group_name = f"[{terminal_port}] 副出站"

    if not raw_nodes:
        dummy_node = {"name": "DIRECT", "type": "direct"}
        empty_groups = [
            {"name": main_group_name, "type": "select", "proxies": ["DIRECT"]},
            {"name": PREMIUM_GROUP_NAME, "type": "select", "proxies": [main_group_name, "DIRECT"]},
        ]
        if not for_stash:
            empty_groups.extend([
                {"name": terminal_group_name, "type": "select", "proxies": ["DIRECT"]},
                {"name": "GLOBAL", "type": "select", "proxies": [main_group_name, PREMIUM_GROUP_NAME, terminal_group_name, "DIRECT"]},
            ])
        config = {
            "mixed-port": mixed_port,
            "allow-lan": True,
            "mode": "rule",
            "log-level": "info",
            "proxies": [dummy_node],
            "proxy-groups": empty_groups,
            "rules": [f"MATCH,{main_group_name}"]
        }
        return yaml.safe_dump(config, allow_unicode=True, sort_keys=False)

    proxies_list: list[dict[str, Any]] = []
    standard_names: list[str] = []
    premium_names: list[str] = []
    manual_names: list[str] = []

    # 预构建 (source_name, original_name) 与 original_name -> display_name 映射，供 dialer-proxy 自动重写
    scoped_name_map: dict[tuple[str, str], str] = {}
    global_name_map: dict[str, str] = {}
    for item in raw_nodes:
        disp = item.get("display_name") or item.get("name")
        if not disp:
            continue
        cfg = item.get("config_json") if isinstance(item.get("config_json"), dict) else item
        orig = str(item.get("original_name") or cfg.get("name") or "").strip()
        if orig:
            src_key = str(item.get("source_name") or "")
            scoped_name_map[(src_key, orig)] = disp
            global_name_map.setdefault(orig, disp)

    for item in raw_nodes:
        if "config_json" in item and isinstance(item["config_json"], dict):
            node_cfg = copy.deepcopy(item["config_json"])
        else:
            node_cfg = copy.deepcopy(item)
            # Remove helper metadata keys if any
            for k in ["display_name", "country_code", "country_flag", "is_residential", "source_name", "source_tier"]:
                node_cfg.pop(k, None)

        display_name = item.get("display_name") or item.get("name")
        if not display_name:
            continue
        dialer_only = _is_dialer_only_node(item)
        manual = _is_manual_node(item)
        node_cfg.pop("manual_only", None)
        node_cfg.pop("dialer_only", None)
        dialer_target = node_cfg.get("dialer-proxy")
        if isinstance(dialer_target, str) and dialer_target.strip():
            src_key = str(item.get("source_name") or "")
            raw_target = dialer_target.strip()
            mapped = scoped_name_map.get((src_key, raw_target)) or global_name_map.get(raw_target)
            if mapped:
                node_cfg["dialer-proxy"] = mapped
        node_cfg = _sanitize_clash_proxy(node_cfg, for_stash=for_stash)
        node_cfg["name"] = display_name
        proxies_list.append(node_cfg)
        if dialer_only:
            continue
        if manual:
            manual_names.append(display_name)
        elif _is_premium_node(item):
            premium_names.append(display_name)
        else:
            standard_names.append(display_name)

    # 1. 地区低延迟智能动态组与精选高级主备组
    dyn_groups = extract_dynamic_groups(raw_nodes)
    standard_dyn_names = [g["name"] for g in dyn_groups if not g.get("is_premium")]
    premium_dyn_names = [g["name"] for g in dyn_groups if g.get("is_premium")]

    # 2. 供应商专区组
    src_groups = extract_source_groups(raw_nodes)
    standard_src_names = [g["name"] for g in src_groups if not g.get("is_premium")]
    premium_src_names = [g["name"] for g in src_groups if g.get("is_premium")]

    # 格式化所有辅助策略组
    sub_groups = []
    for g in [*src_groups, *dyn_groups]:
        grp = {
            "name": g["name"],
            "type": g["type"],
            "proxies": g["proxies"],
            "url": g["url"],
            "interval": g["interval"],
        }
        if g["type"] == "url-test" and "tolerance" in g:
            grp["tolerance"] = g["tolerance"]
        sub_groups.append(grp)

    region_selectors = extract_region_selectors(dyn_groups, region_selector_countries)
    region_selector_names = [g["name"] for g in region_selectors]

    jp_group_name = next((g["name"] for g in dyn_groups if not g.get("is_premium") and g.get("country_code") == "JP"), None)

    # 构建主出站候选列表：普通节点在前（默认仍走标准），
    # 之后追加高级组/节点供手动选择；绝不追加 PREMIUM_GROUP_NAME 本身，
    # 否则会与 精选高级 -> 主出站 的末位回退形成环。
    if standard_names:
        main_proxies = _dedupe_names([
            *([DYNAMIC_GLOBAL_GROUP_NAME] if DYNAMIC_GLOBAL_GROUP_NAME in standard_dyn_names else []),
            *standard_src_names,
            *region_selector_names,
            *standard_dyn_names,
            *standard_names,
            *premium_dyn_names,
            *premium_src_names,
            *premium_names,
        ])
    else:
        main_proxies = _dedupe_names([
            *([DYNAMIC_PREMIUM_GROUP_NAME] if DYNAMIC_PREMIUM_GROUP_NAME in premium_dyn_names else []),
            *premium_src_names,
            *premium_dyn_names,
            *premium_names,
        ])

    main_selector = {
        "name": main_group_name,
        "type": "select",
        "proxies": main_proxies or ["DIRECT"]
    }

    # 构建精选高级出站（有高级节点则默认选中高级主备，末尾附主出站用于手动应急；无高级节点则指向主出站）
    if premium_names:
        premium_proxies = _dedupe_names([
            *premium_dyn_names,
            *premium_src_names,
            *premium_names,
            main_group_name,
        ])
    else:
        premium_proxies = _dedupe_names([
            main_group_name,
            *standard_dyn_names,
            *standard_src_names,
            *standard_names,
        ])

    premium_selector = {
        "name": PREMIUM_GROUP_NAME,
        "type": "select",
        "proxies": premium_proxies or ["DIRECT"]
    }

    # 构建副出站候选列表（单一出口，日本普通低延迟置顶，严格排除高级节点）
    if standard_names:
        terminal_proxies = _dedupe_names([
            *([jp_group_name] if jp_group_name else []),
            *standard_src_names,
            *standard_dyn_names,
            *standard_names,
        ])
    else:
        terminal_proxies = _dedupe_names([
            *premium_src_names,
            *premium_dyn_names,
            *premium_names,
        ])

    terminal_selector = {
        "name": terminal_group_name,
        "type": "select",
        "proxies": terminal_proxies or ["DIRECT"]
    }

    # 显式 GLOBAL 组：全局模式默认落到主出站（便宜节点），避免误烧高级流量
    global_selector = {
        "name": "GLOBAL",
        "type": "select",
        "proxies": _dedupe_names([
            main_group_name,
            PREMIUM_GROUP_NAME,
            terminal_group_name,
            *region_selector_names,
            *standard_dyn_names,
            *standard_src_names,
            "DIRECT",
        ])
    }

    # 手动节点独立成组：不参与 url-test / fallback，也不会被主/副/GLOBAL 自动选中。
    manual_selector = None
    if manual_names:
        manual_selector = {
            "name": MANUAL_GROUP_NAME,
            "type": "select",
            "proxies": _dedupe_names([*manual_names, "DIRECT"]),
        }

    route_groups = [
        g for g in get_effective_route_groups(custom_route_groups)
        if g.get("enabled", True) and g.get("name")
    ]
    available_clash_targets = {
        "DIRECT",
        main_group_name,
        PREMIUM_GROUP_NAME,
        *([terminal_group_name] if not for_stash else []),
        *region_selector_names,
        *standard_dyn_names,
        *standard_src_names,
        *premium_dyn_names,
        *premium_src_names,
        *([MANUAL_GROUP_NAME] if manual_names else []),
    }
    covered_dyn_names = {
        g["proxies"][0] for g in region_selectors if g.get("proxies")
    }
    deduped_standard_dyn = [n for n in standard_dyn_names if n not in covered_dyn_names]
    route_group_selectors = []
    for g in route_groups:
        target = g.get("default_target", "premium")
        if target == MANUAL_GROUP_NAME:
            cand = _dedupe_names([*manual_names, "DIRECT"])
        else:
            cand = _resolve_route_group_candidates(
                target,
                available_clash_targets,
                [PREMIUM_GROUP_NAME, main_group_name, "DIRECT"],
                main_tag=main_group_name,
                premium_tag=PREMIUM_GROUP_NAME,
                direct_tag="DIRECT",
                extra_candidates=[*region_selector_names, *deduped_standard_dyn],
            )
        route_group_selectors.append({
            "name": g["name"],
            "type": "select",
            "proxies": cand,
        })

    # 构造双端口监听器
    listeners = [
        {
            "name": f"terminal-port-{terminal_port}",
            "type": "mixed",
            "listen": "127.0.0.1",
            "port": terminal_port,
            "udp": False,
            "proxy": terminal_group_name
        }
    ]

    # 动态组装 DNS
    dns_cfg = copy.deepcopy(DEFAULT_DNS_CONFIG)
    if fake_ip_bypass_domains:
        for dom in fake_ip_bypass_domains:
            dom = dom.strip()
            if dom:
                dns_cfg["fake-ip-filter"].extend([f"*.{dom}", dom])

    if custom_nameserver_policy:
        dns_cfg["nameserver-policy"].update(custom_nameserver_policy)

    def _expand_rule_targets(rule_text: str) -> str:
        return (
            rule_text
            .replace("__MAIN_PROXY__", main_group_name)
            .replace("__PREMIUM_PROXY__", PREMIUM_GROUP_NAME)
            .replace("__AI_PROXY__", PREMIUM_GROUP_NAME)
        )

    # 动态组装 Rules
    rules = []
    # 1. Fake-IP 豁免直连域名规则 (优先级最高，置顶直连并绕过 fake-ip)
    if fake_ip_bypass_domains:
        for dom in fake_ip_bypass_domains:
            dom = dom.strip()
            if dom:
                rules.append(f"DOMAIN-SUFFIX,{dom},DIRECT")

    # 2. 用户级/全局强制走主代理域名规则（可覆盖内置规则回退至便宜节点）
    if custom_proxy_domains:
        for dom in custom_proxy_domains:
            dom = dom.strip()
            if dom:
                rules.append(f"DOMAIN-SUFFIX,{dom},{main_group_name}")

    # 3. 管理员/全局精选高级域名规则
    if custom_premium_domains:
        for dom in custom_premium_domains:
            dom = dom.strip()
            if dom:
                rules.append(f"DOMAIN-SUFFIX,{dom},{PREMIUM_GROUP_NAME}")

    # 4. 用户级/管理员自定义分流规则注入
    if custom_rules:
        for r in custom_rules:
            r = r.strip()
            if r and not r.startswith("#"):
                rules.append(_expand_rule_targets(r))

    # 5. 用户级独立分流策略组卡片规则 (Gemini / Claude / OpenAI / AI 编程 / 自定义)
    for g in route_groups:
        g_name = g["name"]
        for dom in g.get("domains", []):
            rules.append(f"DOMAIN-SUFFIX,{dom},{g_name}")
        for dom in g.get("exact_domains", []):
            rules.append(f"DOMAIN,{dom},{g_name}")
        for kw in g.get("keywords", []):
            rules.append(f"DOMAIN-KEYWORD,{kw},{g_name}")
        for cidr in g.get("ip_cidrs", []):
            rules.append(f"IP-CIDR,{cidr},{g_name},no-resolve")

    for r in DEFAULT_RULES:
        rules.append(_expand_rule_targets(r))

    # 若已有分流卡片承接全部手动节点，且没有任何规则直接引用 [手动] 专用节点，则省略该孤立收纳组。
    has_manual_route_card = any(g.get("default_target") == MANUAL_GROUP_NAME for g in route_groups)
    manual_group_referenced_in_rules = any(
        MANUAL_GROUP_NAME in [part.strip() for part in r.split(",")]
        for r in rules
    )
    include_manual_selector = bool(
        manual_selector and (not has_manual_route_card or manual_group_referenced_in_rules)
    )

    full_groups = [
        main_selector,
        PREMIUM_GROUP_NAME and premium_selector,
        *([terminal_selector, global_selector] if not for_stash else []),
        *([manual_selector] if include_manual_selector else []),
        *route_group_selectors,
        *region_selectors,
        *sub_groups,
    ]

    if for_stash:
        config = {
            "mixed-port": mixed_port,
            "allow-lan": True,
            "mode": "rule",
            "log-level": "info",
            "ipv6": False,
            "profile": {"store-selected": True},
            "dns": dns_cfg,
            "proxies": proxies_list,
            "proxy-groups": full_groups,
            "rules": rules,
        }
    else:
        config = {
            "mixed-port": mixed_port,
            "allow-lan": True,
            "mode": "rule",
            "log-level": "info",
            "ipv6": False,
            "unified-delay": True,
            "tcp-concurrent": True,
            "find-process-mode": "strict",
            "profile": {"store-selected": True},
            "sniffer": DEFAULT_SNIFFER_CONFIG,
            "tun": copy.deepcopy(DEFAULT_TUN_CONFIG),
            "listeners": listeners,
            "dns": dns_cfg,
            "proxies": proxies_list,
            "proxy-groups": full_groups,
            "rules": rules,
        }

    return yaml.safe_dump(config, allow_unicode=True, sort_keys=False)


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


def _normalize_route_query(raw_query: str) -> str:
    q = (raw_query or "").strip()
    if not q:
        return ""
    if "://" in q:
        parsed = urllib.parse.urlparse(q)
        host = parsed.hostname or ""
    else:
        head = q.split("/", 1)[0].split("?", 1)[0].split("#", 1)[0].strip()
        if head.startswith("[") and "]" in head:
            host = head[1:head.index("]")]
        elif head.count(":") == 1:
            host = head.split(":", 1)[0]
        else:
            host = head
    while host.startswith("*.") or host.startswith("+."):
        host = host[2:]
    return host.strip(".").lower()


def _domain_matches_suffix(host: str, pattern: str) -> bool:
    pat = (pattern or "").strip().lower()
    while pat.startswith("*.") or pat.startswith("+."):
        pat = pat[2:]
    pat = pat.strip(".")
    if not pat:
        return False
    return host == pat or host.endswith(f".{pat}")


def _classify_target_group(target_group: str, main_group_name: str) -> str:
    upper = target_group.upper()
    if upper == "DIRECT":
        return "direct"
    if upper == "REJECT":
        return "reject"
    if target_group == PREMIUM_GROUP_NAME or upper in ("PREMIUM", "__PREMIUM_PROXY__", "__AI_PROXY__"):
        return "premium"
    if target_group == main_group_name or upper in ("PROXY", "__MAIN_PROXY__"):
        return "main"
    return "custom"


def evaluate_domain_route(
    query: str,
    mixed_port: int = 7897,
    has_premium_nodes: bool = True,
    admin_direct_domains: list[str] | None = None,
    user_direct_domains: list[str] | None = None,
    admin_proxy_domains: list[str] | None = None,
    user_proxy_domains: list[str] | None = None,
    admin_premium_domains: list[str] | None = None,
    user_premium_domains: list[str] | None = None,
    admin_rules: list[str] | None = None,
    user_rules: list[str] | None = None,
    custom_route_groups: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """
    Evaluate which Clash strategy group a domain/URL/IP will hit under the exact
    precedence used by `build_clash_config`.
    """
    normalized = _normalize_route_query(query)
    if not normalized:
        raise ValueError("请输入有效域名、网址或 IP")

    main_group_name = f"[{mixed_port}] 主出站"
    ip_obj = None
    try:
        ip_obj = ipaddress.ip_address(normalized)
    except ValueError:
        ip_obj = None

    def _finish(target_group: str, matched_rule: str, source: str) -> dict[str, Any]:
        category = _classify_target_group(target_group, main_group_name)
        effective_note = ""
        if category == "premium" and not has_premium_nodes:
            effective_note = "当前账号未接入精选高级节点，客户端将自动回落到主出站"
        return {
            "query": query,
            "normalized": normalized,
            "target_group": target_group,
            "category": category,
            "matched_rule": matched_rule,
            "source": source,
            "has_premium_nodes": has_premium_nodes,
            "effective_note": effective_note,
        }

    # 1. 直连域名清单 (管理员 + 用户)
    for source_label, domains in (
        ("管理员强制直连", admin_direct_domains or []),
        ("我的强制直连", user_direct_domains or []),
    ):
        for dom in domains:
            if not ip_obj and _domain_matches_suffix(normalized, dom):
                clean_dom = dom.strip()
                return _finish("DIRECT", f"DOMAIN-SUFFIX,{clean_dom},DIRECT", source_label)

    # 2. 强制普通代理域名清单 (管理员 + 用户)
    for source_label, domains in (
        ("管理员普通代理覆盖", admin_proxy_domains or []),
        ("我的普通代理覆盖", user_proxy_domains or []),
    ):
        for dom in domains:
            if not ip_obj and _domain_matches_suffix(normalized, dom):
                clean_dom = dom.strip()
                return _finish(main_group_name, f"DOMAIN-SUFFIX,{clean_dom},{main_group_name}", source_label)

    # 3. 精选高级域名清单 (管理员 + 用户)
    for source_label, domains in (
        ("管理员精选高级域名", admin_premium_domains or []),
        ("我的精选高级域名", user_premium_domains or []),
    ):
        for dom in domains:
            if not ip_obj and _domain_matches_suffix(normalized, dom):
                clean_dom = dom.strip()
                return _finish(PREMIUM_GROUP_NAME, f"DOMAIN-SUFFIX,{clean_dom},{PREMIUM_GROUP_NAME}", source_label)

    def _expand(rule_text: str) -> str:
        return (
            rule_text
            .replace("__MAIN_PROXY__", main_group_name)
            .replace("__PREMIUM_PROXY__", PREMIUM_GROUP_NAME)
            .replace("__AI_PROXY__", PREMIUM_GROUP_NAME)
        )

    def _match_rule_list(rule_lines: list[str], source_label: str) -> dict[str, Any] | None:
        for raw in rule_lines:
            line = (raw or "").strip()
            if not line or line.startswith("#"):
                continue
            expanded = _expand(line)
            parts = [p.strip() for p in expanded.split(",")]
            if len(parts) < 3:
                continue
            rtype, val, target = parts[0].upper(), parts[1], parts[2]
            if rtype == "DOMAIN" and not ip_obj and normalized == val.strip(".").lower():
                return _finish(target, expanded, source_label)
            if rtype == "DOMAIN-SUFFIX" and not ip_obj and _domain_matches_suffix(normalized, val):
                return _finish(target, expanded, source_label)
            if rtype == "DOMAIN-KEYWORD" and not ip_obj and val.lower() in normalized:
                return _finish(target, expanded, source_label)
            if rtype in ("IP-CIDR", "IP-CIDR6") and ip_obj is not None:
                try:
                    net = ipaddress.ip_network(val, strict=False)
                    if ip_obj in net:
                        return _finish(target, expanded, source_label)
                except ValueError:
                    continue
        return None

    # 4. 自定义原生规则 (管理员 + 用户)
    for source_label, rules_list in (
        ("管理员自定义规则", admin_rules or []),
        ("我的自定义规则", user_rules or []),
    ):
        hit = _match_rule_list(rules_list, source_label)
        if hit:
            return hit

    # 5. 用户级独立分流策略组卡片
    for g in get_effective_route_groups(custom_route_groups):
        if not g.get("enabled", True) or not g.get("name"):
            continue
        g_name = g["name"]
        g_lines = [
            *[f"DOMAIN-SUFFIX,{dom},{g_name}" for dom in g.get("domains", [])],
            *[f"DOMAIN,{dom},{g_name}" for dom in g.get("exact_domains", [])],
            *[f"DOMAIN-KEYWORD,{kw},{g_name}" for kw in g.get("keywords", [])],
            *[f"IP-CIDR,{cidr},{g_name},no-resolve" for cidr in g.get("ip_cidrs", [])],
        ]
        hit = _match_rule_list(g_lines, f"策略组卡片 · {g_name}")
        if hit:
            target = g.get("default_target", "premium")
            if target == "premium":
                hit["category"] = "premium"
                if not has_premium_nodes:
                    hit["effective_note"] = "当前账号未接入精选高级节点，客户端将自动回落到主出站"
            elif target == "direct":
                hit["category"] = "direct"
            elif target == "main":
                hit["category"] = "main"
            else:
                hit["category"] = "main"
                hit["effective_note"] = f"默认优先走「{target}」"
            return hit

    # 6. 系统内置默认规则
    hit = _match_rule_list(DEFAULT_RULES, "系统内置默认规则")
    if hit:
        return hit

    # 6. 默认兜底
    return _finish(
        main_group_name,
        f"MATCH,{main_group_name}",
        "默认兜底（海外走主出站，国内站点在客户端命中 GEOSITE/GEOIP,CN 直连）",
    )
