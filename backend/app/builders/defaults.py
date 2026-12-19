from typing import Any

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


