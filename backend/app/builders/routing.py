import ipaddress
import urllib.parse
from typing import Any

from .defaults import (
    DEFAULT_RULES,
    PREMIUM_GROUP_NAME,
    get_effective_route_groups,
)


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

    def _expand(rule_text: str) -> str:
        return (
            rule_text
            .replace("__MAIN_PROXY__", main_group_name)
            .replace("__PREMIUM_PROXY__", PREMIUM_GROUP_NAME)
            .replace("__AI_PROXY__", PREMIUM_GROUP_NAME)
            .replace("__TAILSCALE_PROXY__", "Tailnet 通道 / DIRECT")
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

    # 0. Tailscale 优先策略组与自定义规则（位于默认直连域名之前）
    eff_groups = [g for g in get_effective_route_groups(custom_route_groups) if g.get("enabled", True) and g.get("name")]
    for g in eff_groups:
        if g.get("default_target") != "__TAILSCALE_PROXY__":
            continue
        gn = g["name"]
        g_lines = [
            *[f"DOMAIN-SUFFIX,{dom},{gn}" for dom in g.get("domains", [])],
            *[f"DOMAIN,{dom},{gn}" for dom in g.get("exact_domains", [])],
            *[f"DOMAIN-KEYWORD,{kw},{gn}" for kw in g.get("keywords", [])],
            *[f"IP-CIDR,{cidr},{gn},no-resolve" for cidr in g.get("ip_cidrs", [])],
        ]
        hit = _match_rule_list(g_lines, f"策略组卡片 · {gn}")
        if hit:
            hit["category"] = "direct"
            hit["effective_note"] = "开启内嵌 Tailscale 时默认走 Tailnet 通道；未开启时默认走 DIRECT"
            return hit
    for source_label, rules_list in (
        ("管理员自定义规则", admin_rules or []),
        ("我的自定义规则", user_rules or []),
    ):
        ts_lines = [r for r in rules_list if "__TAILSCALE_PROXY__" in (r or "")]
        hit = _match_rule_list(ts_lines, source_label)
        if hit:
            hit["effective_note"] = "开启内嵌 Tailscale 时默认走 Tailnet 通道；未开启时默认走 DIRECT"
            return hit

    # 1. 默认直连域名清单（绕开 Fake-IP，管理员 + 用户）
    for source_label, domains in (
        ("管理员默认直连域名（绕开 Fake-IP）", admin_direct_domains or []),
        ("我的默认直连域名（绕开 Fake-IP）", user_direct_domains or []),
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

    # 4. 自定义原生规则 (管理员 + 用户)
    for source_label, rules_list in (
        ("管理员自定义规则", admin_rules or []),
        ("我的自定义规则", user_rules or []),
    ):
        hit = _match_rule_list([r for r in rules_list if "__TAILSCALE_PROXY__" not in (r or "")], source_label)
        if hit:
            return hit

    # 5. 用户级独立分流策略组卡片
    for g in eff_groups:
        if g.get("default_target") == "__TAILSCALE_PROXY__":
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
