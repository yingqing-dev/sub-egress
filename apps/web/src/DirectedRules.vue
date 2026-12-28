<script setup lang="ts">
import { reactive, ref } from "vue";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "reka-ui";
import {
  AlertCircle,
  Ban,
  Send,
  ShieldCheck,
  Star,
  ChevronDown,
} from "@lucide/vue";
import {
  defaultGroups,
  rule as ruleSchema,
  type Rule,
} from "@egress/contracts";

const rules = defineModel<Rule[]>({ required: true });
const groups = [
  {
    target: "DIRECT",
    title: "强制直连域名",
    description: "这些域名会绕过代理直接连接，并加入 Fake-IP 绕过清单。",
    icon: ShieldCheck,
    tone: "direct",
  },
  {
    target: "Proxy",
    title: "普通代理域名",
    description: "强制走主出站，可覆盖内置规则或平台的高级域名配置。",
    icon: Send,
    tone: "main",
  },
  {
    target: "Premium",
    title: "精选高级域名",
    description: "强制走精选高级节点，适合新出现的 AI 或高风控服务。",
    icon: Star,
    tone: "premium",
  },
  {
    target: "REJECT",
    title: "拒绝访问域名",
    description: "直接拒绝匹配的域名请求，不建立代理或直连连接。",
    icon: Ban,
    tone: "reject",
  },
] as const;
type Target = (typeof groups)[number]["target"];
const drafts = reactive<Record<Target, string>>({
  DIRECT: lines("DIRECT"),
  Proxy: lines("Proxy"),
  Premium: lines("Premium"),
  REJECT: lines("REJECT"),
});
const error = ref("");
const builtInPremium = [
  ...new Set(defaultGroups.flatMap((group) => group.domains)),
];
function lines(target: Target) {
  return rules.value
    .filter((rule) => rule.target === target)
    .map((rule) => rule.domain)
    .join("\n");
}
function count(target: Target) {
  return rules.value.filter((rule) => rule.target === target).length;
}
function commit(target: Target) {
  error.value = "";
  const tokens = drafts[target]
    .split(/[\n,;，；]+/)
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  const parsed: Rule[] = [];
  for (const token of tokens) {
    const value = ruleSchema.safeParse({ domain: token, target });
    if (!value.success) {
      error.value = `“${token}” 不是有效的域名后缀。请填写 example.com 这种格式。`;
      return;
    }
    if (!parsed.some((rule) => rule.domain === value.data.domain))
      parsed.push(value.data);
  }
  rules.value = [
    ...rules.value.filter((rule) => rule.target !== target),
    ...parsed,
  ];
}
</script>

<template>
  <div class="panelHead">
    <div>
      <div class="panelTitleRow">
        <h2>域名分流清单</h2>
        <span class="countPill">{{ rules.length }}</span>
      </div>
      <p>
        按出口分别维护域名后缀。每行一个，也支持用逗号或分号分隔；失去焦点后生效。
      </p>
    </div>
  </div>
  <div class="directedGrid">
    <label
      v-for="group in groups"
      :key="group.target"
      class="directedCard"
      :class="group.tone"
    >
      <span class="directedHead">
        <span class="directedIcon"><component :is="group.icon" /></span>
        <span
          ><strong>{{ group.title }}</strong
          ><small>{{ group.description }}</small></span
        >
        <em>{{ count(group.target) }}</em>
      </span>
      <textarea
        v-model="drafts[group.target]"
        rows="6"
        spellcheck="false"
        :aria-label="group.title"
        :placeholder="
          group.target === 'Premium' ? 'sora.com\nmanus.im' : 'example.com'
        "
        @change="commit(group.target)"
      ></textarea>
      <small class="directedTarget">DOMAIN-SUFFIX → {{ group.target }}</small>
    </label>
  </div>
  <p v-if="error" class="notice error directedError" role="alert">
    <AlertCircle />{{ error }}
  </p>
  <CollapsibleRoot class="builtInDefaults">
    <CollapsibleTrigger type="button" class="defaultsTrigger">
      <span>系统内置高级域名 · {{ builtInPremium.length }} 个</span>
      <ChevronDown />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <p>
        内置 AI
        域名由业务策略组统一管理。上方“精选高级域名”用于追加个人或平台覆盖，不会修改内置清单。
      </p>
      <div class="defaultDomainList">
        <code v-for="domain in builtInPremium" :key="domain">{{ domain }}</code>
      </div>
    </CollapsibleContent>
  </CollapsibleRoot>
</template>

<style scoped>
.directedGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 18px;
}
.directedCard {
  display: grid;
  gap: 10px;
  min-width: 0;
  padding: 13px;
  border: 1px solid var(--edge);
  border-radius: 13px;
  background: var(--bg);
  cursor: text;
}
.directedHead {
  display: flex;
  align-items: flex-start;
  gap: 9px;
}
.directedIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 31px;
  height: 31px;
  border-radius: 9px;
  background: var(--paper);
  color: var(--muted);
}
.directedIcon svg {
  width: 16px;
  height: 16px;
}
.directedHead > span:nth-child(2) {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 2px;
}
.directedHead strong {
  color: var(--ink);
  font-size: 12px;
  font-weight: 650;
}
.directedHead small {
  font-size: 10px;
  line-height: 1.5;
}
.directedHead em {
  flex: none;
  min-width: 24px;
  background: var(--paper);
  color: var(--muted);
  font-style: normal;
}
.directedCard textarea {
  width: 100%;
  min-height: 110px;
  margin: 0;
  padding: 10px;
  border: 1px solid var(--edge);
  border-radius: 9px;
  outline: 0;
  background: var(--paper);
  color: var(--ink);
  font:
    450 12px/1.6 "SFMono-Regular",
    Consolas,
    monospace;
  resize: vertical;
}
.directedCard textarea:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--tint);
}
.directedTarget {
  color: var(--muted);
  font:
    500 10px "SFMono-Regular",
    Consolas,
    monospace;
}
.directedCard.direct .directedIcon {
  color: var(--ok);
  background: var(--ok-bg);
}
.directedCard.main .directedIcon {
  color: var(--accent);
  background: var(--tint);
}
.directedCard.premium {
  border-color: color-mix(in srgb, var(--warn) 35%, var(--edge));
  background: color-mix(in srgb, var(--warn-bg) 45%, var(--bg));
}
.directedCard.premium .directedIcon {
  color: var(--warn);
  background: var(--warn-bg);
}
.directedCard.reject .directedIcon {
  color: var(--bad);
  background: var(--bad-bg);
}
.directedError {
  margin-top: 10px;
}
.builtInDefaults {
  margin-top: 13px;
  padding: 10px 12px;
  border: 1px solid var(--edge);
  border-radius: 11px;
  background: var(--bg);
}
.defaultsTrigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 1px 0;
  color: var(--muted);
  font-size: 11px;
  font-weight: 560;
}
.defaultsTrigger svg {
  width: 14px;
  height: 14px;
  transition: transform 0.18s;
}
.defaultsTrigger[data-state="open"] svg {
  transform: rotate(180deg);
}
.builtInDefaults p {
  margin: 9px 0;
  font-size: 11px;
  line-height: 1.55;
}
.defaultDomainList {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.defaultDomainList code {
  padding: 3px 7px;
  border: 1px solid var(--edge);
  border-radius: 6px;
  background: var(--paper);
  color: var(--muted);
  font-size: 10px;
}
:global(.dark) .directedCard.premium {
  background: var(--warn-bg);
}
:global(.dark) .directedCard.premium .directedIcon {
  color: var(--warn);
  background: var(--warn-bg);
}
:global(.dark) .directedCard.direct .directedIcon {
  color: var(--ok);
  background: var(--ok-bg);
}
:global(.dark) .directedCard.reject .directedIcon {
  color: var(--bad);
  background: var(--bad-bg);
}
@media (max-width: 720px) {
  .directedGrid {
    grid-template-columns: 1fr;
  }
}
</style>
