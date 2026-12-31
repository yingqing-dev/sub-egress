<script setup lang="ts">
import { computed, ref } from "vue";
import { useQueryClient } from "@tanstack/vue-query";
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
import { cloneValue, request, useSave } from "./state";

const props = defineProps<{ model: Workspace }>();
const queryClient = useQueryClient();
const config = ref(cloneValue(props.model.settings));
const rules = ref<Rule[]>(cloneValue(config.value.rules));
const nativeOpen = ref(!!config.value.native.trim());
const feedback = ref<{ kind: "success" | "error" | "info"; text: string }>();
const save = useSave();
const sourceGroupsBusy = ref(false);
const sourceGroupsEffective = computed(
  () =>
    props.model.settings.sourceGroups ??
    props.model.platform.sourceGroups ??
    true,
);
const relayManualBusy = ref(false);
const relayManualEffective = computed(
  () =>
    props.model.settings.relayManual ??
    props.model.platform.relayManual ??
    true,
);
async function setSourceGroups(mode: "enable" | "disable" | "inherit") {
  sourceGroupsBusy.value = true;
  try {
    const next = { ...props.model.settings };
    if (mode === "inherit") delete next.sourceGroups;
    else next.sourceGroups = mode === "enable";
    await request("settings", "PUT", next);
    config.value.sourceGroups = next.sourceGroups;
    await queryClient.invalidateQueries({ queryKey: ["workspace"] });
    feedback.value = {
      kind: "success",
      text:
        mode === "inherit"
          ? "供应商分组已改为跟随平台。"
          : mode === "enable"
            ? "当前账号已开启供应商分组。"
            : "当前账号已关闭供应商分组。",
    };
  } catch (error) {
    feedback.value = {
      kind: "error",
      text: error instanceof Error ? error.message : "供应商分组设置失败",
    };
  } finally {
    sourceGroupsBusy.value = false;
  }
}
async function setRelayManual(mode: "manual" | "auto" | "inherit") {
  relayManualBusy.value = true;
  try {
    const next = { ...props.model.settings };
    if (mode === "inherit") delete next.relayManual;
    else next.relayManual = mode === "manual";
    await request("settings", "PUT", next);
    config.value.relayManual = next.relayManual;
    await queryClient.invalidateQueries({ queryKey: ["workspace"] });
    feedback.value = {
      kind: "success",
      text:
        mode === "inherit"
          ? "目标跳板组选择方式已改为跟随平台。"
          : mode === "manual"
            ? "当前账号已改为手工选择目标跳板组。"
            : "当前账号已改为自动测速目标跳板组。",
    };
  } catch (error) {
    feedback.value = {
      kind: "error",
      text: error instanceof Error ? error.message : "跳板组选择方式设置失败",
    };
  } finally {
    relayManualBusy.value = false;
  }
}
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
        <div class="panelHead">
          <div>
            <h2>当前账号生成设置</h2>
            <p>只影响当前账号生成的订阅。未单独设置时跟随平台默认值。</p>
          </div>
          <span class="badge blue">账号级</span>
        </div>
        <div class="accountSetting">
          <div>
            <strong>供应商分组</strong>
            <small
              >{{
                model.settings.sourceGroups === undefined
                  ? "跟随平台"
                  : "已单独设置"
              }}，当前{{
                sourceGroupsEffective ? "开启" : "关闭"
              }}。关闭后不再生成供应商自动组和手工组。</small
            >
          </div>
          <div class="modeGrid">
            <button
              type="button"
              class="uiBtn"
              :disabled="sourceGroupsBusy"
              @click="setSourceGroups('enable')"
            >
              开启
            </button>
            <button
              type="button"
              class="uiBtn"
              :disabled="sourceGroupsBusy"
              @click="setSourceGroups('disable')"
            >
              关闭
            </button>
            <button
              type="button"
              class="uiBtn"
              :disabled="sourceGroupsBusy"
              @click="setSourceGroups('inherit')"
            >
              跟随平台
            </button>
          </div>
        </div>
        <div class="accountSetting">
          <div>
            <strong>目标跳板组</strong>
            <small
              >{{
                model.settings.relayManual === undefined
                  ? "跟随平台"
                  : "已单独设置"
              }}，当前{{
                relayManualEffective ? "手工选择" : "自动测速"
              }}。手工选择后可在 [中转·CODE] 里指定落地出口。中间跳板池仍自动测速。</small
            >
          </div>
          <div class="modeGrid">
            <button
              type="button"
              class="uiBtn"
              :disabled="relayManualBusy"
              @click="setRelayManual('manual')"
            >
              手工选择
            </button>
            <button
              type="button"
              class="uiBtn"
              :disabled="relayManualBusy"
              @click="setRelayManual('auto')"
            >
              自动测速
            </button>
            <button
              type="button"
              class="uiBtn"
              :disabled="relayManualBusy"
              @click="setRelayManual('inherit')"
            >
              跟随平台
            </button>
          </div>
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
.accountSetting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--edge-soft);
}
.accountSetting strong {
  display: block;
  font-size: 13px;
  font-weight: 640;
}
.accountSetting small {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
}
.modeGrid {
  display: flex;
  flex: none;
  gap: 8px;
}
@media (max-width: 700px) {
  .accountSetting {
    flex-direction: column;
    align-items: stretch;
  }
  .modeGrid {
    width: 100%;
  }
  .modeGrid .uiBtn {
    flex: 1;
  }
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
