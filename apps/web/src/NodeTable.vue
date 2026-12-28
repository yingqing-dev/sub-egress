<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  Activity,
  ArrowDownWideNarrow,
  Globe2,
  Layers,
  Network,
  Search,
  Server,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
} from "@lucide/vue";
import FieldSelect from "@egress/ui/FieldSelect.vue";
import type { Workspace } from "@egress/contracts";
import { useSave } from "./state";
const props = defineProps<{ nodes: Workspace["nodes"] }>();
const region = ref(""),
  protocol = ref(""),
  source = ref(""),
  search = ref(""),
  selectedGroup = ref(""),
  sortByLatency = ref(false),
  groupsOpen = ref(true);
const page = ref(1),
  pageSize = 25;
const save = useSave();
const regional = new Intl.DisplayNames(["zh-CN"], { type: "region" });
const labels = computed(() =>
  Object.fromEntries(
    options("region").map((code) => [
      code,
      /^[A-Z]{2}$/.test(code) ? regional.of(code) + " · " + code : "其他地区",
    ]),
  ),
);
function options(key: "region" | "type" | "source") {
  return [...new Set(props.nodes.map((node) => node[key]))];
}
const keyOf = (node: Workspace["nodes"][number]) =>
  node.feed + "-" + node.index;
const regionGroups = [
  ["HK", "🇭🇰", "港区", "香港最佳低延迟"],
  ["JP", "🇯🇵", "日区", "日本最佳低延迟"],
  ["SG", "🇸🇬", "狮城", "新加坡最佳低延迟"],
  ["TW", "🇨🇳", "台区", "台湾最佳低延迟"],
  ["US", "🇺🇸", "美区", "美国最佳低延迟"],
  ["KR", "🇰🇷", "韩区", "韩国最佳低延迟"],
  ["GB", "🇬🇧", "英区", "英国最佳低延迟"],
  ["DE", "🇩🇪", "德区", "德国最佳低延迟"],
] as const;
type DynamicGroup = {
  name: string;
  type: "url-test" | "fallback";
  strategy: string;
  members: string[];
  nodes: Workspace["nodes"];
  interval: number;
  tolerance: number;
};
const dynamicGroups = computed<DynamicGroup[]>(() => {
  const standard = props.nodes.filter(
    (node) => !node.manual && !node.dialer && !node.premium,
  );
  const premium = props.nodes.filter(
    (node) => !node.manual && !node.dialer && node.premium,
  );
  const groups: DynamicGroup[] = [];
  for (const [code, flag, short, label] of regionGroups) {
    const nodes = standard.filter((node) => node.region === code);
    if (!nodes.length) continue;
    groups.push({
      name: `[动态·${short}] ${flag} ${label}`,
      type: "url-test",
      strategy: "同国低延迟自动优选",
      members: nodes.map(keyOf),
      nodes,
      interval: 300,
      tolerance: 50,
    });
  }
  if (premium.length) {
    const sorted = [...premium].sort((a, b) => {
      const score = (node: Workspace["nodes"][number]) => [
        node.name.includes(" A ") || node.name.includes("AnyTLS") ? 0 : 1,
        node.name.includes("01") || node.name.includes("主线") ? 0 : 1,
        node.name,
      ];
      const left = score(a);
      const right = score(b);
      return (
        Number(left[0]) - Number(right[0]) ||
        Number(left[1]) - Number(right[1]) ||
        String(left[2]).localeCompare(String(right[2]), "en")
      );
    });
    groups.push({
      name: "[动态·精选高级] ⭐ 精选高级主备",
      type: "fallback",
      strategy: "精选高级节点主备容灾",
      members: sorted.map(keyOf),
      nodes: sorted,
      interval: 300,
      tolerance: 50,
    });
  }
  if (standard.length) {
    groups.push({
      name: "[动态·全局] 🌐 日常全网优选",
      type: "url-test",
      strategy: "日常普通节点全网低延迟优选",
      members: standard.map(keyOf),
      nodes: standard,
      interval: 300,
      tolerance: 100,
    });
  }
  return groups;
});
const activeGroup = computed(() =>
  dynamicGroups.value.find((group) => group.name === selectedGroup.value),
);
const filtered = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  const result = props.nodes.filter(
    (node) =>
      (!activeGroup.value || activeGroup.value.members.includes(keyOf(node))) &&
      (!region.value || node.region === region.value) &&
      (!protocol.value || node.type === protocol.value) &&
      (!source.value || node.source === source.value) &&
      [
        node.name,
        node.source,
        node.type,
        node.server,
        labels.value[node.region],
      ]
        .join(" ")
        .toLowerCase()
        .includes(keyword),
  );
  if (!sortByLatency.value) return result;
  const latency = (node: Workspace["nodes"][number]) =>
    node.latency?.endsWith(" ms") ? Number.parseFloat(node.latency) : Infinity;
  return [...result].sort((a, b) => latency(a) - latency(b));
});
const pageCount = computed(() =>
  Math.max(1, Math.ceil(filtered.value.length / pageSize)),
);
const visible = computed(() =>
  filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize),
);
watch([region, protocol, source, search, selectedGroup, sortByLatency], () => {
  page.value = 1;
});
watch(pageCount, (count) => {
  if (page.value > count) page.value = count;
});
function reset() {
  search.value = region.value = protocol.value = source.value = "";
  selectedGroup.value = "";
  sortByLatency.value = false;
}
function tone(value?: string) {
  if (!value || ["未测速", "待检测"].includes(value)) return "idle";
  if (value.endsWith(" ms"))
    return Number.parseFloat(value) > 1000 ? "slow" : "ok";
  return "bad";
}
function bestLatency(group: DynamicGroup) {
  const values = group.nodes
    .map((node) =>
      node.latency?.endsWith(" ms") ? Number.parseFloat(node.latency) : NaN,
    )
    .filter(Number.isFinite);
  return values.length ? Math.min(...values) : null;
}
function selectGroup(name: string) {
  selectedGroup.value = selectedGroup.value === name ? "" : name;
}
function ping(node?: Workspace["nodes"][number]) {
  save.mutate({
    path: "ping",
    method: "POST",
    data: node
      ? { feed: node.feed, index: node.index }
      : {
          nodes: filtered.value.map((item) => ({
            feed: item.feed,
            index: item.index,
          })),
        },
  });
}
</script>
<template>
  <section>
    <div class="groupBoard">
      <div class="groupBoardHead">
        <div>
          <div class="panelTitleRow">
            <h2>节点与自动选择组</h2>
            <span class="countPill">{{ dynamicGroups.length }} 个动态组</span>
          </div>
          <p>
            延迟来自服务端探测。选择动态组可筛选成员；普通节点与精选高级节点严格隔离。
          </p>
        </div>
        <button
          type="button"
          class="uiBtn ghost compact"
          @click="groupsOpen = !groupsOpen"
        >
          {{ groupsOpen ? "收起动态组" : "展开动态组" }}
        </button>
      </div>
      <div v-if="groupsOpen && dynamicGroups.length" class="groupGrid">
        <button
          v-for="group in dynamicGroups"
          :key="group.name"
          type="button"
          class="groupCard"
          :class="{ active: selectedGroup === group.name }"
          :aria-pressed="selectedGroup === group.name"
          @click="selectGroup(group.name)"
        >
          <span class="groupCardTop">
            <strong>{{ group.name }}</strong>
            <em>{{ group.type }}</em>
          </span>
          <small>{{ group.strategy }}</small>
          <span class="groupFoot">
            <span>{{ group.members.length }} 个节点</span>
            <b v-if="bestLatency(group) != null">
              <Activity />{{ bestLatency(group) }} ms
            </b>
            <span>{{ group.interval }}s / {{ group.tolerance }}ms</span>
          </span>
        </button>
      </div>
    </div>
    <div class="line">
      <h2>
        节点列表 <em>{{ filtered.length }} / {{ nodes.length }}</em>
      </h2>
      <button
        class="primary"
        :disabled="save.isPending.value || !filtered.length"
        @click="ping()"
      >
        <Activity />{{
          save.isPending.value
            ? "检测中…"
            : "测活当前 (" + filtered.length + ")"
        }}
      </button>
    </div>
    <div class="filters">
      <label class="search"
        ><Search /><input
          aria-label="搜索节点"
          type="search"
          v-model="search"
          placeholder="搜索节点或来源"
      /></label>
      <FieldSelect
        v-model="region"
        label="地区"
        empty="全部地区"
        :options="options('region')"
        :labels="labels"
        ><Globe2
      /></FieldSelect>
      <FieldSelect
        v-model="protocol"
        label="协议"
        empty="全部协议"
        :options="options('type')"
        ><Network
      /></FieldSelect>
      <FieldSelect
        v-model="source"
        label="订阅源"
        empty="全部来源"
        :options="options('source')"
        ><Layers
      /></FieldSelect>
      <button
        type="button"
        class="sortButton"
        :class="{ active: sortByLatency }"
        aria-label="按延迟排序"
        title="按测试延迟从低到高排序"
        @click="sortByLatency = !sortByLatency"
      >
        <ArrowDownWideNarrow />
      </button>
      <button
        class="reset"
        title="重置筛选"
        aria-label="重置筛选"
        :disabled="
          !region &&
          !search &&
          !source &&
          !protocol &&
          !selectedGroup &&
          !sortByLatency
        "
        @click="reset"
      >
        <RotateCcw />
      </button>
    </div>
    <div class="nodeGrid">
      <div class="columns heading">
        <span>节点名称</span><span>地区</span><span>订阅源</span
        ><span>协议</span><span>延迟</span><span>操作</span>
      </div>
      <div
        class="columns"
        v-for="node in visible"
        :key="node.feed + '-' + node.index"
      >
        <strong
          ><Server /><span class="nodeIdentity"
            ><b>{{ node.name }}</b
            ><small v-if="node.server"
              >{{ node.server }}:{{ node.port }}</small
            ></span
          ></strong
        ><span>{{ labels[node.region] }}</span
        ><span>{{ node.source }}</span
        ><span
          ><em>{{ node.type }}</em></span
        >
        <small class="latency" :class="tone(node.latency)">{{
          node.latency || "待检测"
        }}</small>
        <button
          class="uiBtn soft compact"
          :disabled="save.isPending.value"
          @click="ping(node)"
        >
          检测
        </button>
      </div>
      <p v-if="!filtered.length">
        {{
          nodes.length ? "没有符合筛选条件的节点" : "暂无节点，请先添加订阅源"
        }}
      </p>
      <div v-if="filtered.length" class="pager">
        <small
          >显示 {{ (page - 1) * pageSize + 1 }}–{{
            Math.min(page * pageSize, filtered.length)
          }}
          / {{ filtered.length }} 个节点</small
        >
        <div>
          <button aria-label="上一页" :disabled="page <= 1" @click="page--">
            <ChevronLeft /></button
          ><span>{{ page }} / {{ pageCount }}</span
          ><button
            aria-label="下一页"
            :disabled="page >= pageCount"
            @click="page++"
          >
            <ChevronRight />
          </button>
        </div>
      </div>
    </div>
    <p v-if="save.error.value" role="alert">{{ save.error.value.message }}</p>
  </section>
</template>
<style scoped>
.groupBoard {
  padding: 16px;
  margin-bottom: 22px;
  border: 1px solid var(--edge);
  border-radius: 14px;
  background: var(--bg);
}
.groupBoardHead {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.groupBoardHead > div {
  min-width: 0;
}
.groupBoardHead h2 {
  margin: 0;
}
.groupBoardHead p {
  margin: 5px 0 0;
  font-size: 11px;
  line-height: 1.55;
}
.groupGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 9px;
  margin-top: 14px;
}
.groupCard {
  display: grid;
  gap: 7px;
  min-width: 0;
  padding: 11px;
  border: 1px solid var(--edge);
  border-radius: 11px;
  background: var(--paper);
  color: var(--ink);
  text-align: left;
  transition:
    border-color 0.15s,
    background 0.15s,
    box-shadow 0.15s;
}
.groupCard:hover {
  border-color: var(--accent);
  background: var(--paper);
}
.groupCard.active {
  border-color: var(--accent);
  background: var(--tint);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 12%, transparent);
}
.groupCardTop {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 7px;
}
.groupCardTop strong {
  overflow: hidden;
  font-size: 11px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.groupCardTop em {
  flex: none;
  padding: 2px 6px;
  background: var(--bg);
  color: var(--muted);
  font-size: 9px;
  font-style: normal;
  text-transform: uppercase;
}
.groupCard > small {
  font-size: 10px;
}
.groupFoot {
  display: flex;
  align-items: center;
  gap: 7px;
  padding-top: 7px;
  border-top: 1px solid var(--edge);
  color: var(--muted);
  font-size: 9px;
}
.groupFoot b {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 5px;
  border-radius: 5px;
  color: var(--ok);
  background: var(--ok-bg);
  font-weight: 650;
}
.groupFoot b svg {
  width: 10px;
  height: 10px;
}
.groupFoot > span:last-child {
  margin-left: auto;
}
.filters {
  display: grid;
  grid-template-columns:
    minmax(180px, 1.7fr) minmax(136px, 1fr) minmax(130px, 1fr)
    minmax(160px, 1.2fr) 40px 40px;
  gap: 10px;
}
.filters .search,
.reset,
.sortButton {
  height: 40px;
  background: var(--paper);
  min-width: 0;
}
.search input {
  width: 100%;
}
.reset {
  justify-content: center;
  padding: 0;
  color: var(--muted);
  border: 1px solid var(--edge);
}
.reset:disabled,
.sortButton:disabled {
  cursor: default;
  opacity: 0.45;
}
.sortButton {
  justify-content: center;
  padding: 0;
  border: 1px solid var(--edge);
  color: var(--muted);
}
.sortButton.active {
  border-color: var(--accent);
  background: var(--tint);
  color: var(--accent);
}
.nodeGrid {
  border: 1px solid var(--edge);
  border-radius: 12px;
  overflow: hidden;
}
.columns {
  display: grid;
  grid-template-columns: 1.5fr 1fr 1.4fr 0.85fr 0.9fr 58px;
  gap: 12px;
  align-items: center;
  padding: 15px 18px;
  overflow-wrap: anywhere;
}
.columns + .columns {
  border-top: 1px solid var(--edge);
}
.columns:hover,
.heading {
  background: var(--bg);
}
.heading {
  font-size: 12px;
  color: var(--muted);
  font-weight: 600;
  padding-block: 12px;
}
.columns strong {
  display: flex;
  gap: 10px;
  align-items: center;
}
.columns strong svg {
  color: var(--accent);
  width: 32px;
  height: 32px;
  padding: 7px;
  border-radius: 9px;
  background: var(--tint);
}
.nodeIdentity {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.nodeIdentity b {
  overflow-wrap: anywhere;
  font-weight: 600;
}
.nodeIdentity small {
  display: block;
  max-width: 230px;
  overflow: hidden;
  color: var(--muted);
  font-size: 10px;
  font-weight: 450;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.columns button {
  color: var(--accent);
  padding: 6px 10px;
  font-size: 13px;
}
.columns > :last-child {
  justify-self: end;
}
.heading > :last-child {
  padding-right: 10px;
}
.nodeGrid > p {
  text-align: center;
  padding: 32px;
}
.latency {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  gap: 7px;
  min-width: 74px;
  padding: 4px 0;
  font: 600 12px/1.4 var(--font-mono);
  white-space: nowrap;
  color: var(--muted);
}
.latency::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.latency.ok {
  color: var(--ok);
}
.latency.slow {
  color: var(--warn);
}
.latency.bad {
  color: var(--bad);
}
.latency.idle {
  color: var(--muted);
}
.pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 18px;
  border-top: 1px solid var(--edge);
  background: var(--paper);
}
.pager > div {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pager button {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid var(--edge);
  border-radius: 9px;
  color: var(--ink);
}
.pager button:disabled {
  opacity: 0.38;
}
.pager svg {
  width: 16px;
  height: 16px;
}
.pager span {
  min-width: 58px;
  text-align: center;
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
@media (max-width: 1120px) {
  .filters {
    grid-template-columns: repeat(3, minmax(0, 1fr)) 40px 40px;
  }
  .search {
    grid-column: 1/-1;
  }
}
@media (max-width: 720px) {
  .filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .reset,
  .sortButton {
    width: 100%;
  }
  .groupBoardHead {
    flex-wrap: wrap;
  }
  .columns {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: 14px;
    font-size: 13px;
  }
  .heading {
    display: none;
  }
  .columns > :nth-child(even) {
    justify-self: end;
  }
  .columns:nth-child(2) {
    border: 0;
  }
  .pager {
    align-items: flex-start;
    padding: 12px 14px;
  }
}
</style>
