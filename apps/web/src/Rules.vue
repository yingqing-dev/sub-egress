<script setup lang="ts">
import { computed, ref } from "vue";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "reka-ui";
import {
  AlertCircle,
  BookOpenText,
  CheckCircle2,
  ChevronDown,
  GitBranch,
  RadioTower,
  RotateCcw,
  Save,
} from "@lucide/vue";
import { defaultGroups, type Rule, type Workspace } from "@egress/contracts";
import Diagnosis from "./Diagnosis.vue";
import DirectedRules from "./DirectedRules.vue";
import Groups from "./Groups.vue";
import { cloneValue, useSave } from "./state";

const props = defineProps<{ model: Workspace }>();
const config = ref(cloneValue(props.model.settings));
const rules = ref<Rule[]>(cloneValue(config.value.rules));
const nativeOpen = ref(!!config.value.native.trim());
const feedback = ref<{ kind: "success" | "error" | "info"; text: string }>();
const save = useSave();
const nativeCount = computed(
  () =>
    config.value.native
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#")).length,
);
function resetGroups() {
  config.value.groups = cloneValue(defaultGroups);
  feedback.value = {
    kind: "info",
    text: "已恢复内置策略组模板，保存配置后生效。",
  };
}
async function submit() {
  feedback.value = undefined;
  if (!config.value.title.trim()) {
    feedback.value = { kind: "error", text: "请填写订阅标题。" };
    return;
  }
  try {
    await save.mutateAsync({
      path: "settings",
      method: "PUT",
      data: {
        ...config.value,
        title: config.value.title.trim(),
        port: Number(config.value.port),
        terminal: config.value.terminal
          ? Number(config.value.terminal)
          : undefined,
        groups: config.value.groups,
        rules: rules.value,
        native: config.value.native.trim(),
      },
    });
    feedback.value = {
      kind: "success",
      text: "个人订阅配置已保存，设备重新获取订阅后生效。",
    };
  } catch (failure) {
    feedback.value = {
      kind: "error",
      text:
        failure instanceof Error ? failure.message : "保存失败，请稍后重试。",
    };
  }
}
</script>

<template>
  <div class="pageStack">
    <div class="summaryGrid">
      <div class="summaryCard">
        <span class="summaryIcon"><GitBranch /></span>
        <div>
          <small>业务策略组</small><strong>{{ config.groups.length }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon green"><RadioTower /></span>
        <div>
          <small>域名后缀规则</small><strong>{{ rules.length }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon purple"><BookOpenText /></span>
        <div>
          <small>原生规则</small><strong>{{ nativeCount }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon orange"><RadioTower /></span>
        <div>
          <small>个人混合端口</small><strong>{{ config.port }}</strong>
        </div>
      </div>
    </div>

    <Diagnosis :model="model" compact />

    <form id="rulesForm" class="formStack rulesForm" @submit.prevent="submit">
      <section>
        <div class="panelHead">
          <div>
            <h2>个人订阅配置</h2>
            <p>仅影响当前账号生成的配置，不会修改平台默认值或其他成员。</p>
          </div>
          <span class="badge blue">本地配置</span>
        </div>
        <div class="formGrid three configFields">
          <label class="field">
            <span
              >订阅标题 <small>{{ config.title.length }} / 128</small></span
            >
            <input v-model="config.title" required maxlength="128" />
            <small class="hint">显示在客户端配置列表中的名称。</small>
          </label>
          <label class="field">
            <span>混合端口</span>
            <input
              v-model.number="config.port"
              type="number"
              min="1"
              max="65535"
              required
            />
            <small class="hint">客户端本地 HTTP / SOCKS 混合入口。</small>
          </label>
          <label class="field">
            <span>副出站端口 <small>可选</small></span>
            <input
              v-model.number="config.terminal"
              type="number"
              min="1"
              max="65535"
              placeholder="7898"
            />
            <small class="hint">Clash 系客户端的独立备用监听端口。</small>
          </label>
        </div>
      </section>

      <section>
        <Groups v-model="config.groups" />
        <div class="sectionTools">
          <button type="button" class="uiBtn ghost" @click="resetGroups">
            <RotateCcw />恢复内置策略组模板
          </button>
          <small>修改策略组后，需要点击底部“保存个人配置”才会生效。</small>
        </div>
      </section>

      <section>
        <DirectedRules v-model="rules" />
      </section>

      <section class="nativePanel">
        <CollapsibleRoot v-model:open="nativeOpen">
          <div class="panelHead">
            <div>
              <div class="panelTitleRow">
                <h2>原生规则</h2>
                <span class="badge">高级</span>
                <span class="countPill">{{ nativeCount }}</span>
              </div>
              <p>
                直接填写 Clash / Mihomo 规则行；支持 __TAILSCALE_PROXY__
                等占位出口。
              </p>
            </div>
            <CollapsibleTrigger type="button" class="uiBtn">
              {{ nativeOpen ? "收起" : "编辑"
              }}<ChevronDown :class="{ open: nativeOpen }" />
            </CollapsibleTrigger>
          </div>
          <CollapsibleContent>
            <label class="field nativeField">
              <span>规则内容</span>
              <textarea
                v-model="config.native"
                rows="7"
                spellcheck="false"
                placeholder="DOMAIN-SUFFIX,example.com,DIRECT&#10;IP-CIDR,10.0.0.0/8,DIRECT,no-resolve"
              ></textarea>
              <small class="hint"
                >每行一条规则，以 #
                开头的行会被忽略。不确定语法时优先使用上方策略组和域名规则。</small
              >
            </label>
          </CollapsibleContent>
        </CollapsibleRoot>
      </section>

      <section class="saveBar">
        <p
          v-if="feedback"
          class="notice"
          :class="
            feedback.kind === 'info'
              ? 'info'
              : feedback.kind === 'error'
                ? 'error'
                : ''
          "
          role="status"
        >
          <AlertCircle v-if="feedback.kind === 'error'" /><CheckCircle2
            v-else
          />{{ feedback.text }}
        </p>
        <div class="saveActions">
          <small>保存后更新当前账号的订阅配置。</small>
          <button class="uiBtn primary" :disabled="save.isPending.value">
            <Save />{{ save.isPending.value ? "正在保存…" : "保存个人配置" }}
          </button>
        </div>
      </section>
    </form>
  </div>
</template>

<style scoped>
.rulesForm {
  max-width: none;
}
.rulesForm section {
  min-width: 0;
}
.configFields {
  margin-top: 20px;
}
.sectionTools {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 15px;
  padding-top: 13px;
  border-top: 1px solid var(--edge);
}
.sectionTools small {
  color: var(--muted);
  font-size: 11px;
}
.nativePanel {
  padding-bottom: 18px;
}
.nativePanel :deep([data-state="open"]) .uiBtn svg {
  transform: rotate(180deg);
}
.nativePanel .uiBtn svg {
  transition: transform 0.18s;
}
.nativeField {
  margin-top: 17px;
}
.nativeField textarea {
  min-height: 155px;
  font-family: "SFMono-Regular", Consolas, monospace;
  font-size: 12px;
  line-height: 1.65;
}
.saveBar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  padding: 16px 18px;
}
.saveBar .notice {
  flex: 1;
  min-width: 240px;
}
.saveActions {
  display: flex;
  align-items: center;
  gap: 13px;
  margin-left: auto;
}
.saveActions small {
  font-size: 11px;
}
@media (max-width: 640px) {
  .saveActions {
    width: 100%;
    justify-content: space-between;
  }
}
</style>
