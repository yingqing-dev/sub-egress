import re
from typing import Any

from .defaults import (
    DYNAMIC_GLOBAL_GROUP_NAME,
    DYNAMIC_PREMIUM_GROUP_NAME,
    DYNAMIC_REGIONS,
)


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


