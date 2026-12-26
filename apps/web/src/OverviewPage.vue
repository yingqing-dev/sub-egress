<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Box,
  Layers,
  Router,
  Send,
  ShieldCheck,
  Smartphone,
  Zap,
} from "@lucide/vue";
import type { Workspace } from "@egress/contracts";
import { request } from "./state";

const props = defineProps<{ model: Workspace }>();

const version = ref<string>("");
onMounted(async () => {
  try {
    const res = (await request("version")) as { version?: string };
    if (res?.version) version.value = res.version;
  } catch {
    // 版本号非关键路径，静默忽略
  }
});

const regionNames = new Intl.DisplayNames(["zh-CN"], { type: "region" });
const totalNodes = computed(() => props.model.nodes.length);
const totalRules = computed(
  () => props.model.settings.rules.length + props.model.platform.rules.length,
);
const enabledSources = computed(
  () => props.model.sources.filter((s) => s.enabled).length,
);
const sharedSources = computed(
  () => props.model.sources.filter((s) => s.shared).length,
);
const enabledGroups = computed(
  () => props.model.settings.groups.filter((g) => g.enabled).length,
);
const premiumNodes = computed(
  () => props.model.nodes.filter((n) => n.premium).length,
);

const healthyNodes = computed(
  () =>
    props.model.nodes.filter((node) => node.latency?.endsWith(" ms")).length,
);
const testedNodes = computed(
  () => props.model.nodes.filter((node) => Boolean(node.latency)).length,
);
const healthRatio = computed(() =>
  totalNodes.value ? Math.round((healthyNodes.value / totalNodes.value) * 100) : 0,
);
const healthTone = computed<"ok" | "warn" | "bad" | "idle">(() => {
  if (!totalNodes.value) return "idle";
  if (!testedNodes.value) return "warn";
  if (healthyNodes.value === 0) return "bad";
  if (healthyNodes.value === totalNodes.value) return "ok";
  return "warn";
});
const healthNote = computed(() => {
  if (!totalNodes.value) return "暂无可测节点";
  if (!testedNodes.value) return "尚未测速 · 点诊断";
  if (healthyNodes.value === 0) return "全部未响应 · 建议排查";
  if (healthyNodes.value === totalNodes.value) return "全部连通正常";
  return `可用率 ${healthRatio.value}% · 部分异常`;
});

// 与 @egress/builders 中 groups.ts 的亚洲近邻纯净 TCP 跳板规则保持一致
const RELAY_REGIONS = new Set(["HK", "TW", "SG", "KR"]);
const RELAY_TCP_TYPES = new Set(["anytls", "vless", "vmess", "trojan", "ss"]);
function isCleanTcpNode(node: Workspace["nodes"][number]) {
  if (node.manual || node.dialer) return false;
  if (/cdn|xhttp/i.test(node.name)) return false;
  return RELAY_TCP_TYPES.has(String(node.type || "").toLowerCase());
}
const relayJumpNodes = computed(() =>
  props.model.nodes.filter(
    (n) => !n.premium && RELAY_REGIONS.has(n.region) && isCleanTcpNode(n),
  ),
);
const relayJpTargets = computed(() =>
  props.model.nodes.filter(
    (n) => !n.premium && n.region === "JP" && isCleanTcpNode(n),
  ),
);
const relayActive = computed(
  () => relayJumpNodes.value.length > 0 && relayJpTargets.value.length > 0,
);
const relayRegionsText = computed(() => {
  const codes = [...new Set(relayJumpNodes.value.map((n) => n.region))].sort();
  return codes.length ? codes.join(" / ") : "HK / TW / SG / KR";
});

const tcpCount = computed(
  () =>
    props.model.nodes.filter((n) =>
      RELAY_TCP_TYPES.has(String(n.type || "").toLowerCase()),
    ).length,
);

const regionStats = computed(() => {
  const counts = new Map<string, number>();
  for (const node of props.model.nodes)
    counts.set(node.region, (counts.get(node.region) ?? 0) + 1);
  return [...counts]
    .map(([code, count]) => ({
      code,
      count,
      pct: totalNodes.value ? Math.round((count / totalNodes.value) * 100) : 0,
      label: /^[A-Z]{2}$/.test(code)
        ? (regionNames.of(code) ?? code)
        : "其他地区",
    }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
});
const topRegions = computed(() => regionStats.value.slice(0, 6));
const maxRegion = computed(() => topRegions.value[0]?.count ?? 1);
const remainingRegions = computed(() =>
  Math.max(0, regionStats.value.length - 6),
);
const remainingNodes = computed(() =>
  regionStats.value.slice(6).reduce((total, region) => total + region.count, 0),
);

const protoPalette: Record<string, { label: string; color: string }> = {
  anytls: { label: "AnyTLS", color: "#2857ce" },
  vless: { label: "VLESS", color: "#4f7cf0" },
  ss: { label: "SS", color: "#0f9f8e" },
  trojan: { label: "Trojan", color: "#6d5bd0" },
  vmess: { label: "VMess", color: "#8094b2" },
  hysteria2: { label: "HY2", color: "#d97706" },
  tuic: { label: "TUIC", color: "#ea580c" },
};
const protoStats = computed(() => {
  const counts = new Map<string, number>();
  for (const node of props.model.nodes) {
    const key = String(node.type || "other").toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts]
    .map(([key, count]) => ({
      key,
      count,
      pct: totalNodes.value ? (count / totalNodes.value) * 100 : 0,
      label: protoPalette[key]?.label ?? key.toUpperCase(),
      color: protoPalette[key]?.color ?? "#94a3b8",
    }))
    .sort((a, b) => b.count - a.count);
});

const sortedSources = computed(() =>
  [...props.model.sources].sort(
    (a, b) =>
      Number(b.enabled) - Number(a.enabled) ||
      b.count - a.count ||
      a.name.localeCompare(b.name, "zh-CN"),
  ),
);

function statusLabel(tone: "ok" | "warn" | "bad" | "idle") {
  if (tone === "ok") return "出站健康";
  if (tone === "bad") return "需要排查";
  if (tone === "warn") return "待测速";
  return "等待配置";
}

const clients = [
  { id: "clash", name: "Clash / Mihomo", note: "YAML · 通用", icon: Router },
  { id: "flclash", name: "FlClash", note: "YAML · 桌面端", icon: Send },
  { id: "stash", name: "Stash", note: "YAML · iOS/Mac", icon: Smartphone },
  { id: "sing-box", name: "Sing-box", note: "JSON · 精简", icon: Box },
];
</script>

<template>
  <div class="ov">
    <!-- 顶部状态与端口带 -->
    <div class="statusStrip">
      <div class="stripLeft">
        <span class="statePill" :class="healthTone">
          <i class="dot"></i>
          {{ statusLabel(healthTone) }}
        </span>
        <span class="stripText">
          <template v-if="!totalNodes">
            尚未导入可用节点，先添加订阅源即可生成出站配置。
          </template>
          <template v-else-if="!testedNodes">
            当前共 {{ totalNodes }} 个节点待测活，点击右侧「立即诊断」获取实时延迟。
          </template>
          <template v-else>
            {{ healthyNodes }} / {{ totalNodes }} 节点响应正常 · {{ tcpCount }} 个纯 TCP · {{ enabledSources }} 个活跃源
          </template>
        </span>
      </div>
      <div class="stripRight">
        <span class="metaChip">
          主/副端口
          <b class="mono">{{ model.settings.port }} / {{ model.settings.terminal ?? 7898 }}</b>
        </span>
        <span class="metaChip">
          刷新
          <b class="mono">{{ model.platform.interval }}h</b>
        </span>
        <span v-if="version" class="metaChip versionChip mono">v{{ version }}</span>
        <RouterLink to="/diagnosis" class="diagLink">
          <Activity />
          立即诊断
        </RouterLink>
      </div>
    </div>

    <!-- 空状态引导 -->
    <section v-if="!totalNodes" class="emptyHero">
      <div>
        <h2>{{ !model.sources.length ? "添加第一个订阅源" : "暂无可用节点" }}</h2>
        <p v-if="!model.sources.length">
          添加 HTTPS 订阅链接或 SOCKS5 代理链接，系统会自动聚合地区组、生成亚洲近邻 TCP 跳板与设备订阅。
        </p>
        <p v-else-if="model.sources.every((source) => !source.enabled)">
          全部订阅源已停用，请先启用一个来源。
        </p>
        <p
          v-else-if="
            !model.sources.some((source) => source.enabled && source.subscribed)
          "
        >
          请开启个人订阅，或联系管理员检查共享授权。
        </p>
        <p v-else>检查来源配置和最近同步结果，确认存在可导入节点。</p>
      </div>
      <RouterLink
        class="uiBtn primary"
        :to="model.sources.length ? '/sources' : '/sources?add=1'"
      >
        {{ model.sources.length ? "查看订阅源" : "添加订阅源" }} <ArrowUpRight />
      </RouterLink>
    </section>

    <!-- 4 列紧凑 KPI -->
    <div class="kpiGrid">
      <RouterLink to="/sources" class="kpiCard">
        <div class="kpiHead">
          <span>可见订阅源</span>
          <ArrowUpRight />
        </div>
        <strong class="mono">{{ model.sources.length }}</strong>
        <small>{{ enabledSources }} 已启用 · {{ sharedSources }} 共享</small>
      </RouterLink>

      <RouterLink to="/nodes" class="kpiCard">
        <div class="kpiHead">
          <span>可用节点</span>
          <ArrowUpRight />
        </div>
        <strong class="mono">{{ totalNodes }}</strong>
        <small>{{ tcpCount }} TCP · {{ premiumNodes }} 高级</small>
      </RouterLink>

      <RouterLink to="/rules" class="kpiCard">
        <div class="kpiHead">
          <span>分流规则</span>
          <ArrowUpRight />
        </div>
        <strong class="mono">{{ totalRules }}</strong>
        <small>个人 {{ model.settings.rules.length }} · 全局 {{ model.platform.rules.length }} · {{ enabledGroups }} 组</small>
      </RouterLink>

      <RouterLink to="/diagnosis" class="kpiCard" :class="`tone-${healthTone}`">
        <div class="kpiHead">
          <span>连接健康度</span>
          <ArrowUpRight />
        </div>
        <strong class="mono">
          {{ healthyNodes }} <span class="slash">/ {{ totalNodes }}</span>
        </strong>
        <div class="healthBar">
          <i :style="{ width: (totalNodes ? (healthyNodes / totalNodes) * 100 : 0) + '%' }"></i>
        </div>
        <small>{{ healthNote }}</small>
      </RouterLink>
    </div>

    <!-- 核心拓扑：亚洲近邻纯净 TCP 跳板链 -->
    <section class="relayPanel">
      <div class="panelHeader">
        <div class="panelTitle">
          <Zap class="accentIcon" />
          <h2>出站与中转拓扑</h2>
          <span class="relayBadge" :class="{ active: relayActive }">
            {{ relayActive ? "已自动启用 · Clash 系" : "未触发" }}
          </span>
        </div>
        <span class="panelMeta mono">
          interval 600s · tolerance 150ms · 防环路隔离
        </span>
      </div>
      <div class="topology">
        <div class="topoNode">
          <small>入口</small>
          <strong>客户端流量</strong>
          <span class="mono">{{ model.settings.port }} / {{ model.settings.terminal ?? 7898 }}</span>
        </div>
        <ArrowRight class="topoArrow" :class="{ flowing: relayActive }" />
        <div class="topoNode" :class="{ highlight: relayJumpNodes.length > 0 }">
          <small>前置跳板池（url-test）</small>
          <strong>亚洲近邻纯净 TCP</strong>
          <span class="mono">
            {{ relayJumpNodes.length }} 个 · {{ relayRegionsText }}
          </span>
        </div>
        <ArrowRight class="topoArrow" :class="{ flowing: relayActive }" />
        <div class="topoNode" :class="{ highlight: relayJpTargets.length > 0 }">
          <small>链式落地（⚡→）</small>
          <strong>日本纯净 TCP 节点</strong>
          <span class="mono">{{ relayJpTargets.length }} 个自动生成副本</span>
        </div>
        <ArrowRight class="topoArrow" :class="{ flowing: relayActive }" />
        <div class="topoNode endNode">
          <small>目标站点可见</small>
          <strong><ShieldCheck class="inlineIcon" /> 原生出口 IP</strong>
          <span>仅由最后一跳决定纯净度</span>
        </div>
      </div>
      <p class="relayNote">
        <template v-if="relayActive">
          导出 Clash / FlClash / Stash 订阅时自动排除 CDN、xhttp 与 UDP（HY2/TUIC），保留原节点不动，生成 <code>⚡→</code> 链式副本置顶至日区与主/副出站。
        </template>
        <template v-else>
          同时存在「港/台/新/韩 纯直连 TCP 跳板」和「日本纯直连 TCP 落地」时，订阅会自动生成 <code>[中转] 🚀 亚洲近邻TCP跳板</code> 与 <code>⚡→</code> 链式节点。
        </template>
      </p>
    </section>

    <!-- 双栏主体：左分布 + 右订阅源 -->
    <div class="twoCol">
      <section class="panelCard">
        <div class="panelHeader">
          <div class="panelTitle">
            <Layers class="mutedIcon" />
            <h2>节点分布与协议</h2>
          </div>
          <RouterLink to="/nodes" class="panelLink">全部节点 →</RouterLink>
        </div>

        <div v-if="topRegions.length" class="regionList">
          <div v-for="region in topRegions" :key="region.code" class="regionItem">
            <span class="regionLabel">
              {{ region.label }}
              <em class="mono">{{ region.code }}</em>
            </span>
            <span class="regionTrack">
              <i :style="{ width: Math.max(4, (region.count / maxRegion) * 100) + '%' }"></i>
            </span>
            <span class="regionNum mono">{{ region.count }}</span>
            <span class="regionPct mono">{{ region.pct }}%</span>
          </div>
        </div>
        <p v-else class="emptyInline">暂无节点数据</p>

        <p v-if="remainingRegions" class="subFoot">
          另有 {{ remainingRegions }} 个地区，共 {{ remainingNodes }} 个节点
        </p>

        <div v-if="protoStats.length" class="protoBlock">
          <div class="protoBar">
            <i
              v-for="p in protoStats"
              :key="p.key"
              :style="{ width: p.pct + '%', background: p.color }"
              :title="`${p.label}: ${p.count}`"
            ></i>
          </div>
          <div class="protoLegend">
            <span v-for="p in protoStats" :key="p.key" class="legendItem">
              <i :style="{ background: p.color }"></i>
              {{ p.label }} <b class="mono">{{ p.count }}</b>
            </span>
          </div>
        </div>
      </section>

      <section class="panelCard">
        <div class="panelHeader">
          <div class="panelTitle">
            <h2>订阅源概况</h2>
          </div>
          <RouterLink to="/sources" class="panelLink">管理来源 →</RouterLink>
        </div>

        <div v-if="sortedSources.length" class="sourceList">
          <div v-for="source in sortedSources" :key="source.id" class="sourceRow">
            <span class="sourceDot" :class="{ on: source.enabled }"></span>
            <div class="sourceMain">
              <strong>{{ source.name }}</strong>
              <div class="sourceTags">
                <span v-if="source.shared" class="tag">共享</span>
                <span v-if="source.premium" class="tag premium">高级</span>
                <span
                  v-for="fmt in source.formats.slice(0, 2)"
                  :key="fmt"
                  class="tag mono"
                >
                  {{ fmt }}
                </span>
              </div>
            </div>
            <div class="sourceRight">
              <span class="sourceCount mono">{{ source.count }} 节点</span>
              <span class="sourceState" :class="{ on: source.enabled }">
                {{ source.enabled ? "已启用" : "已停用" }}
              </span>
            </div>
          </div>
        </div>
        <p v-else class="emptyInline">尚未添加订阅源</p>
      </section>
    </div>

    <!-- 底部设备订阅快捷入口（严格单行） -->
    <section class="panelCard">
      <div class="panelHeader">
        <div class="panelTitle">
          <h2>快速生成设备订阅</h2>
        </div>
        <RouterLink to="/devices" class="panelLink">高级参数 →</RouterLink>
      </div>
      <div class="clientGrid">
        <RouterLink
          v-for="c in clients"
          :key="c.id"
          :to="{ path: '/devices', query: { client: c.id } }"
          class="clientCard"
        >
          <span class="clientIcon"><component :is="c.icon" /></span>
          <div class="clientText">
            <strong>{{ c.name }}</strong>
            <small>{{ c.note }}</small>
          </div>
          <ArrowUpRight class="clientArrow" />
        </RouterLink>
      </div>
    </section>
  </div>
</template>

<style scoped>
.ov {
  display: grid;
  gap: 20px;
}
.mono {
  font-variant-numeric: tabular-nums;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

/* 顶部状态条：无边框纯净浮层，靠极柔阴影区分画布 */
.statusStrip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 10px 12px 10px 14px;
  border: none;
  border-radius: 14px;
  background: var(--paper);
  box-shadow: var(--shadow-card);
}
.stripLeft,
.stripRight {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.statePill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 11px;
  border-radius: 99px;
  font-size: 12px;
  font-weight: 620;
  white-space: nowrap;
}
.statePill .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.statePill.ok {
  color: var(--ok);
  background: var(--ok-bg);
}
.statePill.warn {
  color: var(--warn);
  background: var(--warn-bg);
}
.statePill.bad {
  color: var(--bad);
  background: var(--bad-bg);
}
.statePill.idle {
  color: var(--muted);
  background: var(--surface-subtle);
}
.stripText {
  font-size: 13px;
  color: var(--muted);
}
.metaChip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 99px;
  background: var(--surface-subtle);
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
}
.metaChip b {
  color: var(--ink);
  font-weight: 600;
}
.versionChip {
  color: var(--accent);
  background: var(--tint);
  font-weight: 620;
}
.diagLink {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border-radius: 99px;
  background: var(--accent);
  color: #fff;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  transition: background-color 0.16s var(--ease-apple), transform 0.16s var(--ease-apple);
}
.diagLink:hover {
  background: var(--accent-hover);
  transform: translateY(-0.5px);
}
.diagLink svg {
  width: 14px;
  height: 14px;
}

/* 空状态 */
.emptyHero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 24px;
}

/* KPI 卡片：纯白浮层 + 极柔阴影，零硬边框 */
.kpiGrid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}
.kpiCard {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  text-align: left;
  gap: 6px;
  padding: 18px 20px;
  border: none;
  border-radius: var(--radius-lg);
  background: var(--paper);
  box-shadow: var(--shadow-card);
  transition: box-shadow 0.2s var(--ease-apple), transform 0.2s var(--ease-apple);
}
.kpiCard:hover {
  background: var(--paper);
  box-shadow: var(--shadow-card-hover);
  transform: translateY(-2px);
}
.kpiHead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  font-weight: 580;
  color: var(--muted);
}
.kpiHead svg {
  width: 14px;
  height: 14px;
  color: var(--muted);
  opacity: 0.7;
}
.kpiCard strong {
  font-size: 32px;
  font-weight: 680;
  line-height: 1.12;
  letter-spacing: -0.03em;
  color: var(--ink);
  margin-top: 2px;
}
.kpiCard .slash {
  font-size: 17px;
  font-weight: 500;
  color: var(--muted);
}
.kpiCard small {
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpiCard.tone-bad strong {
  color: var(--bad);
}
.kpiCard.tone-warn strong {
  color: var(--warn);
}
.kpiCard.tone-ok strong {
  color: var(--ok);
}
.healthBar {
  height: 4px;
  border-radius: 99px;
  overflow: hidden;
  background: var(--surface-subtle);
  margin: 3px 0 2px;
}
.healthBar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--ok);
  transition: width 0.3s var(--ease-apple);
}
.tone-warn .healthBar i {
  background: var(--warn);
}
.tone-bad .healthBar i {
  background: var(--bad);
}

/* 通用面板 */
.relayPanel,
.panelCard {
  padding: 20px 22px;
  border-radius: var(--radius-lg);
  margin-top: 0;
  border: none;
  box-shadow: var(--shadow-card);
  background: var(--paper);
}
.relayPanel > * + *,
.panelCard > * + * {
  margin-top: 16px;
}
.panelHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.panelTitle {
  display: flex;
  align-items: center;
  gap: 8px;
}
.panelTitle h2 {
  font-size: 15.5px;
  font-weight: 650;
  letter-spacing: -0.02em;
}
.accentIcon {
  width: 16px;
  height: 16px;
  color: var(--accent);
}
.mutedIcon {
  width: 16px;
  height: 16px;
  color: var(--muted);
}
.panelMeta {
  font-size: 11.5px;
  color: var(--muted);
}
.panelLink {
  padding: 4px 10px;
  font-size: 12.5px;
  font-weight: 560;
  color: var(--accent);
  border-radius: 99px;
  white-space: nowrap;
}
.panelLink:hover {
  background: var(--tint);
}

/* 拓扑图：无边框微表面节点 + 克制流向微动效（全页唯一动效） */
.relayBadge {
  padding: 3px 9px;
  border-radius: 99px;
  font-size: 11px;
  font-weight: 620;
  color: var(--muted);
  background: var(--surface-subtle);
}
.relayBadge.active {
  color: var(--ok);
  background: var(--ok-bg);
}
.topology {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1.25fr) auto minmax(0, 1.25fr) auto minmax(0, 1.1fr);
  align-items: center;
  gap: 10px;
}
.topoNode {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 14px 16px;
  border: none;
  border-radius: 13px;
  background: var(--surface-subtle);
  min-width: 0;
}
.topoNode.highlight {
  background: var(--tint);
}
.topoNode.endNode {
  background: var(--ok-bg);
}
.topoNode small {
  font-size: 11px;
  color: var(--muted);
}
.topoNode strong {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 13.5px;
  font-weight: 640;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.topoNode span {
  font-size: 11.5px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.inlineIcon {
  width: 14px;
  height: 14px;
  color: var(--ok);
}
.topoArrow {
  width: 15px;
  height: 15px;
  color: var(--muted);
  opacity: 0.65;
}
.topoArrow.flowing {
  color: var(--accent);
  animation: pulseFlow 2.2s var(--ease-apple) infinite;
}
@keyframes pulseFlow {
  0%,
  100% {
    opacity: 0.45;
    transform: translateX(-1px);
  }
  50% {
    opacity: 1;
    transform: translateX(2px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .topoArrow.flowing {
    animation: none;
  }
}
.relayNote {
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.55;
}
.relayNote code {
  padding: 1.5px 6px;
  border-radius: 6px;
  background: var(--surface-subtle);
  color: var(--ink);
  font-size: 11.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

/* 双栏主体 */
.twoCol {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
}
.regionList {
  display: grid;
  gap: 12px;
}
.regionItem {
  display: grid;
  grid-template-columns: 114px minmax(60px, 1fr) 26px 38px;
  align-items: center;
  gap: 10px;
}
.regionLabel {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 580;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.regionLabel em {
  font-style: normal;
  font-size: 11px;
  font-weight: 500;
  color: var(--muted);
  background: transparent;
  padding: 0;
}
.regionTrack {
  height: 6px;
  border-radius: 99px;
  background: var(--surface-subtle);
  overflow: hidden;
}
.regionTrack i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
}
.regionNum {
  text-align: right;
  font-size: 13px;
  font-weight: 640;
}
.regionPct {
  text-align: right;
  font-size: 11.5px;
  color: var(--muted);
}
.subFoot {
  font-size: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--edge-soft);
}

/* 协议堆叠条 */
.protoBlock {
  padding-top: 14px;
  border-top: 1px solid var(--edge-soft);
  display: grid;
  gap: 9px;
}
.protoBar {
  display: flex;
  height: 7px;
  border-radius: 99px;
  overflow: hidden;
  gap: 2px;
  background: var(--surface-subtle);
}
.protoBar i {
  display: block;
  height: 100%;
}
.protoLegend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
}
.legendItem {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--muted);
}
.legendItem i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.legendItem b {
  color: var(--ink);
  font-weight: 600;
}

/* 订阅源列表：极淡分割线，无框清爽 */
.sourceList {
  display: grid;
}
.sourceRow {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 6px;
  border-bottom: 1px solid var(--edge-soft);
  border-radius: 8px;
}
.sourceRow:hover {
  background: var(--surface-subtle);
}
.sourceRow:last-child {
  border-bottom: none;
}
.sourceDot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #c7c7cc;
  flex: none;
}
.sourceDot.on {
  background: var(--ok);
}
.sourceMain {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.sourceMain strong {
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sourceTags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}
.tag {
  padding: 1.5px 6px;
  border-radius: 5px;
  font-size: 10.5px;
  font-weight: 560;
  color: var(--muted);
  background: var(--surface-subtle);
}
.tag.premium {
  color: var(--warn);
  background: var(--warn-bg);
}
.sourceRight {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}
.sourceCount {
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
}
.sourceState {
  padding: 3px 9px;
  border-radius: 99px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
  background: var(--surface-subtle);
  white-space: nowrap;
}
.sourceState.on {
  color: var(--ok);
  background: var(--ok-bg);
}

/* 客户端快速入口：无边框柔和微表面 + 严格单行 */
.clientGrid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.clientCard {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 15px;
  border: none;
  border-radius: 13px;
  background: var(--surface-subtle);
  min-width: 0;
  transition: background-color 0.16s var(--ease-apple), transform 0.16s var(--ease-apple);
}
.clientCard:hover {
  background: var(--tint);
  transform: translateY(-1px);
}
.clientIcon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--paper);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
  color: var(--accent);
  flex: none;
}
.clientIcon svg {
  width: 17px;
  height: 17px;
}
.clientText {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}
.clientText strong {
  font-size: 13.5px;
  font-weight: 630;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.clientText small {
  font-size: 11.5px;
  color: var(--muted);
  white-space: nowrap;
}
.clientArrow {
  width: 14px;
  height: 14px;
  color: var(--muted);
  opacity: 0.7;
  flex: none;
}
.emptyInline {
  font-size: 13px;
  color: var(--muted);
  padding: 12px 0;
}

@media (max-width: 1100px) {
  .topology {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .topoArrow {
    display: none;
  }
  .clientGrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 860px) {
  .kpiGrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .twoCol {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 520px) {
  .topology,
  .clientGrid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
