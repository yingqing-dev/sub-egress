import copy
from typing import Any

import yaml

from .defaults import (
    DEFAULT_DNS_CONFIG,
    DEFAULT_RULES,
    DEFAULT_SNIFFER_CONFIG,
    DEFAULT_TUN_CONFIG,
    DYNAMIC_GLOBAL_GROUP_NAME,
    DYNAMIC_PREMIUM_GROUP_NAME,
    MANUAL_GROUP_NAME,
    PREMIUM_GROUP_NAME,
    get_effective_route_groups,
)
from .groups import (
    DEFAULT_REGION_SELECTOR_COUNTRIES,
    _dedupe_names,
    _is_dialer_only_node,
    _is_manual_node,
    _is_premium_node,
    _resolve_route_group_candidates,
    extract_dynamic_groups,
    extract_region_selectors,
    extract_source_groups,
)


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
    ts_hostname: str | None = None,
    include_tailscale: bool | None = None,
) -> str:
    """
    Builds a clean, production-grade Mihomo / ClashMeta (or Stash) YAML configuration with:
    - Primary mixed port (default 7897) for general traffic & TUN bound to [{mixed_port}] 主出站 (standard nodes)
    - Dedicated 精选高级 selector for AI & high-risk domains (premium nodes)
    - Secondary listeners mixed port (default 7898) directly bound to [{terminal_port}] 副出站 (standard nodes, Clash/Mihomo only)
    - Explicit GLOBAL selector defaulting to [{mixed_port}] 主出站 to avoid accidental premium burn in global mode (Clash/Mihomo only)
    """
    normalized_client = (client or "clash").strip().lower()
    for_stash = normalized_client == "stash"
    emit_tailscale = bool(include_tailscale)
    ts_host_override = (ts_hostname or "").strip() or None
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
    dropped_ts_names: set[str] = set()
    emitted_ts_node: str | None = None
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
        if not emit_tailscale and str(cfg.get("type") or "").strip().lower() == "tailscale":
            dropped_ts_names.add(disp)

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
        is_ts = str(node_cfg.get("type") or "").strip().lower() == "tailscale"
        if not emit_tailscale and is_ts:
            continue
        if is_ts:
            if emitted_ts_node is None:
                emitted_ts_node = display_name
            if ts_host_override:
                node_cfg["hostname"] = ts_host_override
            elif for_stash and str(node_cfg.get("hostname") or "").strip() in ("", "flclash-client"):
                node_cfg["hostname"] = "stash-ios"
        dialer_target = node_cfg.get("dialer-proxy")
        if isinstance(dialer_target, str) and dialer_target.strip():
            src_key = str(item.get("source_name") or "")
            raw_target = dialer_target.strip()
            mapped = scoped_name_map.get((src_key, raw_target)) or global_name_map.get(raw_target)
            if mapped in dropped_ts_names:
                node_cfg.pop("dialer-proxy", None)
            elif mapped:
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
        elif target == "__TAILSCALE_PROXY__":
            cand = _dedupe_names([emitted_ts_node, "DIRECT"]) if emitted_ts_node else ["DIRECT"]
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
            .replace("__TAILSCALE_PROXY__", emitted_ts_node or "DIRECT")
        )

    def _group_rules(g: dict[str, Any]) -> list[str]:
        gn = g["name"]
        return [
            *[f"DOMAIN-SUFFIX,{d},{gn}" for d in g.get("domains", [])],
            *[f"DOMAIN,{d},{gn}" for d in g.get("exact_domains", [])],
            *[f"DOMAIN-KEYWORD,{k},{gn}" for k in g.get("keywords", [])],
            *[f"IP-CIDR,{c},{gn},no-resolve" for c in g.get("ip_cidrs", [])],
        ]

    cleaned_custom_rules = [r.strip() for r in (custom_rules or []) if r.strip() and not r.strip().startswith("#")]
    ts_group_rules = [line for g in route_groups if g.get("default_target") == "__TAILSCALE_PROXY__" for line in _group_rules(g)]
    rules = [*ts_group_rules, *[_expand_rule_targets(r) for r in cleaned_custom_rules if "__TAILSCALE_PROXY__" in r]]
    # 1. 默认直连域名（绕开 Fake-IP，位于 Tailscale 前置规则之后）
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
    for r in cleaned_custom_rules:
        if "__TAILSCALE_PROXY__" not in r:
            rules.append(_expand_rule_targets(r))

    # 5. 用户级独立分流策略组卡片规则 (Gemini / Claude / OpenAI / AI 编程 / 自定义)
    for g in route_groups:
        if g.get("default_target") != "__TAILSCALE_PROXY__":
            rules.extend(_group_rules(g))

    for r in DEFAULT_RULES:
        expanded = _expand_rule_targets(r)
        if emitted_ts_node and expanded == "IP-CIDR,100.64.0.0/10,DIRECT,no-resolve":
            expanded = f"IP-CIDR,100.64.0.0/10,{emitted_ts_node},no-resolve"
        rules.append(expanded)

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


