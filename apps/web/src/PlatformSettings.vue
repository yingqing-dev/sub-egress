<script setup lang="ts">
import { computed, ref } from "vue";
import { SwitchRoot, SwitchThumb } from "reka-ui";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock3,
  Globe2,
  RefreshCw,
  Router,
  Save,
  SlidersHorizontal,
  UserPlus,
} from "@lucide/vue";
import {
  regionCodes,
  regions,
  type Rule,
  type Workspace,
} from "@egress/contracts";
import FieldSelect from "@egress/ui/FieldSelect.vue";
import DirectedRules from "./DirectedRules.vue";
import { cloneValue, useSave, request } from "./state";

const props = defineProps<{ model: Workspace }>();
let revision = props.model.platformRevision;
let source = cloneValue(props.model.platform);
const config = ref({
  ...source,
  registration: source.registration ?? false,
  syncMinutes: source.syncMinutes ?? 120,
  pingMinutes: source.pingMinutes ?? 5,
  regions: source.regions ?? "JP",
  sourceGroups: source.sourceGroups ?? true,
  relayHops: source.relayHops ?? "HK,TW,SG,KR",
  relayTargets: source.relayTargets ?? "JP",
  dynamicGlobal: source.dynamicGlobal ?? false,
  relayPremium: source.relayPremium ?? true,
  groupNameFlags: source.groupNameFlags ?? false,
  nodeNameFlags: source.nodeNameFlags ?? false,
  relayManual: source.relayManual ?? true,
});
const relayOverlap = computed(() => {
  const hops = new Set(regionCodes(config.value.relayHops));
  return regionCodes(config.value.relayTargets).filter((code) => hops.has(code));
});
const rules = ref<Rule[]>(cloneValue(source.rules));
const feedback = ref<{ kind: "success" | "error"; text: string }>();
const save = useSave();
const formatNames = {
  clash: "Clash / Mihomo",
  stash: "Stash",
  "sing-box": "Sing-box",
  base64: "Base64",
};
const nativeCount = computed(
  () =>
    config.value.native
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#")).length,
);
const regionCount = computed(() => {
  const values = regionCodes(config.value.regions);
  return values.includes("*") || values.includes("ALL")
    ? regions.length
    : values.length;
});
async function submit() {
  feedback.value = undefined;
  if (relayOverlap.value.length) {
    feedback.value = {
      kind: "error",
      text:
        "跳板大区和目标大区不能重叠：" + relayOverlap.value.join("、") + "。",
    };
    return;
  }
  try {
    const result = await save.mutateAsync({
      revision,
      path: "admin/platform",
      method: "PUT",
      data: {
        ...config.value,
        regions: config.value.regions.trim(),
        interval: Number(config.value.interval),
        syncMinutes: Number(config.value.syncMinutes),
        pingMinutes: Number(config.value.pingMinutes),
        rules: rules.value,
        native: config.value.native.trim(),
      },
    });
    revision = (result as { platformRevision?: string }).platformRevision;
    source = cloneValue({ ...config.value, rules: rules.value });
    feedback.value = {
      kind: "success",
      text: "平台默认配置已保存，新生成的订阅和后续后台任务使用新配置。",
    };
  } catch (failure) {
    if (
      failure instanceof Error &&
      "status" in failure &&
      failure.status === 412
    ) {
      const latest = (await request("workspace").catch(
        () => null,
      )) as Workspace | null;
      if (latest) {
        const fields = (
          Object.keys({
            ...source,
            ...latest.platform,
          }) as (keyof Workspace["platform"])[]
        ).filter(
          (k) =>
            JSON.stringify(source[k]) !== JSON.stringify(latest.platform[k]),
        );
        feedback.value = {
          kind: "error",
          text:
            "平台配置已更新（" +
            fields.join("、") +
            "）。当前地区为 " +
            (latest.platform.regions ?? "JP") +
            "。草稿已保留，请复制改动并刷新后合并。",
        };
        return;
      }
    }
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
        <span class="summaryIcon"><Router /></span>
        <div>
          <small>默认输出格式</small
          ><strong class="textValue">{{ formatNames[config.target] }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon green"><Clock3 /></span>
        <div>
          <small>订阅更新间隔</small
          ><strong>{{ config.interval }}<small>小时</small></strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon orange"><Activity /></span>
        <div>
          <small>自动测活</small
          ><strong
            >{{ config.pingMinutes || "关闭"
            }}<small v-if="config.pingMinutes">分钟</small></strong
          >
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon purple"><Globe2 /></span>
        <div>
          <small>地区选择器</small
          ><strong>{{ regionCount }}<small>个地区</small></strong>
        </div>
      </div>
    </div>

    <form
      id="platformForm"
      class="formStack platformForm"
      @submit.prevent="submit"
    >
      <section>
        <div class="panelHead">
          <div>
            <h2>访问与默认出口</h2>
            <p>控制新设备的默认输出与是否允许自助注册，不影响已有订阅令牌。</p>
          </div>
          <span class="badge blue">平台级</span>
        </div>
        <div class="formGrid three settingsFields">
          <div class="field">
            <span>默认输出格式</span>
            <FieldSelect
              v-model="config.target"
              label="默认输出格式"
              :options="['clash', 'stash', 'sing-box', 'base64'] as const"
              :labels="formatNames"
            />
            <small class="hint">设备没有指定 target 时使用。</small>
          </div>
          <label class="field">
            <span>地区选择器 <small>JP,HK,SG 或 *</small></span>
            <input
              v-model="config.regions"
              maxlength="200"
              placeholder="JP"
              autocomplete="off"
            />
            <small class="hint"
              >仅生成指定地区的自动与手动选择器，* 代表全部。</small
            >
          </label>
          <label class="field">
            <span>订阅更新间隔 <small>小时</small></span>
            <input
              v-model.number="config.interval"
              type="number"
              min="1"
              max="168"
              required
            />
            <small class="hint"
              >写入客户端配置的更新周期，1 至 168 小时。</small
            >
          </label>
        </div>
        <div class="registrationRow">
          <span class="summaryIcon purple"><UserPlus /></span>
          <div>
            <strong>开放自助注册</strong>
            <small
              >允许访客在登录页创建新账号；当前{{
                config.registration ? "已开启" : "保持关闭"
              }}。</small
            >
          </div>
          <span class="badge" :class="config.registration ? 'green' : ''">{{
            config.registration ? "开放" : "关闭"
          }}</span>
          <SwitchRoot aria-label="开放自助注册" v-model="config.registration"
            ><SwitchThumb
          /></SwitchRoot>
        </div>
        <div class="registrationRow">
          <span class="summaryIcon blue"><Globe2 /></span>
          <div>
            <strong>生成供应商分组</strong>
            <small
              >开启后为每个供应商生成自动测速组和手工选择组；账号可单独覆盖。当前{{
                config.sourceGroups ? "已开启" : "保持关闭"
              }}。</small
            >
          </div>
          <span class="badge" :class="config.sourceGroups ? 'green' : ''">{{
            config.sourceGroups ? "开启" : "关闭"
          }}</span>
          <SwitchRoot aria-label="生成供应商分组" v-model="config.sourceGroups"
            ><SwitchThumb
          /></SwitchRoot>
        </div>
      </section>

      <section>
        <div class="panelHead">
          <div>
            <h2>跳板与中转</h2>
            <p>
              中间跳板池始终自动测速。目标大区生成 [中转·CODE]
              组，用来选择落地出口。
            </p>
          </div>
          <span class="badge blue">平台级</span>
        </div>
        <div class="formGrid three settingsFields">
          <label class="field">
            <span>跳板大区 <small>HK,TW,SG,KR</small></span>
            <input
              v-model="config.relayHops"
              maxlength="200"
              placeholder="HK,TW,SG,KR"
              autocomplete="off"
            />
            <small class="hint"
              >这些大区里的纯 TCP 节点可以进入跳板组。不能与目标大区重叠。</small
            >
          </label>
          <label class="field">
            <span>目标大区 <small>JP</small></span>
            <input
              v-model="config.relayTargets"
              maxlength="200"
              placeholder="JP"
              autocomplete="off"
            />
            <small class="hint"
              >这些大区会生成 [中转·CODE] 跳板组和 ⚡→
              副本。不能与跳板大区重叠。</small
            >
          </label>
        </div>
        <p v-if="relayOverlap.length" class="notice error">
          跳板大区和目标大区不能重叠：{{ relayOverlap.join("、") }}。
        </p>
        <div class="registrationRow">
          <span class="summaryIcon blue"><Globe2 /></span>
          <div>
            <strong>生成动态全局测速组</strong>
            <small
              >开启后生成 [动态·全局]，并允许端口组选用。默认关闭。当前{{
                config.dynamicGlobal ? "已开启" : "保持关闭"
              }}。</small
            >
          </div>
          <span class="badge" :class="config.dynamicGlobal ? 'green' : ''">{{
            config.dynamicGlobal ? "开启" : "关闭"
          }}</span>
          <SwitchRoot
            aria-label="生成动态全局测速组"
            v-model="config.dynamicGlobal"
            ><SwitchThumb
          /></SwitchRoot>
        </div>
        <div class="registrationRow">
          <span class="summaryIcon blue"><Globe2 /></span>
          <div>
            <strong>精选高级挂载目标跳板组</strong>
            <small
              >开启后把各目标大区的 [中转·CODE] 挂进精选高级。关闭后跳板组仍会生成，也可在对应手工大区选用。默认开启。当前{{
                config.relayPremium ? "已开启" : "保持关闭"
              }}。</small
            >
          </div>
          <span class="badge" :class="config.relayPremium ? 'green' : ''">{{
            config.relayPremium ? "开启" : "关闭"
          }}</span>
          <SwitchRoot
            aria-label="精选高级挂载目标跳板组"
            v-model="config.relayPremium"
            ><SwitchThumb
          /></SwitchRoot>
        </div>
        <div class="registrationRow">
          <span class="summaryIcon blue"><Globe2 /></span>
          <div>
            <strong>目标跳板组手工选择</strong>
            <small
              >开启后 [中转·CODE] 组改为手工选择落地出口。中间跳板池仍自动测速。关闭后目标跳板组也恢复自动测速。账号可单独覆盖。默认开启。当前{{
                config.relayManual ? "已开启" : "保持关闭"
              }}。</small
            >
          </div>
          <span class="badge" :class="config.relayManual ? 'green' : ''">{{
            config.relayManual ? "开启" : "关闭"
          }}</span>
          <SwitchRoot
            aria-label="目标跳板组手工选择"
            v-model="config.relayManual"
            ><SwitchThumb
          /></SwitchRoot>
        </div>
      </section>

      <section>
        <div class="panelHead">
          <div>
            <h2>名称显示</h2>
            <p>控制策略组和节点名称里是否保留国旗 emoji。地区组图标不受影响。</p>
          </div>
          <span class="badge blue">平台级</span>
        </div>
        <div class="registrationRow">
          <span class="summaryIcon blue"><Globe2 /></span>
          <div>
            <strong>策略组名称显示国旗</strong>
            <small
              >开启后在地区组名称中保留国旗 emoji。默认关闭，只保留国旗图标。当前{{
                config.groupNameFlags ? "已开启" : "保持关闭"
              }}。</small
            >
          </div>
          <span class="badge" :class="config.groupNameFlags ? 'green' : ''">{{
            config.groupNameFlags ? "开启" : "关闭"
          }}</span>
          <SwitchRoot
            aria-label="策略组名称显示国旗"
            v-model="config.groupNameFlags"
            ><SwitchThumb
          /></SwitchRoot>
        </div>
        <div class="registrationRow">
          <span class="summaryIcon blue"><Globe2 /></span>
          <div>
            <strong>节点名称显示国旗</strong>
            <small
              >开启后保留节点名称中的国旗 emoji。默认关闭。当前{{
                config.nodeNameFlags ? "已开启" : "保持关闭"
              }}。</small
            >
          </div>
          <span class="badge" :class="config.nodeNameFlags ? 'green' : ''">{{
            config.nodeNameFlags ? "开启" : "关闭"
          }}</span>
          <SwitchRoot
            aria-label="节点名称显示国旗"
            v-model="config.nodeNameFlags"
            ><SwitchThumb
          /></SwitchRoot>
        </div>
      </section>

      <section>
        <div class="panelHead">
          <div>
            <h2>同步与测活</h2>
            <p>服务会自动执行远程订阅同步和节点连接测活。</p>
          </div>
          <span class="badge" :class="config.pingMinutes ? 'green' : 'orange'">
            <Activity />{{ config.pingMinutes ? "测活已开启" : "测活已关闭" }}
          </span>
        </div>
        <div class="scheduleGrid">
          <label class="scheduleCard">
            <span class="scheduleIcon blue"><RefreshCw /></span>
            <div>
              <strong>上游订阅同步</strong>
              <small
                >按间隔重新获取带 HTTPS
                地址的订阅源；失败时保留上次节点。</small
              >
              <span class="numberInput">
                <input
                  v-model.number="config.syncMinutes"
                  type="number"
                  min="5"
                  max="1440"
                  required
                />分钟
              </span>
            </div>
          </label>
          <label class="scheduleCard">
            <span class="scheduleIcon orange"><Activity /></span>
            <div>
              <strong>节点自动测活</strong>
              <small>更新节点延迟和异常状态，填入 0 可暂停后台测活。</small>
              <span class="numberInput">
                <input
                  v-model.number="config.pingMinutes"
                  type="number"
                  min="0"
                  max="1440"
                  required
                />分钟
              </span>
            </div>
          </label>
        </div>
      </section>

      <section>
        <div class="panelHead">
          <div>
            <div class="panelTitleRow">
              <h2>平台原生规则</h2>
              <span class="badge">高级</span>
              <span class="countPill">{{ nativeCount }}</span>
            </div>
            <p>
              插入到所有成员的基础规则中。Tailscale 等占位目标会按设备配置解析。
            </p>
          </div>
        </div>
        <label class="field nativeField">
          <span>规则内容</span>
          <textarea
            v-model="config.native"
            rows="7"
            spellcheck="false"
            placeholder="DOMAIN,cloud.example.com,__TAILSCALE_PROXY__&#10;DOMAIN-SUFFIX,example.com,Proxy"
          ></textarea>
          <small class="hint"
            >每行一条规则，支持 __MAIN_PROXY__、__PREMIUM_PROXY__ 与
            __TAILSCALE_PROXY__。</small
          >
        </label>
      </section>

      <section>
        <DirectedRules v-model="rules" />
      </section>

      <section class="saveBar">
        <p
          v-if="feedback"
          class="notice"
          :class="feedback.kind === 'error' ? 'error' : ''"
          role="status"
        >
          <AlertCircle v-if="feedback.kind === 'error'" /><CheckCircle2
            v-else
          />{{ feedback.text }}
        </p>
        <div class="saveActions">
          <small><SlidersHorizontal />保存后立即用于新生成的订阅。</small>
          <button class="uiBtn primary" :disabled="save.isPending.value">
            <Save />{{ save.isPending.value ? "正在保存…" : "保存平台配置" }}
          </button>
        </div>
      </section>
    </form>
  </div>
</template>

<style scoped>
.summaryCard strong.textValue {
  font-size: 18px;
  line-height: 1.4;
  letter-spacing: -0.3px;
}
.platformForm,
.settingsFields {
  max-width: none;
}
.registrationRow {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 18px;
  padding: 14px 0 0;
  border-top: 1px solid var(--edge-soft);
}
.registrationRow > div {
  flex: 1;
  min-width: 0;
}
.registrationRow strong {
  display: block;
  font-size: 12px;
  font-weight: 640;
}
.registrationRow small {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  line-height: 1.5;
}
.scheduleGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0;
  margin-top: 14px;
  border-top: 1px solid var(--edge-soft);
}
.scheduleCard {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
  padding: 16px 18px 4px 0;
}
.scheduleCard + .scheduleCard {
  padding-left: 18px;
  padding-right: 0;
  border-left: 1px solid var(--edge-soft);
}
.scheduleIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  box-shadow: inset 0 0 0 1px var(--edge);
  color: var(--accent);
  background: transparent;
}
.scheduleIcon.orange {
  color: var(--warn);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--warn) 35%, transparent);
  background: transparent;
}
:global(.dark) .scheduleIcon.orange {
  color: var(--warn);
  background: transparent;
}
.scheduleIcon svg {
  width: 17px;
  height: 17px;
}
.scheduleCard > div {
  display: grid;
  min-width: 0;
  gap: 3px;
}
.scheduleCard strong {
  font-size: 12px;
  font-weight: 640;
}
.scheduleCard small {
  font-size: 11px;
  line-height: 1.5;
}
.numberInput {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 7px;
  color: var(--muted);
  font-size: 11px;
}
.numberInput input {
  width: 86px;
  height: 34px;
  padding: 6px 9px;
  border: 1px solid var(--edge);
  border-radius: var(--radius-sm);
  outline: 0;
  background: var(--paper);
  color: var(--ink);
  font: 600 12.5px var(--font-mono);
}
.numberInput input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--tint);
}
.nativeField {
  margin-top: 17px;
}
.nativeField textarea {
  min-height: 155px;
  font-family: var(--font-mono);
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
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
}
.saveActions small svg {
  width: 13px;
  height: 13px;
}
@media (max-width: 700px) {
  .scheduleGrid {
    grid-template-columns: 1fr;
  }
  .scheduleCard + .scheduleCard {
    margin-top: 12px;
    padding: 14px 0 0;
    border-left: 0;
    border-top: 1px solid var(--edge-soft);
  }
  .registrationRow {
    flex-wrap: wrap;
  }
  .registrationRow > div {
    flex-basis: calc(100% - 90px);
  }
  .saveActions {
    width: 100%;
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
