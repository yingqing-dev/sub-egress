<script setup lang="ts">
import { computed } from "vue";
import {
  Activity,
  ArrowUpRight,
  Layers,
  ShieldCheck,
  Zap,
} from "@lucide/vue";
import type { Workspace } from "@egress/contracts";

const props = defineProps<{ model: Workspace }>();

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
const heroTitle = computed(() => {
  if (!totalNodes.value) return "尚未接入可用节点";
  if (!testedNodes.value) return "出站链路已就绪，等待测活";
  if (healthyNodes.value === 0) return "全部节点未响应";
  if (healthyNodes.value === totalNodes.value) return "全部出站节点运行健康";
  return `${healthyNodes.value} / ${totalNodes.value} 节点连通正常`;
});
const heroSub = computed(() => {
  if (!totalNodes.value) return "添加 HTTPS 订阅或 SOCKS5 链接后，自动生成地区分组、中转链与设备配置。";
  if (!testedNodes.value)
    return `当前已聚合 ${enabledSources.value} 个启用源、${totalNodes.value} 个节点（${tcpCount.value} 个纯 TCP）；点击「立即诊断」获取实时延迟。`;
  return `可用率 ${healthRatio.value}% · 主/副端口 ${props.model.settings.port} / ${props.model.settings.terminal ?? 7898} · 每 ${props.model.platform.interval}h 自动刷新。`;
});

// 与订阅生成使用同一套跳板大区、目标大区和纯 TCP 筛选。Same hop/target filters as subscription build.
const RELAY_TCP_TYPES = new Set(["anytls", "vless", "vmess", "trojan", "ss"]);
function regionList(configured: string | undefined, fallback: string) {
  return [
    ...new Set(
      (configured?.trim() ? configured : fallback)
        .toUpperCase()
        .split(/[,\s，]+/)
        .filter(Boolean),
    ),
  ];
}
const relayHopRegions = computed(() =>
  regionList(props.model.platform.relayHops, "HK,TW,SG,KR"),
);
const relayTargetRegions = computed(() =>
  regionList(props.model.platform.relayTargets, "JP"),
);
function isCleanTcpNode(node: Workspace["nodes"][number]) {
  if (node.manual || node.dialer) return false;
  if (/cdn|xhttp/i.test(node.name)) return false;
  return RELAY_TCP_TYPES.has(String(node.type || "").toLowerCase());
}
const relayJumpNodes = computed(() =>
  props.model.nodes.filter(
    (n) =>
      !n.premium &&
      relayHopRegions.value.includes(n.region) &&
      isCleanTcpNode(n),
  ),
);
const relayJpTargets = computed(() =>
  props.model.nodes.filter(
    (n) =>
      !n.premium &&
      relayTargetRegions.value.includes(n.region) &&
      isCleanTcpNode(n),
  ),
);
const relayActive = computed(
  () => relayJumpNodes.value.length > 0 && relayJpTargets.value.length > 0,
);
const relayRegionsText = computed(() => {
  const codes = [...new Set(relayJumpNodes.value.map((n) => n.region))].sort();
  return codes.length ? codes.join(" · ") : relayHopRegions.value.join(" · ");
});
const sourceGroupsEffective = computed(
  () =>
    props.model.settings.sourceGroups ??
    props.model.platform.sourceGroups ??
    true,
);
const relayManualEffective = computed(
  () =>
    props.model.settings.relayManual ??
    props.model.platform.relayManual ??
    true,
);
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
  anytls: { label: "AnyTLS", color: "#c94416" },
  vless: { label: "VLESS", color: "#e58a3a" },
  ss: { label: "SS", color: "#1d7a4b" },
  trojan: { label: "Trojan", color: "var(--ink)" },
  vmess: { label: "VMess", color: "#9c998e" },
  hysteria2: { label: "HY2", color: "#b88400" },
  tuic: { label: "TUIC", color: "#2f6f8f" },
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
      color: protoPalette[key]?.color ?? "#8e8e93",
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
</script>

<template>
  <div class="ov">
    <!-- 唯一绝对主角：实时状态 + SVG 拓扑画布 + 无卡片指标带 -->
    <section class="heroPanel">
      <div class="heroTop">
        <div class="heroHeading">
          <span class="heroEyebrow">
            <i class="statusDot" :class="healthTone"></i>
            <span v-if="!totalNodes">等待配置</span>
            <span v-else-if="!testedNodes">待测速 · 端口 {{ model.settings.port }} / {{ model.settings.terminal ?? 7898 }}</span>
            <span v-else>可用率 {{ healthRatio }}% · 端口 {{ model.settings.port }} / {{ model.settings.terminal ?? 7898 }}</span>
          </span>
          <h2>{{ heroTitle }}</h2>
          <p>{{ heroSub }}</p>
        </div>
        <div class="heroActions">
          <RouterLink to="/devices" class="ghostAction">
            设备订阅
            <ArrowUpRight />
          </RouterLink>
          <RouterLink
            :to="!totalNodes ? '/sources?add=1' : '/diagnosis'"
            class="primaryAction"
          >
            <Activity v-if="totalNodes" />
            {{ !totalNodes ? "添加订阅源" : "立即诊断" }}
          </RouterLink>
        </div>
      </div>

      <!-- 精密 SVG 拓扑画布（微弱点阵工程底纹 + 贝塞尔连线 + 克制脉冲） -->
      <div class="topoCanvas" :class="{ active: relayActive }">
        <div class="topoCanvasHead">
          <span class="topoTag">
            <Zap class="topoTagIcon" />
            中转拓扑 · 亚洲近邻纯净 TCP 跳板
          </span>
          <span class="topoBadge" :class="{ on: relayActive }">
            {{ relayActive ? "已自动启用 · Clash 系" : "待满足条件自动启用" }}
          </span>
        </div>

        <div class="topoStage">
          <!-- 背景贝塞尔连线 SVG -->
          <svg
            class="topoLines"
            viewBox="0 0 1000 120"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="relayGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="currentColor" stop-opacity="0.22" />
                <stop offset="50%" stop-color="currentColor" stop-opacity="0.65" />
                <stop offset="100%" stop-color="currentColor" stop-opacity="0.35" />
              </linearGradient>
            </defs>
            <!-- 主路由贝塞尔曲线 -->
            <path
              id="routeMain"
              d="M 115 60 C 210 60, 225 60, 315 60 C 425 60, 465 60, 565 60 C 685 60, 745 60, 885 60"
              fill="none"
              stroke="url(#relayGrad)"
              stroke-width="2"
              stroke-dasharray="5 5"
              class="routePath"
            />
            <!-- 上下旁路弧线（示意多源/多跳板池汇聚） -->
            <path
              d="M 165 60 C 235 60, 250 28, 345 28 C 440 28, 455 60, 530 60"
              fill="none"
              stroke="currentColor"
              stroke-opacity="0.14"
              stroke-width="1.25"
            />
            <path
              d="M 165 60 C 235 60, 250 92, 345 92 C 440 92, 455 60, 530 60"
              fill="none"
              stroke="currentColor"
              stroke-opacity="0.14"
              stroke-width="1.25"
            />
            <!-- 仅激活态运行的单一克制光点 -->
            <circle
              v-if="relayActive"
              r="4"
              class="flowDot"
              fill="var(--accent)"
            >
              <animateMotion dur="3.6s" repeatCount="indefinite">
                <mpath href="#routeMain" />
              </animateMotion>
            </circle>
          </svg>

          <!-- 4 个精密节点坐标 -->
          <div class="topoNodes">
            <div class="nodeBox">
              <span class="nodeStep mono">01</span>
              <strong>客户端入口</strong>
              <small class="mono">{{ model.settings.port }} / {{ model.settings.terminal ?? 7898 }}</small>
            </div>
            <div class="nodeBox" :class="{ lit: relayJumpNodes.length > 0 }">
              <span class="nodeStep mono">02 · url-test</span>
              <strong>亚洲近邻 TCP 池</strong>
              <small class="mono">{{ relayJumpNodes.length }} 个 · {{ relayRegionsText }}</small>
            </div>
            <div class="nodeBox" :class="{ lit: relayJpTargets.length > 0 }">
              <span class="nodeStep mono"
                >03 · {{ relayManualEffective ? "select" : "url-test" }}</span
              >
              <strong>{{ relayTargetRegions.join(" / ") }} 落地</strong>
              <small class="mono"
                >{{ relayJpTargets.length }} 个链式副本 ·
                {{ relayManualEffective ? "手工选择" : "自动测速" }}</small
              >
            </div>
            <div class="nodeBox end">
              <span class="nodeStep mono">04</span>
              <strong><ShieldCheck class="shieldIcon" /> 原生出口 IP</strong>
              <small>仅由末跳决定纯净度</small>
            </div>
          </div>
        </div>

        <p class="topoFoot">
          <template v-if="relayActive">
            interval 600s · tolerance 150ms · 自动剔除 CDN / xhttp / UDP，绝不回填测速组以防环路。
          </template>
          <template v-else>
            当订阅同时包含「港 / 台 / 新 / 韩 纯直连 TCP 跳板」与「日本纯直连 TCP 落地」时，自动启用 <code>[中转] 🚀 亚洲近邻TCP跳板</code>。
          </template>
        </p>
      </div>

      <!-- 底部无卡片指标带（hairline 分隔，告别 4 个独立白方盒） -->
      <div class="statStrip">
        <RouterLink to="/sources" class="statCell">
          <span class="statLabel">可见订阅源</span>
          <div class="statValueRow">
            <strong class="mono">{{ model.sources.length }}</strong>
            <small>{{ enabledSources }} 启用 · {{ sharedSources }} 共享</small>
          </div>
        </RouterLink>
        <RouterLink to="/nodes" class="statCell">
          <span class="statLabel">可用节点</span>
          <div class="statValueRow">
            <strong class="mono">{{ totalNodes }}</strong>
            <small>{{ tcpCount }} TCP · {{ premiumNodes }} 高级</small>
          </div>
        </RouterLink>
        <RouterLink to="/rules" class="statCell">
          <span class="statLabel">分流策略</span>
          <div class="statValueRow">
            <strong class="mono">{{ totalRules }}</strong>
            <small>个人 {{ model.settings.rules.length }} · 全局 {{ model.platform.rules.length }} · {{ enabledGroups }} 组</small>
          </div>
        </RouterLink>
        <RouterLink to="/diagnosis" class="statCell" :class="`tone-${healthTone}`">
          <span class="statLabel">连接健康度</span>
          <div class="statValueRow">
            <strong class="mono">{{ healthyNodes }}<span class="slash"> / {{ totalNodes }}</span></strong>
            <small>{{ !testedNodes ? "待测速" : `${healthRatio}% 可用` }}</small>
          </div>
        </RouterLink>
      </div>
      <p class="settingsStrip">
        当前生成设置：供应商分组{{ sourceGroupsEffective ? "开启" : "关闭" }} ·
        目标跳板组{{ relayManualEffective ? "手工选择" : "自动测速" }} ·
        策略组国旗{{
          model.platform.groupNameFlags ? "显示" : "隐藏"
        }}
        · 节点国旗{{ model.platform.nodeNameFlags ? "显示" : "隐藏" }}。
        <RouterLink to="/rules">账号设置</RouterLink>
        <template v-if="model.me.role === 'admin'">
          ·
          <RouterLink to="/admin/rules">全局设置</RouterLink>
        </template>
      </p>
    </section>

    <!-- 极简下方双栏：左分布协议 / 右订阅源 -->
    <div class="twoCol">
      <section class="panelCard">
        <div class="panelHead">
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
        <div class="panelHead">
          <div class="panelTitle">
            <h2>订阅源概况</h2>
          </div>
          <RouterLink to="/sources" class="panelLink">管理来源 →</RouterLink>
        </div>

        <div v-if="sortedSources.length" class="sourceList">
          <div v-for="source in sortedSources" :key="source.id" class="sourceRow">
            <span class="sourceDot" :class="{ on: source.enabled }"></span>
            <div class="sourceMain">
              <strong>{{ source.code }} · {{ source.name }}</strong>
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

/* 唯一主角 Hero Panel */
.heroPanel {
  padding: 26px 28px 0;
  border-radius: var(--radius-lg);
  background: var(--paper);
  box-shadow: var(--shadow-card);
  border: none;
  overflow: hidden;
}
.heroPanel > * + * {
  margin-top: 22px;
}
.heroTop {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
}
.heroHeading {
  display: grid;
  gap: 6px;
  max-width: 680px;
}
.heroEyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 560;
  color: var(--muted);
}
.statusDot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--muted);
}
.statusDot.ok {
  background: var(--ok);
  box-shadow: 0 0 0 4px var(--ok-bg);
}
.statusDot.warn {
  background: var(--warn);
  box-shadow: 0 0 0 4px var(--warn-bg);
}
.statusDot.bad {
  background: var(--bad);
  box-shadow: 0 0 0 4px var(--bad-bg);
}
.heroHeading h2 {
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.03em;
  line-height: 1.2;
  color: var(--ink);
}
.heroHeading p {
  font-size: 13.5px;
  color: var(--muted);
  line-height: 1.5;
}
.heroActions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
.ghostAction,
.primaryAction {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  transition: background-color 0.16s var(--ease-apple), transform 0.16s var(--ease-apple);
}
.ghostAction {
  background: var(--surface-subtle);
  color: var(--ink);
}
.ghostAction:hover {
  background: var(--surface-hover);
}
.ghostAction svg {
  width: 14px;
  height: 14px;
  color: var(--muted);
}
.primaryAction {
  background: var(--ink);
  color: var(--paper);
}
.primaryAction:hover {
  background: color-mix(in srgb, var(--ink) 86%, var(--accent));
  transform: translateY(-0.5px);
}
.primaryAction svg {
  width: 15px;
  height: 15px;
}

/* SVG 工程点阵拓扑画布 */
.topoCanvas {
  padding: 18px 20px 16px;
  border-radius: var(--radius-md);
  background-color: var(--surface-subtle);
  background-image: radial-gradient(rgba(29, 29, 31, 0.08) 1px, transparent 1px);
  background-size: 18px 18px;
  color: var(--accent);
}
:global(.dark) .topoCanvas {
  background-image: radial-gradient(rgba(255, 255, 255, 0.09) 1px, transparent 1px);
}
.topoCanvasHead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.topoTag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 620;
  color: var(--ink);
}
.topoTagIcon {
  width: 14px;
  height: 14px;
  color: var(--accent);
}
.topoBadge {
  padding: 2px 9px;
  border-radius: var(--radius-xs);
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
  background: var(--paper);
}
.topoBadge.on {
  color: var(--ok);
  background: var(--ok-bg);
}
.topoStage {
  position: relative;
  margin-top: 14px;
  min-height: 112px;
  display: flex;
  align-items: center;
}
.topoLines {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  color: var(--accent);
}
.topoCanvas:not(.active) .topoLines {
  color: var(--muted);
}
.routePath {
  animation: dashDrift 18s linear infinite;
}
.topoCanvas:not(.active) .routePath {
  animation: none;
}
@keyframes dashDrift {
  to {
    stroke-dashoffset: -100;
  }
}
@media (prefers-reduced-motion: reduce) {
  .routePath,
  .flowDot {
    animation: none;
  }
}
.topoNodes {
  position: relative;
  z-index: 1;
  width: 100%;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 18px;
}
.nodeBox {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 13px 15px;
  border-radius: var(--radius-md);
  background: var(--paper);
  box-shadow: 0 0 0 1px var(--edge-soft);
  color: var(--ink);
  min-width: 0;
}
.nodeBox.lit {
  box-shadow: 0 0 0 1px var(--accent), 0 4px 14px var(--tint);
}
.nodeBox.end {
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--ok) 45%, transparent);
}
.nodeStep {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--muted);
  letter-spacing: 0.02em;
}
.nodeBox strong {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 13.5px;
  font-weight: 650;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.nodeBox small {
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.shieldIcon {
  width: 14px;
  height: 14px;
  color: var(--ok);
  flex: none;
}
.topoFoot {
  margin-top: 12px;
  font-size: 11.5px;
  color: var(--muted);
}
.topoFoot code {
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--paper);
  color: var(--ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
}

/* 底部无卡片 hairline 指标带 */
.statStrip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 20px -28px 0;
  border-top: 1px solid var(--edge-soft);
}
.settingsStrip {
  margin: 0 -28px;
  padding: 12px 28px 16px;
  border-top: 1px solid var(--edge-soft);
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}
.settingsStrip a {
  display: inline;
  margin-left: 8px;
  color: var(--accent);
}
.statCell {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
  padding: 18px 24px 20px;
  border-radius: 0;
  border-right: 1px solid var(--edge-soft);
  transition: background-color 0.16s var(--ease-apple);
}
.statCell:last-child {
  border-right: none;
}
.statCell:hover {
  background: var(--surface-subtle);
}
.statLabel {
  font-size: 12px;
  font-weight: 560;
  color: var(--muted);
}
.statValueRow {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.statValueRow strong {
  font-size: 26px;
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.025em;
  color: var(--ink);
}
.statValueRow .slash {
  font-size: 15px;
  font-weight: 500;
  color: var(--muted);
}
.statValueRow small {
  font-size: 11.5px;
  color: var(--muted);
  white-space: nowrap;
}
.statCell.tone-ok strong {
  color: var(--ok);
}
.statCell.tone-warn strong {
  color: var(--warn);
}
.statCell.tone-bad strong {
  color: var(--bad);
}

/* 下方极简双栏 */
.twoCol {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 20px;
  align-items: stretch;
}
.panelCard {
  padding: 20px 24px;
  border-radius: var(--radius-lg);
  margin-top: 0;
  border: none;
  background: var(--paper);
  box-shadow: var(--shadow-card);
}
.panelCard > * + * {
  margin-top: 14px;
}
.panelHead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--edge-soft);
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
.mutedIcon {
  width: 16px;
  height: 16px;
  color: var(--muted);
}
.panelLink {
  padding: 4px 10px;
  font-size: 12.5px;
  font-weight: 560;
  color: var(--accent);
  border-radius: var(--radius-xs);
  white-space: nowrap;
}
.panelLink:hover {
  background: var(--tint);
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
  border-radius: var(--radius-xs);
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
.protoBlock {
  padding-top: 14px;
  border-top: 1px solid var(--edge-soft);
  display: grid;
  gap: 9px;
}
.protoBar {
  display: flex;
  height: 7px;
  border-radius: var(--radius-xs);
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
  background: var(--edge);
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
  padding: 1px 6px;
  border-radius: var(--radius-xs);
  font: 560 10.5px/1.5 var(--font-mono);
  color: var(--muted);
  box-shadow: inset 0 0 0 1px var(--edge);
}
.tag.premium {
  color: var(--warn);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--warn) 40%, transparent);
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
  min-width: 52px;
  text-align: right;
  font: 600 11.5px/1.4 var(--font-mono);
  color: var(--muted);
  white-space: nowrap;
}
.sourceState.on {
  color: var(--ok);
}
.emptyInline {
  font-size: 13px;
  color: var(--muted);
  padding: 12px 0;
}

@media (max-width: 1100px) {
  .topoLines {
    display: none;
  }
  .topoNodes {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 860px) {
  .statStrip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .statCell:nth-child(2n) {
    border-right: none;
  }
  .statCell:nth-child(-n + 2) {
    border-bottom: 1px solid var(--edge-soft);
  }
  .twoCol {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 520px) {
  .heroPanel {
    padding: 20px 18px 0;
  }
  .statStrip {
    margin: 18px -18px 0;
    grid-template-columns: minmax(0, 1fr);
  }
  .statCell {
    border-right: none;
    border-bottom: 1px solid var(--edge-soft);
  }
  .statCell:last-child {
    border-bottom: none;
  }
  .topoNodes {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>