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
