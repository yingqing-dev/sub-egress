import { it, expect } from "bun:test";
import { parse } from "yaml";
import { country, parseSource } from "@egress/parsers";
import { build } from "@egress/builders";
import { subscriptionOptions } from "@egress/core";
import { token } from "@egress/database";
import type { ProxyConfig } from "@egress/contracts";

it("FlClash 独立目标和旧版链接均按 FlClash 生成 YAML", () => {
  const legacy = subscriptionOptions(
    { target: "clash", client: "flclash" },
    "",
    "clash",
  );
  expect(legacy).toMatchObject({ client: "flclash", format: "clash" });
  expect(subscriptionOptions({ target: "flclash" }, "Stash", "clash")).toEqual(
    legacy,
  );
  expect(subscriptionOptions({ target: "clash" }, "FlClash", "clash")).toEqual(
    legacy,
  );
});

function render(
  nodes: ProxyConfig[],
  target: string,
  include = false,
  ts_interface?: string,
) {
  const options = subscriptionOptions(
    {
      target,
      include_tailscale: String(include),
      ...(ts_interface !== undefined && { ts_interface }),
    },
    "",
    "clash",
  )!;
  return build(
    nodes.map((config) => ({ config, premium: false })),
    options,
    [],
    7897,
  ).body;
}
it("ts_interface 只绑定 Clash 系虚拟局域网 IPv4 节点，不修改源配置", () => {
  const nodes = [
    "100.64.0.0",
    "100.127.255.255",
    "100.113.13.25",
    "100.63.255.255",
    "100.128.0.0",
    "100.64.0.1.example",
    "100.64.0.256",
    "203.0.113.1",
    "2001:db8::1",
  ].map((server) => ({ name: server, type: "socks5", server, port: 1080 }));
  for (const target of ["clash", "flclash", "stash"]) {
    const original = render(nodes, target);
    expect(original).not.toContain("interface-name");
    const expected = parse(original);
    for (const proxy of expected.proxies.slice(0, 3))
      proxy["interface-name"] = "utun0";
    expect(parse(render(nodes, target, false, "utun0"))).toEqual(expected);
    expect(render(nodes, target, false, "")).toBe(original);
  }
  for (const target of ["sing-box", "base64"])
    expect(render(nodes, target, false, "utun0")).toBe(render(nodes, target));
});
const base = {
  server: "2001:db8::1",
  port: 443,
  name: "测试节点",
  password: token(),
  cipher: "aes-128-gcm",
};
it.each([
  ["[SD] 🇺🇸 Australia-01", "AU"],
  ["[SD] 🇺🇸 Russia-01", "RU"],
  ["🇯🇵 美国-01", "US"],
  ["🇺🇸 U.S. 01", "US"],
  ["US-01", "US"],
  ["🇺🇸 unknown-01", "US"],
  ["unknown-01", "OTHER"],
  ["🇺🇸 Singapore-01", "SG"],
  ["JP Australia-01", "AU"],
])("节点地区按地名、缩写、国旗依次判断：%s", (name, expected) => {
  expect(country(name)).toBe(expected);
});
it("旧订阅的空节点兜底和 Sing-box 端口保持不变", () => {
  for (const target of ["clash", "stash"]) {
    const config = parse(render([], target));
    expect(config.proxies).toEqual([]);
    expect(config["proxy-groups"][0].proxies).toEqual(["DIRECT"]);
    expect(config["proxy-groups"]).toHaveLength(target === "stash" ? 2 : 4);
    expect(config.rules).toEqual(["MATCH,[7897] 主出站"]);
  }
  const sing = JSON.parse(render([], "sing-box"));
  expect(sing.inbounds[0].listen_port).toBe(7890);
  expect(sing.outbounds[0].outbounds).toEqual(["direct"]);
});
it.each(["ss", "trojan", "hysteria2", "anytls", "vless", "vmess"])(
  "%s 的 Base64 URI 和 Sing-box 往返",
  (type) => {
    const node = {
      ...base,
      type,
      uuid: token(),
      sni: "edge.invalid",
      tls: true,
      alpn: ["h2"],
      "client-fingerprint": "chrome",
    };
    for (const format of ["base64", "sing-box"]) {
      const [restored] = parseSource(render([node], format));
      expect(restored?.type).toBe(type);
      expect(restored?.server).toBe(base.server);
      expect(restored?.name).toBe(node.name);
      expect(
        ["vmess", "vless"].includes(type)
          ? restored?.uuid === node.uuid
          : restored?.password === node.password,
      ).toBe(true);
      if (type === "anytls") expect(restored?.alpn).toEqual(["h2"]);
    }
  },
);
it("Stash、Clash、FlClash 依设备输出副端口，手动节点隔离，拨号链使用展示名", () => {
  const nodes = [
    {
      type: "tailscale",
      name: "Tail",
      original_name: "gateway",
      dialer_only: true,
      "state-dir": "temp",
    },
    {
      ...base,
      type: "socks5",
      name: "manual",
      manual_only: true,
      "dialer-proxy": "gateway",
    },
    { ...base, type: "trojan", country_code: "JP" },
  ];
  for (const client of ["stash", "clash", "flclash"]) {
    const config = parse(render(nodes, client, true));
    expect(!!config.listeners).toBe(client !== "stash");
    expect(config.proxies[1]["dialer-proxy"]).toBe("Tail");
    const valid = new Set([
      "DIRECT",
      "REJECT",
      ...[...config.proxies, ...config["proxy-groups"]].map(
        (item) => item.name,
      ),
    ]);
    for (const group of config["proxy-groups"]) {
      expect(group.proxies.length).toBeGreaterThan(0);
      expect(group.proxies.every((value: string) => valid.has(value))).toBe(
        true,
      );
      if (group.name !== "[手动] 专用节点")
        expect(group.proxies.includes("manual")).toBe(false);
    }
    expect(
      parse(render(nodes, client)).proxies[0]["dialer-proxy"],
    ).toBeUndefined();
  }
});
it("Sing-box 过滤 xhttp 并保留 Reality 指纹", () => {
  const payload = JSON.parse(
    render(
      [
        { ...base, type: "vless", name: "xhttp", network: "xhttp" },
        {
          ...base,
          type: "vless",
          "reality-opts": { "public-key": "fixture", "short-id": "1234" },
        },
      ],
      "sing-box",
    ),
  );
  expect(JSON.stringify(payload).includes("xhttp")).toBe(false);
  expect(payload.outbounds.at(-1).tls.utls.fingerprint).toBe("chrome");
});

it("供应商组包含自动测速和手工选择，关闭后不再生成", () => {
  const nodes = [
    { ...base, type: "ss", name: "[SD] JP-01", country_code: "JP" },
    { ...base, type: "ss", name: "[MY] TW-01", country_code: "TW" },
  ];
  const enabled = parse(render(nodes, "clash"));
  const manual = enabled["proxy-groups"].find(
    (g: { name: string }) => g.name === "[供应商·SD] 🌐 SD 节点",
  );
  const auto = enabled["proxy-groups"].find(
    (g: { name: string }) => g.name === "[源·SD] 🌐 供应商 SD 专区",
  );
  expect(auto.type).toBe("url-test");
  expect(manual.type).toBe("select");
  expect(manual.proxies[0]).toBe("[源·SD] 🌐 供应商 SD 专区");
  const disabled = parse(
    build(
      nodes.map((config) => ({ config, premium: false })),
      subscriptionOptions({ target: "clash" }, "", "clash")!,
      [],
      7897,
      [],
      "",
      7898,
      "JP",
      undefined,
      false,
    ).body,
  );
  expect(
    disabled["proxy-groups"].some((g: { name: string }) =>
      /供应商|源·/.test(g.name),
    ),
  ).toBe(false);
  const google = enabled["proxy-groups"].find(
    (g: { name: string }) => g.name === "03 谷歌 AI",
  );
  expect(google).toBeUndefined();
  const business = build(
    nodes.map((config) => ({ config, premium: false })),
    subscriptionOptions({ target: "clash" }, "", "clash")!,
    [],
    7897,
    [
      {
        name: "03 谷歌 AI",
        enabled: true,
        default_target: "[地区·日区] 日本节点",
        domains: [],
        exact_domains: [],
        keywords: [],
        ip_cidrs: [],
      },
    ],
  ).body;
  const googleGroup = parse(business)["proxy-groups"].find(
    (g: { name: string }) => g.name === "03 谷歌 AI",
  );
  expect(googleGroup.proxies).not.toContain("[SD] JP-01");
  expect(googleGroup.proxies).not.toContain("[MY] TW-01");
  const legacy = parse(
    build(
      nodes.map((config) => ({ config, premium: false })),
      subscriptionOptions({ target: "clash" }, "", "clash")!,
      [],
      7897,
      [
        {
          name: "03 谷歌 AI",
          enabled: true,
          default_target: "[地区·日区] 🇯🇵 日本节点",
          domains: [],
          exact_domains: [],
          keywords: [],
          ip_cidrs: [],
        },
      ],
      "",
      7898,
      "JP",
    ).body,
  )["proxy-groups"].find((g: { name: string }) => g.name === "03 谷歌 AI");
  expect(legacy.proxies[0]).toBe("[地区·日区] 日本节点");
  expect(
    enabled["proxy-groups"].some(
      (g: { name: string }) => g.name === "[供应商·SD] ⭐ SD 精选高级",
    ),
  ).toBe(false);
});

it("自带中转前缀不影响供应商分组", () => {
  const config = parse(
    render(
      [
        {
          ...base,
          type: "ss",
          name: "[SD] JP-01",
          country_code: "JP",
          hop: "relay",
        },
      ],
      "clash",
    ),
  );
  expect(config.proxies[0].name).toBe("↪ [SD] JP-01");
  const auto = config["proxy-groups"].find(
    (g: { name: string }) => g.name === "[源·SD] 🌐 供应商 SD 专区",
  );
  expect(auto.proxies).toContain("↪ [SD] JP-01");
  expect(
    config["proxy-groups"].some(
      (g: { name: string }) => g.name === "[源·OTHER] 🌐 供应商 OTHER 专区",
    ),
  ).toBe(false);
});

it("自带中转节点显示名加 ↪，地区分组仍按名称", () => {
  const config = parse(
    render(
      [
        {
          ...base,
          type: "anytls",
          name: "JP-01 A",
          country_code: "JP",
          hop: "relay",
          entry_country: "CN",
        },
        {
          ...base,
          type: "vless",
          name: "JP-Home",
          country_code: "JP",
          hop: "direct",
          entry_country: "JP",
        },
      ],
      "clash",
    ),
  );
  expect(config.proxies.map((p: { name: string }) => p.name)).toEqual([
    "↪ JP-01 A",
    "JP-Home",
  ]);
  const jp = config["proxy-groups"].find(
    (g: { name: string }) => g.name === "[地区·日区] 日本节点",
  );
  expect(jp.proxies).toContain("↪ JP-01 A");
  expect(jp.proxies).toContain("JP-Home");
  expect(config.proxies[0].hop).toBeUndefined();
});

it("亚洲近邻纯净 TCP 跳板组自动为日本 TCP 节点生成防环路链式副本", () => {
  const nodes = [
    { ...base, type: "vless", name: "HK-Reality", country_code: "HK" },
    { ...base, type: "vless", name: "HK-CDN", country_code: "HK" },
    { ...base, type: "vless", name: "HK-xhttp", country_code: "HK", network: "xhttp" },
    { ...base, type: "hysteria2", name: "HK-HY2", country_code: "HK" },
    { ...base, type: "vless", name: "TW-Home", country_code: "TW" },
    { ...base, type: "anytls", name: "SG-A", country_code: "SG" },
    { ...base, type: "ss", name: "KR-SS", country_code: "KR", cipher: "aes-256-gcm" },
    { ...base, type: "anytls", name: "HK-Chained", country_code: "HK", "dialer-proxy": "SG-A" },
    { ...base, type: "anytls", name: "JP-01 A", country_code: "JP" },
    { ...base, type: "anytls", name: "JP 原生真家宽 · AnyTLS", country_code: "JP" },
    { ...base, type: "hysteria2", name: "JP-HY2", country_code: "JP" },
    { ...base, type: "vless", name: "JP-CDN", country_code: "JP" },
  ];
  for (const client of ["clash", "flclash", "stash"]) {
    const config = parse(render(nodes, client));
    const relay = config["proxy-groups"].find(
      (g: any) => g.name === "[中转] 🚀 亚洲近邻TCP跳板",
    );
    expect(relay).toBeTruthy();
    expect(relay.type).toBe("url-test");
    expect(relay.interval).toBe(180);
    expect(relay.tolerance).toBe(100);
    expect(relay.proxies).toEqual(["HK-Reality", "KR-SS", "SG-A", "TW-Home"]);

    const relayed = config.proxies.filter((p: any) => p.name.startsWith("⚡→ "));
    expect(relayed.map((p: any) => p.name)).toEqual([
      "⚡→ JP 原生真家宽 · AnyTLS",
      "⚡→ JP-01 A",
    ]);
    for (const p of relayed)
      expect(p["dialer-proxy"]).toBe("[中转] 🚀 亚洲近邻TCP跳板");

    const jpRelay = config["proxy-groups"].find(
      (g: any) => g.name === "[中转·日区] 日本跳板优选",
    );
    expect(jpRelay.type).toBe("select");
    expect(jpRelay.proxies).toEqual([
      "⚡→ JP 原生真家宽 · AnyTLS",
      "⚡→ JP-01 A",
    ]);
    const jpRegion = config["proxy-groups"].find(
      (g: any) => g.name === "[地区·日区] 日本节点",
    );
    expect(jpRegion.proxies.slice(0, 2)).toEqual([
      "[动态·日区] 日本最佳低延迟",
      "[中转·日区] 日本跳板优选",
    ]);
    expect(jpRegion.proxies.some((name: string) => name.startsWith("⚡→ "))).toBe(
      false,
    );
    const premium = config["proxy-groups"].find(
      (g: any) => g.name === "精选高级",
    );
    expect(premium.proxies[0]).toBe("[7897] 主出站");
    expect(premium.proxies).toContain("[中转·日区] 日本跳板优选");
    const main = config["proxy-groups"].find((g: any) => g.name === "[7897] 主出站");
    expect(main.proxies.some((name: string) => name.startsWith("⚡→ "))).toBe(
      false,
    );
    expect(main.proxies).toContain("[地区·日区] 日本节点");
    expect(main.proxies).not.toContain("[动态·日区] 日本最佳低延迟");
    expect(main.proxies).not.toContain("JP-01 A");
    const terminal = config["proxy-groups"].find(
      (g: any) => g.name === "[7898] 副出站",
    );
    if (client === "stash") expect(terminal).toBeUndefined();
    else {
      expect(
        terminal.proxies.some((name: string) => name.startsWith("⚡→ ")),
      ).toBe(false);
      expect(terminal.proxies).toContain("[地区·日区] 日本节点");
    }

    expect(
      config["proxy-groups"].some(
        (g: any) => g.name === "[动态·全局] 🌐 日常全网优选",
      ),
    ).toBe(false);
    const dynamicJp = config["proxy-groups"].find(
      (g: any) => g.name === "[动态·日区] 日本最佳低延迟",
    );
    for (const name of ["⚡→ JP 原生真家宽 · AnyTLS", "⚡→ JP-01 A"]) {
      expect(relay.proxies.includes(name)).toBe(false);
      expect(dynamicJp.proxies.includes(name)).toBe(false);
    }
  }
  const sing = render(nodes, "sing-box");
  expect(sing.includes("⚡→")).toBe(false);
  const b64 = Buffer.from(render(nodes, "base64"), "base64").toString("utf8");
  expect(b64.includes("⚡→")).toBe(false);
});

it("来源编码会清洗上游前缀并补上本源编码", () => {
  const config = parse(
    build(
      [
        {
          config: { ...base, type: "ss", name: "[MY] JP-01", country_code: "JP" },
          premium: false,
          source: "SDKDNS",
          sourceCode: "SD",
        },
      ],
      subscriptionOptions({ target: "clash" }, "", "clash")!,
      [],
      7897,
    ).body,
  );
  expect(config.proxies[0].name).toBe("[SD] JP-01");
  expect(
    config["proxy-groups"].some(
      (g: { name: string }) => g.name === "[源·SD] 🌐 供应商 SD 专区",
    ),
  ).toBe(true);
});

it("关闭 relayPremium 后精选高级不再挂载目标跳板组", () => {
  const nodes = [
    { ...base, type: "vless", name: "HK-Reality", country_code: "HK" },
    { ...base, type: "anytls", name: "JP-01 A", country_code: "JP" },
  ];
  const config = parse(
    build(
      nodes.map((config) => ({ config, premium: false })),
      subscriptionOptions({ target: "clash" }, "", "clash")!,
      [],
      7897,
      [],
      "",
      7898,
      "JP",
      undefined,
      true,
      { premium: false },
    ).body,
  );
  const premium = config["proxy-groups"].find(
    (g: { name: string }) => g.name === "精选高级",
  );
  const jpRegion = config["proxy-groups"].find(
    (g: { name: string }) => g.name === "[地区·日区] 日本节点",
  );
  expect(premium.proxies[0]).toBe("[7897] 主出站");
  expect(premium.proxies).not.toContain("[中转·日区] 日本跳板优选");
  expect(jpRegion.proxies).toContain("[中转·日区] 日本跳板优选");
  expect(jpRegion.proxies.some((name: string) => name.startsWith("⚡→ "))).toBe(
    false,
  );
});

it("有精选高级节点时默认仍走高级主备，跳板组排在其后", () => {
  const config = parse(
    build(
      [
        {
          config: { ...base, type: "vless", name: "HK-Reality", country_code: "HK" },
          premium: false,
        },
        {
          config: { ...base, type: "anytls", name: "JP-01 A", country_code: "JP" },
          premium: false,
        },
        {
          config: {
            ...base,
            type: "anytls",
            name: "RE-Home",
            country_code: "JP",
          },
          premium: true,
        },
      ],
      subscriptionOptions({ target: "clash" }, "", "clash")!,
      [],
      7897,
    ).body,
  );
  const premium = config["proxy-groups"].find(
    (g: { name: string }) => g.name === "精选高级",
  );
  expect(premium.proxies[0]).toBe("[动态·精选高级] ⭐ 精选高级主备");
  expect(premium.proxies).toContain("[中转·日区] 日本跳板优选");
  expect(premium.proxies.indexOf("[中转·日区] 日本跳板优选")).toBeGreaterThan(
    premium.proxies.indexOf("RE-Home"),
  );
});

it("默认去掉节点国旗，开启后保留；系统组带图标", () => {
  const nodes = [
    {
      ...base,
      type: "anytls",
      name: "🇯🇵日本-01 A",
      country_code: "JP",
    },
  ];
  const stripped = parse(
    build(
      nodes.map((config) => ({ config, premium: false })),
      subscriptionOptions({ target: "clash" }, "", "clash")!,
      [],
      7897,
      [],
      "",
      7898,
      "JP",
      undefined,
      true,
      { origin: "https://sub.example" },
    ).body,
  );
  expect(stripped.proxies[0].name).toBe("日本-01 A");
  expect(
    stripped["proxy-groups"].find((g: { name: string }) => g.name === "[7897] 主出站")
      .icon,
  ).toBe("https://sub.example/icons/main.png");
  expect(
    stripped["proxy-groups"].find((g: { name: string }) => g.name === "精选高级")
      .icon,
  ).toBe("https://sub.example/icons/premium.png");
  const flagged = parse(
    build(
      nodes.map((config) => ({ config, premium: false })),
      subscriptionOptions({ target: "clash" }, "", "clash")!,
      [],
      7897,
      [],
      "",
      7898,
      "JP",
      undefined,
      true,
      { groupNameFlags: true, nodeNameFlags: true },
    ).body,
  );
  expect(flagged.proxies[0].name).toBe("🇯🇵日本-01 A");
  expect(
    flagged["proxy-groups"].some(
      (g: { name: string }) => g.name === "[地区·日区] 🇯🇵 日本节点",
    ),
  ).toBe(true);
});

it("关闭目标跳板组手工选择后恢复自动测速", () => {
  const config = parse(
    build(
      [
        { ...base, type: "vless", name: "HK-Reality", country_code: "HK" },
        { ...base, type: "anytls", name: "JP-01 A", country_code: "JP" },
      ].map((config) => ({ config, premium: false })),
      subscriptionOptions({ target: "clash" }, "", "clash")!,
      [],
      7897,
      [],
      "",
      7898,
      "JP",
      undefined,
      true,
      { relayManual: false },
    ).body,
  );
  const hop = config["proxy-groups"].find(
    (g: { name: string }) => g.name === "[中转] 🚀 亚洲近邻TCP跳板",
  );
  expect(hop.type).toBe("url-test");
  const relay = config["proxy-groups"].find(
    (g: { name: string }) => g.name === "[中转·日区] 日本跳板优选",
  );
  expect(relay.type).toBe("url-test");
  expect(relay.interval).toBe(300);
  expect(relay.tolerance).toBe(50);
});

it("无亚洲近邻 TCP 跳板时不生成空跳板组", () => {
  const nodes = [
    { ...base, type: "hysteria2", name: "HK-HY2", country_code: "HK" },
    { ...base, type: "vless", name: "US-TCP", country_code: "US" },
    { ...base, type: "anytls", name: "JP-A", country_code: "JP" },
  ];
  const config = parse(render(nodes, "flclash"));
  expect(
    config["proxy-groups"].some(
      (g: any) => g.name === "[中转] 🚀 亚洲近邻TCP跳板",
    ),
  ).toBe(false);
  expect(config.proxies.some((p: any) => p.name.startsWith("⚡→ "))).toBe(false);
});
