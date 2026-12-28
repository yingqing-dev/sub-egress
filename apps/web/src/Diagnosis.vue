<script setup lang="ts">
import { computed, ref } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { z } from "zod";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "reka-ui";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Search,
} from "@lucide/vue";
import type { Workspace } from "@egress/contracts";
import { request } from "./state";

const routeResult = z.object({
  query: z.string(),
  normalized: z.string(),
  targetGroup: z.string(),
  category: z.enum(["direct", "main", "premium", "reject", "custom"]),
  matchedRule: z.string(),
  source: z.string(),
  effectiveNote: z.string(),
});
type RouteResult = z.infer<typeof routeResult>;
const targetList = z.object({
  admin: z.array(z.string()),
  user: z.array(z.string()),
});
const routingSchema = z.object({
  lines: z.array(z.string()),
  defaults: z.array(z.string()),
  overview: z.object({
    direct: targetList,
    proxy: targetList,
    premium: targetList,
    native: targetList,
  }),
});
const props = defineProps<{ model: Workspace; compact?: boolean }>();
const { data, error, isPending } = useQuery({
  queryKey: ["workspace", "routing"],
  queryFn: async () => routingSchema.parse(await request("routing")),
});
const input = ref(""),
  search = ref("");
const result = ref<RouteResult>(),
  checking = ref(false),
  checkError = ref("");
async function check() {
  const query = input.value.trim();
  if (!query || checking.value) return;
  checking.value = true;
  result.value = undefined;
  checkError.value = "";
  try {
    result.value = routeResult.parse(
      await request("routing/check?query=" + encodeURIComponent(query)),
    );
  } catch (failure) {
    checkError.value =
      failure instanceof Error ? failure.message : "无法计算这条查询";
  } finally {
    checking.value = false;
  }
}
const kinds = computed(() => {
  const counts = new Map<string, number>();
  for (const line of data.value?.defaults ?? []) {
    const kind = line.split(",")[0];
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts];
});
const filteredDefaults = computed(() =>
  (data.value?.defaults ?? []).filter((line) =>
    line.toLowerCase().includes(search.value.trim().toLowerCase()),
  ),
);
const overviewRows = computed(() => {
  const overview = data.value?.overview;
  if (!overview) return [];
  return [
    ["强制直连", overview.direct],
    ["普通代理", overview.proxy],
    ["精选高级", overview.premium],
    ["原生规则", overview.native],
  ] as const;
});
function targetLabel(target: string) {
  return (
    (
      {
        DIRECT: "直连",
        REJECT: "拒绝",
        精选高级: "精选高级",
      } as Record<string, string>
    )[target] ?? target
  );
}
type IssueGroup = {
  source: string;
  total: number;
  healthy: number;
  failed: number;
  untested: number;
  issues: Workspace["nodes"];
  breakdown: [string, number][];
};
const nodes = computed(() => props.model.nodes);
const healthy = computed(
  () => nodes.value.filter((node) => node.latency?.endsWith(" ms")).length,
);
const untested = computed(
  () =>
    nodes.value.filter(
      (node) => !node.latency || ["未测速", "待检测"].includes(node.latency),
    ).length,
);
const failed = computed(
  () => nodes.value.length - healthy.value - untested.value,
);
const issueGroups = computed<IssueGroup[]>(() => {
  const groups = new Map<
    string,
    Omit<IssueGroup, "breakdown"> & { statuses: Map<string, number> }
  >();
  for (const node of nodes.value) {
    const group = groups.get(node.source) ?? {
      source: node.source,
      total: 0,
      healthy: 0,
      failed: 0,
      untested: 0,
      issues: [],
      statuses: new Map<string, number>(),
    };
    group.total++;
    if (node.latency?.endsWith(" ms")) group.healthy++;
    else if (!node.latency || ["未测速", "待检测"].includes(node.latency))
      group.untested++;
    else {
      group.failed++;
      group.issues.push(node);
      const status = node.latency;
      group.statuses.set(status, (group.statuses.get(status) ?? 0) + 1);
    }
    groups.set(node.source, group);
  }
  return [...groups.values()]
    .filter((group) => group.failed > 0)
    .map(({ statuses, ...group }) => ({
      ...group,
      breakdown: [...statuses],
    }))
    .sort((a, b) => b.failed - a.failed);
});
</script>

<template>
  <section class="lookup">
    <div class="sectionIntro">
      <div>
        <h2>域名去向</h2>
        <p>按照当前保存的规则顺序预测出口，不发起实际连接。</p>
      </div>
      <Search />
    </div>
    <form class="lookupField" @submit.prevent="check">
      <Search />
      <input
        v-model="input"
        type="search"
        placeholder="输入域名、网址或 IP，例如 chatgpt.com"
        @input="
          result = undefined;
          checkError = '';
        "
      />
      <button
        class="uiBtn primary compact"
        :disabled="checking || !input.trim()"
      >
        {{ checking ? "查询中…" : "测试分流" }}
      </button>
    </form>
    <div v-if="result" class="lookupResult match">
      <span class="resultIcon"><CheckCircle2 /></span>
      <div class="lookupResultBody">
        <small>预测出口 · {{ result.normalized }}</small>
        <strong>{{ targetLabel(result.targetGroup) }}</strong>
        <code>{{ result.matchedRule }}</code>
        <p>
          <b>{{ result.source }}</b>
        </p>
        <p v-if="result.effectiveNote" class="resultNote">
          {{ result.effectiveNote }}
        </p>
      </div>
    </div>
    <div v-else-if="checkError" class="lookupResult error">
      <span class="resultIcon"><CircleHelp /></span>
      <div>
        <small>匹配结果</small><strong>{{ checkError }}</strong>
      </div>
    </div>
    <div v-else-if="checking" class="lookupResult pending">
      <span class="resultIcon"><CircleHelp /></span>
      <div><small>匹配结果</small><strong>正在计算规则优先级…</strong></div>
    </div>
    <p class="helper">设备侧 IP、地理库与 Tailscale 设置可能影响最终结果。</p>
    <CollapsibleRoot class="builtins">
      <CollapsibleTrigger class="disclosure">
        <span>查看内置规则和分类统计</span>
        <em>{{ data?.defaults.length ?? 0 }} 条</em>
        <ChevronDown />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p v-if="error" role="alert">规则读取失败</p>
        <p v-else-if="isPending">正在读取规则…</p>
        <template v-else>
          <div class="ruleStats">
            <em v-for="[kind, count] in kinds" :key="kind"
              >{{ kind }} <b>{{ count }}</b></em
            >
          </div>
          <label class="ruleSearch">
            <Search /><input v-model="search" placeholder="筛选内置规则" />
          </label>
          <div class="ruleLines">
            <code v-for="line in filteredDefaults" :key="line">{{ line }}</code>
            <p v-if="!filteredDefaults.length">没有符合条件的规则。</p>
          </div>
        </template>
      </CollapsibleContent>
    </CollapsibleRoot>
    <CollapsibleRoot
      v-if="compact && overviewRows.length"
      class="builtins overviewSources"
    >
      <CollapsibleTrigger class="disclosure">
        <span>查看平台与个人规则来源</span>
        <ChevronDown />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div class="overviewGroups">
          <div
            v-for="[label, lists] in overviewRows"
            :key="label"
            class="overviewGroup"
          >
            <strong
              >{{ label }}
              <small
                >{{ lists.admin.length + lists.user.length }} 条</small
              ></strong
            >
            <div>
              <code
                v-for="value in lists.admin"
                :key="'admin-' + value"
                class="adminRule"
                >{{ value }}</code
              >
              <code v-for="value in lists.user" :key="'user-' + value">{{
                value
              }}</code>
              <p v-if="!lists.admin.length && !lists.user.length">暂无配置</p>
            </div>
          </div>
        </div>
      </CollapsibleContent>
    </CollapsibleRoot>
  </section>

  <section v-if="!compact" class="health">
    <div class="sectionIntro">
      <div>
        <h2>节点健康</h2>
        <p>
          {{ nodes.length }} 个节点 · {{ issueGroups.length }} 个订阅源存在异常
        </p>
      </div>
      <RouterLink to="/nodes">查看与测活 <span>→</span></RouterLink>
    </div>
    <div class="healthSummary">
      <div class="healthy">
        <span><CheckCircle2 /></span>
        <div>
          <strong>{{ healthy }}</strong><small>连接正常</small>
        </div>
      </div>
      <div class="unhealthy">
        <span><AlertTriangle /></span>
        <div>
          <strong>{{ failed }}</strong><small>连接异常</small>
        </div>
      </div>
      <div class="unknown">
        <span><CircleHelp /></span>
        <div>
          <strong>{{ untested }}</strong><small>未测速</small>
        </div>
      </div>
    </div>
    <div v-if="issueGroups.length" class="sourceIssues">
      <CollapsibleRoot
        v-for="group in issueGroups"
        :key="group.source"
        class="sourceIssue"
      >
        <CollapsibleTrigger class="issueTrigger">
          <span class="sourceName">{{ group.source }}</span>
          <span class="issueTags">
            <em v-for="[label, count] in group.breakdown" :key="label"
              >{{ label }} <b>{{ count }}</b></em
            >
          </span>
          <span class="issueCount"
            >{{ group.failed }} / {{ group.total }} 异常</span
          >
          <ChevronDown />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div class="issueNodes">
            <div
              v-for="node in group.issues"
              :key="node.feed + '-' + node.index"
            >
              <strong>{{ node.name }}</strong>
              <em>{{ node.latency }}</em>
            </div>
          </div>
        </CollapsibleContent>
      </CollapsibleRoot>
    </div>
    <div v-else-if="nodes.length" class="allHealthy">
      <CheckCircle2 /> 当前没有检测到连接异常
    </div>
  </section>
</template>

<style scoped>
.sectionIntro {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
}
.sectionIntro h2 {
  margin: 0;
}
.sectionIntro p {
  margin-top: 5px;
}
.sectionIntro > svg {
  margin-top: 3px;
  color: var(--muted);
}
.sectionIntro > a {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  color: var(--accent);
  white-space: nowrap;
}
.lookup {
  border-radius: 20px;
}
.lookupField {
  display: flex;
  align-items: center;
  gap: 11px;
  height: 52px;
  padding: 0 16px;
  max-width: none;
  margin: 20px 0 0;
  border: 1px solid var(--edge);
  border-radius: 14px;
  background: var(--bg);
  transition:
    border-color 0.16s,
    box-shadow 0.16s;
}
.lookupField:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--tint);
}
.lookupField > svg {
  color: var(--muted);
}
.lookupField input {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: 15px;
  outline: 0;
}
.lookupField .uiBtn {
  min-height: 34px;
  padding: 7px 11px;
  font-size: 12px;
}
.lookupResult {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 14px;
  padding: 15px 17px;
  border: 1px solid var(--accent);
  border-radius: 14px;
  background: linear-gradient(135deg, var(--tint), transparent);
}
.lookupResult > div {
  display: grid;
  gap: 3px;
  min-width: 0;
}
.lookupResult strong {
  font-size: 17px;
  overflow-wrap: anywhere;
}
.lookupResult code {
  font-size: 12px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.lookupResultBody p {
  margin: 2px 0 0;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.55;
}
.lookupResultBody p b {
  color: var(--ink);
  font-weight: 600;
}
.lookupResultBody .resultNote {
  color: var(--warn);
}
.lookupResult.pending,
.lookupResult.empty,
.lookupResult.error {
  background: var(--bg);
  border-color: var(--edge);
}
.resultIcon {
  display: grid;
  place-items: center;
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: var(--radius-sm);
  background: var(--paper);
  color: var(--accent);
}
.pending .resultIcon,
.empty .resultIcon,
.error .resultIcon {
  color: var(--muted);
}
.helper {
  margin-top: 13px;
  font-size: 12px;
}
.builtins {
  margin-top: 18px;
  padding-top: 4px;
  border-top: 1px solid var(--edge);
}
.disclosure {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 10px;
  padding: 13px 2px;
  color: var(--muted);
  font-size: 13px;
}
.disclosure em {
  background: var(--bg);
  color: var(--ink);
}
.disclosure svg {
  width: 16px;
  height: 16px;
  margin-left: auto;
  transition: transform 0.18s;
}
.disclosure[data-state="open"] svg {
  transform: rotate(180deg);
}
.ruleStats {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 8px 0 14px;
}
.ruleStats em {
  gap: 6px;
  border: 1px solid var(--edge);
  background: var(--bg);
}
.ruleStats b {
  color: var(--accent);
}
.ruleSearch {
  display: flex;
  align-items: center;
  gap: 9px;
  max-width: 320px;
  height: 38px;
  padding: 0 12px;
  border: 1px solid var(--edge);
  border-radius: 10px;
  background: var(--bg);
}
.ruleSearch svg {
  width: 15px;
  height: 15px;
  color: var(--muted);
}
.ruleSearch input {
  padding: 0;
  border: 0;
  background: transparent;
  outline: 0;
}
.ruleLines {
  display: grid;
  gap: 5px;
  max-height: 290px;
  overflow: auto;
  margin-top: 12px;
  padding: 12px;
  border: 1px solid var(--edge);
  border-radius: 11px;
  background: var(--bg);
}
.ruleLines code {
  padding: 3px 5px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.overviewGroups {
  display: grid;
  gap: 11px;
  margin-top: 10px;
}
.overviewGroup {
  display: grid;
  gap: 6px;
}
.overviewGroup > strong {
  color: var(--ink);
  font-size: 12px;
}
.overviewGroup > strong small {
  margin-left: 5px;
  font-weight: 450;
}
.overviewGroup > div {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.overviewGroup code {
  padding: 4px 7px;
  border: 1px solid var(--edge);
  border-radius: 6px;
  background: var(--bg);
  color: var(--accent);
  font-size: 10px;
}
.overviewGroup code.adminRule {
  border-color: var(--edge);
  color: var(--ink);
}
.overviewGroup p {
  margin: 0;
  font-size: 11px;
}
.health {
  border-radius: var(--radius-lg);
}
.healthSummary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  margin-top: 20px;
  overflow: hidden;
  border: 1px solid var(--edge);
  border-radius: var(--radius-md);
}
.healthSummary > div + div {
  border-left: 1px solid var(--edge-soft);
}
.healthSummary > div {
  display: flex;
  align-items: center;
  gap: 13px;
  padding: 15px 17px;
  background: transparent;
}
.healthSummary > div > span {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 12px;
}
.healthSummary strong {
  display: block;
  font: 600 24px/1.1 var(--font-mono);
  letter-spacing: -0.04em;
  font-variant-numeric: tabular-nums;
}
.healthSummary small {
  display: block;
  margin-top: 5px;
}
.healthy > span {
  background: var(--ok-bg);
  color: var(--ok);
}
.unhealthy > span {
  background: var(--bad-bg);
  color: var(--bad);
}
.unknown > span {
  background: var(--tint);
  color: var(--accent);
}
.sourceIssues {
  display: grid;
  gap: 9px;
  margin-top: 18px;
}
.sourceIssue {
  border: 1px solid var(--edge);
  border-radius: var(--radius-md);
  background: var(--paper);
  overflow: hidden;
}
.issueTrigger {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 54px;
  padding: 10px 15px;
  border-radius: 0;
  text-align: left;
}
.sourceName {
  min-width: 120px;
  font-weight: 650;
}
.issueTags {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: 6px;
}
.issueTags em {
  background: var(--paper);
  color: var(--muted);
}
.issueTags b {
  font-weight: 650;
  color: var(--bad);
}
.issueCount {
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
}
.issueTrigger > svg {
  width: 16px;
  height: 16px;
  color: var(--muted);
  transition: transform 0.18s;
}
.issueTrigger[data-state="open"] > svg {
  transform: rotate(180deg);
}
.issueNodes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1px;
  background: var(--edge);
  border-top: 1px solid var(--edge);
}
.issueNodes > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 15px;
  background: var(--paper);
}
.issueNodes strong {
  font-size: 13px;
  font-weight: 550;
  overflow-wrap: anywhere;
}
.issueNodes em {
  flex: none;
  color: var(--bad);
  background: var(--bad-bg);
}
.allHealthy {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-top: 18px;
  padding: 14px 16px;
  border-radius: var(--radius-md);
  background: var(--ok-bg);
  color: var(--ok);
}
@media (max-width: 720px) {
  .healthSummary {
    grid-template-columns: 1fr;
  }
  .healthSummary > div + div {
    border-left: 0;
    border-top: 1px solid var(--edge-soft);
  }
  .issueTrigger {
    flex-wrap: wrap;
  }
  .issueTags {
    order: 4;
    flex-basis: 100%;
  }
  .issueCount {
    margin-left: auto;
  }
  .issueNodes {
    grid-template-columns: 1fr;
  }
}
</style>
