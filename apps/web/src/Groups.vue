<script setup lang="ts">
import { computed, ref } from "vue";
import { SwitchRoot, SwitchThumb } from "reka-ui";
import {
  ChevronRight,
  CircleCheck,
  GitBranch,
  Plus,
  Trash2,
} from "@lucide/vue";
import { group, type Group } from "@egress/contracts";
import Modal from "@egress/ui/Modal.vue";
import FieldSelect from "@egress/ui/FieldSelect.vue";

type ListKey = "domains" | "exact_domains" | "keywords" | "ip_cidrs";
const items = defineModel<Group[]>({ required: true });
const modal = ref(false),
  editing = ref(-1),
  error = ref("");
const draft = ref<Group>(group.parse({ name: "新策略组" }));
const conditionFields: Array<{
  key: ListKey;
  label: string;
  hint: string;
  placeholder: string;
}> = [
  {
    key: "domains",
    label: "域名后缀",
    hint: "匹配域名本身及全部子域名",
    placeholder: "example.com\ngithub.com",
  },
  {
    key: "exact_domains",
    label: "完整域名",
    hint: "只匹配写出的完整域名",
    placeholder: "api.example.com",
  },
  {
    key: "keywords",
    label: "域名关键词",
    hint: "域名包含关键词时命中",
    placeholder: "openai",
  },
  {
    key: "ip_cidrs",
    label: "IP 网段",
    hint: "支持 IPv4 与 IPv6 CIDR",
    placeholder: "160.79.104.0/21",
  },
];
const targets: Record<string, string> = {
  premium: "高级节点",
  main: "主出站",
  direct: "直连",
  __TAILSCALE_PROXY__: "Tailscale",
  "[手动] 专用节点": "手动 · 专用节点",
};
const targetOptions = computed(() =>
  [
    ...new Set([
      ...Object.keys(targets),
      ...items.value.map((item) => item.default_target),
      draft.value.default_target,
    ]),
  ].filter(Boolean),
);
function targetLabel(target: string) {
  return targets[target] ?? target;
}
function displayTarget(groupItem: Group) {
  return targetLabel(groupItem.default_target || "premium");
}
function conditionCount(groupItem: Group) {
  return conditionFields.reduce(
    (total, field) => total + groupItem[field.key].length,
    0,
  );
}
function openEditor(index?: number) {
  editing.value = index ?? -1;
  draft.value = group.parse(
    index == null
      ? { name: "新策略组", default_target: "premium" }
      : items.value[index],
  );
  error.value = "";
  modal.value = true;
}
function updateLines(key: ListKey, event: Event) {
  draft.value[key] = (event.target as HTMLTextAreaElement).value
    .split("\n")
    .map((value) => value.trim())
    .filter(Boolean);
}
function toggleEnabled(index: number, enabled: boolean) {
  items.value = items.value.map((item, position) =>
    position === index ? { ...item, enabled } : item,
  );
}
function apply() {
  const parsed = group.safeParse(draft.value);
  if (!parsed.success) {
    error.value =
      "请填写有效的策略组名称与 https:// 图标链接（可留空），且条件中不要包含逗号。";
    return;
  }
  const reserved = new Set([
    "DIRECT",
    "REJECT",
    "Proxy",
    "Premium",
    "精选高级",
  ]);
  if (reserved.has(parsed.data.name)) {
    error.value = "该名称已被系统策略组使用，请换一个名称。";
    return;
  }
  if (
    items.value.some(
      (item, index) =>
        index !== editing.value && item.name === parsed.data.name,
    )
  ) {
    error.value = "已有同名策略组，请换一个名称。";
    return;
  }
  items.value =
    editing.value < 0
      ? [...items.value, parsed.data]
      : items.value.map((item, index) =>
          index === editing.value ? parsed.data : item,
        );
  modal.value = false;
}
function remove() {
  if (editing.value < 0) return;
  items.value = items.value.filter((_, index) => index !== editing.value);
  modal.value = false;
}
</script>

<template>
  <div class="panelHead">
    <div>
      <div class="panelTitleRow">
        <h2>业务策略组</h2>
        <span class="countPill">{{ items.length }}</span>
      </div>
      <p>按域名或网段命中卡片，再按默认出口进入对应策略。</p>
    </div>
    <button type="button" class="uiBtn soft" @click="openEditor()">
      <Plus />新增策略组
    </button>
  </div>
  <div v-if="items.length" class="policyGrid">
    <article
      v-for="(item, index) in items"
      :key="item.name"
      class="policyCard"
      :class="{ disabled: !item.enabled }"
    >
      <button type="button" class="policyOpen" @click="openEditor(index)">
        <span class="policyIcon"
          ><img
            v-if="item.icon"
            :src="item.icon"
            alt=""
            class="policyIconImg"
          /><GitBranch v-else
        /></span>
        <div class="policyInfo">
          <strong>{{ item.name }}</strong>
          <small>{{ conditionCount(item) }} 条匹配条件</small>
          <span class="badge blue"
            ><CircleCheck />{{ displayTarget(item) }}</span
          >
        </div>
        <ChevronRight />
      </button>
      <SwitchRoot
        class="policySwitch"
        :aria-label="'启用策略组 ' + item.name"
        :model-value="item.enabled"
        @update:model-value="toggleEnabled(index, $event)"
        ><SwitchThumb
      /></SwitchRoot>
    </article>
  </div>
  <div v-else class="emptyState policyEmpty">
    <GitBranch /><strong>还没有业务策略组</strong>
    <p>新增策略组后，可在订阅生成时作为域名规则出口。</p>
  </div>

  <Modal
    v-model="modal"
    :title="editing < 0 ? '新增策略组' : '编辑策略组'"
    description="每行填写一个条件。应用后会修改当前编辑中的配置，保存订阅配置后正式生效。"
    size="lg"
  >
    <form id="groupForm" class="formStack" @submit.prevent="apply">
      <div class="formGrid">
        <label class="field">
          <span>策略组名称</span>
          <input
            v-model="draft.name"
            required
            maxlength="64"
            placeholder="例如：公司内网"
            @input="error = ''"
          />
        </label>
        <div class="field">
          <span>默认出口</span>
          <FieldSelect
            v-model="draft.default_target"
            label="默认出口"
            :options="targetOptions"
            :labels="targets"
          />
          <small class="hint"
            >没有手动切换时，命中该组的流量优先进入此出口。</small
          >
        </div>
      </div>
      <label class="field">
        <span>策略组图标链接（可选）</span>
        <input
          v-model="draft.icon"
          type="url"
          maxlength="2048"
          placeholder="https://registry.npmmirror.com/.../github.png"
          @input="error = ''"
        />
        <small class="hint"
          >用于 FlClash / Stash 等客户端的策略组左侧图标，推荐透明背景 PNG，留空则不输出。</small
        >
      </label>
      <div class="enabledRow">
        <div>
          <strong>启用策略组</strong>
          <small>停用后不生成该组，也不会写入对应的域名匹配规则。</small>
        </div>
        <SwitchRoot aria-label="启用策略组" v-model="draft.enabled"
          ><SwitchThumb
        /></SwitchRoot>
      </div>
      <div class="conditionGrid">
        <label v-for="field in conditionFields" :key="field.key" class="field">
          <span
            >{{ field.label }}
            <small>{{ draft[field.key].length }} 条</small></span
          >
          <textarea
            rows="4"
            :value="draft[field.key].join('\n')"
            :placeholder="field.placeholder"
            :aria-label="field.label"
            @input="updateLines(field.key, $event)"
          ></textarea>
          <small class="hint">{{ field.hint }}</small>
        </label>
      </div>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <button
        v-if="editing >= 0"
        type="button"
        class="uiBtn danger push"
        @click="remove"
      >
        <Trash2 />移除策略组
      </button>
      <button type="button" class="uiBtn" @click="modal = false">取消</button>
      <button class="uiBtn primary" form="groupForm">应用更改</button>
    </template>
  </Modal>
</template>

<style scoped>
.policyGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(235px, 1fr));
  gap: 10px;
  margin-top: 17px;
}
.policyCard {
  display: flex;
  align-items: center;
  min-width: 0;
  border: 1px solid var(--edge);
  border-radius: 13px;
  background: var(--bg);
  transition:
    border-color 0.15s,
    background 0.15s;
}
.policyCard:hover {
  border-color: var(--accent);
  background: var(--paper);
}
.policyCard.disabled {
  opacity: 0.62;
}
.policyOpen {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 12px 5px 12px 11px;
  border-radius: 12px 0 0 12px;
  text-align: left;
}
.policyOpen:hover {
  background: transparent;
}
.policyOpen > svg {
  flex: none;
  width: 15px;
  height: 15px;
  color: var(--muted);
}
.policyIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--tint);
  color: var(--accent);
}
.policyIcon svg {
  width: 16px;
  height: 16px;
}
.policyIconImg {
  width: 20px;
  height: 20px;
  object-fit: contain;
}
.policyInfo {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 2px;
}
.policyInfo strong {
  overflow: hidden;
  color: var(--ink);
  font-size: 12px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.policyInfo small {
  font-size: 10px;
}
.policyInfo .badge {
  margin-top: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.policySwitch {
  flex: none;
  margin: 0 11px 0 3px;
}
.policyEmpty {
  margin-top: 17px;
}
.enabledRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 11px 12px;
  border: 1px solid var(--edge);
  border-radius: 11px;
  background: var(--bg);
}
.enabledRow strong {
  display: block;
  font-size: 12px;
}
.enabledRow small {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  line-height: 1.5;
}
.conditionGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.conditionGrid textarea {
  min-height: 88px;
}
@media (max-width: 640px) {
  .conditionGrid {
    grid-template-columns: 1fr;
  }
  .policyGrid {
    grid-template-columns: 1fr;
  }
}
</style>
