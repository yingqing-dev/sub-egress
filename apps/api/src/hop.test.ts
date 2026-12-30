import { expect, test } from "bun:test";
import { displayProxyName } from "@egress/builders";
import { inspectHops, inspectProxyHop, needsHopInspect, reuseHop } from "./hop";

const locator = {
  resolve: async (host: string) =>
    host === "jp.example" ? "203.0.113.10" : host === "hk.example" ? "203.0.113.20" : null,
  country: async (ip: string) =>
    ip === "203.0.113.10" ? "CN" : ip === "203.0.113.20" ? "HK" : null,
};

test("入口地区与名称地区不一致时记为自带中转", async () => {
  expect(
    await inspectProxyHop(
      {
        name: "日本-01",
        type: "anytls",
        server: "jp.example",
        port: 443,
        country_code: "JP",
      },
      locator,
    ),
  ).toMatchObject({ hop: "relay", entry_country: "CN" });
});

test("入口地区与名称地区一致时记为直连", async () => {
  expect(
    await inspectProxyHop(
      {
        name: "香港-01",
        type: "anytls",
        server: "hk.example",
        port: 443,
        country_code: "HK",
      },
      locator,
    ),
  ).toMatchObject({ hop: "direct", entry_country: "HK" });
});

test("手动节点和解析失败记为未知，显示名只给中转加符号", async () => {
  const nodes = await inspectHops(
    [
      {
        name: "公司 WiFi",
        type: "socks5",
        server: "100.64.0.1",
        port: 1080,
        manual_only: true,
        country_code: "OTHER",
      },
      {
        name: "日本-01",
        type: "anytls",
        server: "jp.example",
        port: 443,
        country_code: "JP",
      },
    ],
    locator,
  );
  expect(nodes[0]?.hop).toBe("unknown");
  expect(nodes[1]?.hop).toBe("relay");
  expect(displayProxyName(nodes[0]!)).toBe("公司 WiFi");
  expect(displayProxyName(nodes[1]!)).toBe("↪ 日本-01");
});

test("入口未知时需要继续探测，手动节点探测过后不再重试", () => {
  expect(
    needsHopInspect([
      {
        name: "日本-01",
        type: "anytls",
        server: "jp.example",
        hop: "unknown",
        entry_country: null,
        hop_checked: "2026-12-30T00:00:00.000Z",
      },
    ]),
  ).toBe(true);
  expect(
    needsHopInspect([
      {
        name: "公司 WiFi",
        type: "socks5",
        server: "100.64.0.1",
        manual_only: true,
        hop: "unknown",
        entry_country: null,
        hop_checked: "2026-12-30T00:00:00.000Z",
      },
    ]),
  ).toBe(false);
});

test("分类未变时保留上次探测时间", () => {
  const previous = [
    {
      name: "日本-01",
      type: "anytls",
      hop: "relay",
      entry_country: "CN",
      hop_checked: "2026-12-30T00:00:00.000Z",
    },
  ];
  expect(
    reuseHop(
      [
        {
          name: "日本-01",
          type: "anytls",
          hop: "relay",
          entry_country: "CN",
          hop_checked: "2026-12-30T01:00:00.000Z",
        },
      ],
      previous,
    )[0]?.hop_checked,
  ).toBe("2026-12-30T00:00:00.000Z");
});
