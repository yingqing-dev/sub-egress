<script setup lang="ts">
import { computed } from "vue";
import { ArrowUpRight } from "@lucide/vue";
import { Router, Smartphone, Send, Box } from "@lucide/vue";
import type { Workspace } from "@egress/contracts";

const props = defineProps<{ model: Workspace }>();
const regionNames = new Intl.DisplayNames(["zh-CN"], { type: "region" });
const regionStats = computed(() => {
  const counts = new Map<string, number>();
  for (const node of props.model.nodes)
    counts.set(node.region, (counts.get(node.region) ?? 0) + 1);
  return [...counts]
    .map(([code, count]) => ({
      code,
      count,
      label: /^[A-Z]{2}$/.test(code)
        ? (regionNames.of(code) ?? code)
        : "其他地区",
    }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
});
const topRegions = computed(() => regionStats.value.slice(0, 8));
const maxRegion = computed(() => topRegions.value[0]?.count ?? 1);
const remainingRegions = computed(() =>
  Math.max(0, regionStats.value.length - 8),
);
const remainingNodes = computed(() =>
  regionStats.value.slice(8).reduce((total, region) => total + region.count, 0),
);
const healthyNodes = computed(
  () =>
    props.model.nodes.filter((node) => node.latency?.endsWith(" ms")).length,
);
</script>

<template>
  <section v-if="!model.nodes.length" class="panelHead">
    <div>
      <h2>{{ !model.sources.length ? "添加第一个订阅源" : "暂无可用节点" }}</h2>
      <p v-if="!model.sources.length">
        添加 HTTPS 订阅链接或 SOCKS5 代理链接，然后为设备生成订阅链接。共享来源需由管理员授权。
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
  <div class="metrics">
    <RouterLink
      v-for="[key, to, label, value] in [
        ['sources', '/sources', '可见订阅源', model.sources.length],
        ['nodes', '/nodes', '可用节点', model.nodes.length],
        [
          'rules',
          '/rules',
          '分流规则',
          model.settings.rules.length + model.platform.rules.length,
        ],
        [
          'health',
          '/diagnosis',
          '连接正常',
          healthyNodes + ' / ' + model.nodes.length,
        ],
      ]"
      :key="String(key)"
      :to="String(to)"
    >
      <small>{{ label }}<ArrowUpRight /></small
      ><strong>{{ value }}</strong></RouterLink
    >
  </div>
  <section class="overviewDistribution">
    <div class="line">
      <h2>节点分布</h2>
      <RouterLink to="/nodes">查看全部节点 →</RouterLink>
    </div>
    <div class="regionBars">
      <div v-for="region in topRegions" :key="region.code" class="regionBar">
        <span class="regionName"
          >{{ region.label }} <small>{{ region.code }}</small></span
        >
        <span class="barTrack"
          ><i
            :style="{
              width: Math.max(5, (region.count / maxRegion) * 100) + '%',
            }"
          ></i
        ></span>
        <strong>{{ region.count }}</strong>
      </div>
    </div>
    <p v-if="remainingRegions" class="remainingRegions">
      另有 {{ remainingRegions }} 个地区，共 {{ remainingNodes }} 个节点
    </p>
  </section>
  <section class="overviewSources">
    <div class="line">
      <h2>订阅源概况</h2>
      <RouterLink to="/sources">管理订阅源 →</RouterLink>
    </div>
    <div class="row" v-for="source in model.sources" :key="source.id">
      <strong>{{ source.name }}</strong><span>{{ source.count }} 个节点</span
      ><em :class="{ on: source.enabled }">{{
        source.enabled ? "已启用" : "已停用"
      }}</em>
    </div>
  </section>
  <section class="quickDevices">
    <div class="line">
      <h2>快速生成设备订阅</h2>
      <RouterLink to="/devices">全部客户端与高级选项 →</RouterLink>
    </div>
    <div class="quickGrid">
      <RouterLink
        v-for="[id, name, icon] in [
          ['clash', 'Clash / Mihomo', Router],
          ['stash', 'Stash', Smartphone],
          ['flclash', 'FlClash', Send],
          ['sing-box', 'Sing-box', Box],
        ]"
        :key="id"
        :to="{ path: '/devices', query: { client: id } }"
      >
        <span><component :is="icon" /></span>
        <strong>{{ name }}</strong>
        <ArrowUpRight />
      </RouterLink>
    </div>
  </section>
</template>

<style scoped>
.overviewDistribution,
.overviewSources {
  margin-top: 20px;
}
.quickDevices {
  margin-top: 20px;
}
.quickGrid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-top: 17px;
}
.quickGrid a {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 11px;
  border: 1px solid var(--edge);
  border-radius: 11px;
  background: var(--bg);
  color: var(--ink);
  font-size: 12px;
  font-weight: 620;
}
.quickGrid a:hover {
  border-color: #bdcde7;
  background: var(--tint);
}
.quickGrid a > span {
  display: grid;
  place-items: center;
  width: 29px;
  height: 29px;
  border-radius: 8px;
  background: var(--paper);
  color: var(--accent);
}
.quickGrid a > span svg {
  width: 15px;
  height: 15px;
}
.quickGrid a > strong {
  flex: 1;
}
.quickGrid a > svg {
  width: 13px;
  height: 13px;
  color: var(--muted);
}
@media (max-width: 760px) {
  .quickGrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.regionBars {
  display: grid;
  gap: 11px;
  margin-top: 20px;
}
.regionBar {
  display: grid;
  grid-template-columns: 145px minmax(80px, 1fr) 30px;
  align-items: center;
  gap: 14px;
}
.regionName {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.regionName small {
  margin-left: 6px;
  font-size: 11px;
  font-weight: 500;
}
.barTrack {
  display: block;
  height: 8px;
  overflow: hidden;
  border-radius: 99px;
  background: var(--rail);
}
.barTrack i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--accent), #6c98f1);
  transition: width 0.3s ease;
}
.regionBar > strong {
  text-align: right;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.remainingRegions {
  margin-top: 15px;
  padding-top: 13px;
  border-top: 1px solid var(--edge);
  font-size: 12px;
}
@media (max-width: 720px) {
  .regionBar {
    grid-template-columns: 105px minmax(60px, 1fr) 24px;
    gap: 9px;
  }
}
</style>
