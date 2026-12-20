<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { SwitchRoot, SwitchThumb } from "reka-ui";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Layers3,
  PackageOpen,
  QrCode,
  RadioTower,
  Router,
  Save,
  ShieldCheck,
  Smartphone,
  Trash2,
  Workflow,
} from "@lucide/vue";
import QRCode from "qrcode";
import { z } from "zod";
import type { Workspace } from "@egress/contracts";
import Modal from "@egress/ui/Modal.vue";
import { request } from "./state";

const props = defineProps<{ model: Workspace }>();
const route = useRoute();
const clients = [
  {
    id: "clash",
    label: "Clash",
    name: "Clash / Mihomo",
    note: "通用 YAML，支持副出站与动态组",
    icon: RadioTower,
  },
  {
    id: "stash",
    label: "Stash",
    name: "Stash",
    note: "精简字段 YAML，兼容 Stash",
    icon: PackageOpen,
  },
  {
    id: "flclash",
    label: "FlClash",
    name: "FlClash",
    note: "FlClash 专用 YAML 与设备预设",
    icon: Smartphone,
  },
  {
    id: "sing-box",
    label: "Sing-box",
    name: "Sing-box",
    note: "JSON 出站与路由规则",
    icon: Workflow,
  },
  {
    id: "base64",
    label: "Base64",
    name: "Base64",
    note: "通用节点 URI 列表",
    icon: FileText,
  },
] as const;
type ClientId = (typeof clients)[number]["id"];
const presetSchema = z.object({
  title: z.string(),
  client: z.enum(["clash", "stash", "flclash", "sing-box", "base64"]),
  hostname: z.string(),
  tailscale: z.boolean(),
});
type Preset = z.infer<typeof presetSchema>;
const storageKey = "devices:" + props.model.me.id;
function readPresets() {
  try {
    return presetSchema
      .array()
      .parse(JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
  } catch {
    return [];
  }
}
const title = ref(props.model.settings.title),
  client = ref<ClientId>(
    clients.find((item) => item.id === route.query.client)?.id ?? "clash",
  ),
  tailscale = ref(false),
  hostname = ref(""),
  scheme = ref(false);
const presets = ref<Preset[]>(readPresets());
const notice = ref<{ kind: "success" | "error" | "info"; text: string }>();
const base = ref(location.origin);
const local = computed(() => new URL(base.value).hostname === "127.0.0.1");
const addresses = ref<string[]>([]);
const sharing = ref({ host: "127.0.0.1", port: 8001, external: "" });
const active = ref(false);
const linkSchema = z.object({
  path: z.string(),
  origin: z.string().optional(),
  configurable: z.boolean().optional(),
});
async function configure(update?: boolean) {
  busy.value = true;
  try {
    if (update === undefined) {
      const result = linkSchema.parse(await request("link"));
      base.value = result.origin ?? location.origin;
      if (!result.configurable || props.model.me.role !== "admin") return;
    }
    const result = z
      .object({
        addresses: z.array(z.string()),
        origin: z.string().optional(),
        failure: z.string(),
        settings: z
          .object({ host: z.string(), port: z.number(), external: z.string() })
          .optional(),
      })
      .parse(
        await request(
          "admin/sharing",
          update === undefined ? "GET" : "PUT",
          update ? sharing.value : update === false ? null : undefined,
        ),
      );
    addresses.value = result.addresses;
    active.value = !!result.settings;
    if (result.settings) sharing.value = result.settings;
    base.value = result.origin ?? location.origin;
    if (result.failure) message(result.failure, "error");
    else if (update !== undefined)
      message(
        update
          ? "分享已开启，请在目标设备验证连接。"
          : "分享已关闭，原令牌未改变。",
      );
  } catch (error) {
    message(
      error instanceof Error ? error.message : "读取分享设置失败",
      "error",
    );
  } finally {
    busy.value = false;
  }
}
onMounted(() => configure());
const copied = ref(false),
  busy = ref(false),
  qrOpen = ref(false),
  qrImage = ref(""),
  qrMode = ref<"plain" | "scheme">("plain"),
  qrLinks = ref({ plain: "", delivery: "", schemeDelivery: "" }),
  showFullUrl = ref(false),
  revealedUrl = ref("");
const selectedClient = computed(
  () => clients.find((item) => item.id === client.value) ?? clients[0],
);
const supportsTailscale = computed(() =>
  ["clash", "stash"].includes(client.value),
);
const supportsScheme = computed(() => client.value !== "base64");
const targetFormat = computed(() =>
  client.value === "flclash" ? "clash" : client.value,
);
const summaryUrl = computed(
  () =>
    `${base.value}/c/••••••••••••••••?target=${targetFormat.value}&client=${client.value}` +
    (supportsTailscale.value && tailscale.value
      ? "&include_tailscale=true"
      : ""),
);
const currentMode = computed(() =>
  !scheme.value || !supportsScheme.value
    ? "标准订阅地址"
    : client.value === "sing-box"
      ? "Sing-box 一键导入"
      : "Clash 系一键导入",
);
watch([title, client, tailscale, hostname, scheme, base], () => {
  qrOpen.value = false;
  showFullUrl.value = false;
  revealedUrl.value = "";
});

function message(text: string, kind: "success" | "error" | "info" = "success") {
  notice.value = { text, kind };
}
function applyPreset(preset: Preset) {
  title.value = preset.title;
  client.value = preset.client;
  hostname.value = preset.hostname;
  tailscale.value =
    preset.tailscale && ["clash", "stash"].includes(preset.client);
  message("已载入预设「" + preset.title + "」", "info");
}
function savePreset() {
  const label = title.value.trim();
  if (!label) {
    message("请先填写订阅标题，再保存设备预设", "error");
    return;
  }
  presets.value = [
    {
      title: label,
      client: client.value,
      hostname: hostname.value.trim(),
      tailscale: supportsTailscale.value && tailscale.value,
    },
    ...presets.value.filter((item) => item.title !== label),
  ];
  localStorage.setItem(storageKey, JSON.stringify(presets.value));
  message("预设「" + label + "」已保存在当前浏览器");
}
function removePreset(label: string) {
  presets.value = presets.value.filter((item) => item.title !== label);
  localStorage.setItem(storageKey, JSON.stringify(presets.value));
  message("预设「" + label + "」已移除", "info");
}
function validate() {
  if (!title.value.trim()) return "请填写订阅标题";
  if (title.value.trim().length > 128) return "订阅标题不能超过 128 个字符";
  if (
    supportsTailscale.value &&
    tailscale.value &&
    hostname.value.trim() &&
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(hostname.value.trim())
  )
    return "设备主机名只能包含字母、数字和连字符";
  return "";
}
async function makeLink() {
  if (!props.model.nodes.length)
    throw Error("请先添加并启用有可用节点的订阅源");
  const invalid = validate();
  if (invalid) throw Error(invalid);
  const { path, origin } = linkSchema.parse(await request("link"));
  base.value = origin ?? location.origin;
  const link = new URL(path, base.value);
  link.searchParams.set("target", targetFormat.value);
  link.searchParams.set("client", client.value);
  if (tailscale.value && supportsTailscale.value) {
    link.searchParams.set("include_tailscale", "true");
    if (hostname.value.trim())
      link.searchParams.set("ts_hostname", hostname.value.trim());
  }
  link.searchParams.set("name", title.value.trim());
  const plain = link.href;
  const encoded = encodeURIComponent(plain);
  const label = encodeURIComponent(title.value.trim());
  const schemeDelivery = !supportsScheme.value
    ? plain
    : client.value === "sing-box"
      ? "sing-box://import-remote-profile?url=" + encoded + "#" + label
      : "clash://install-config?url=" + encoded + "&name=" + label;
  const delivery =
    !scheme.value || !supportsScheme.value ? plain : schemeDelivery;
  return { plain, delivery, schemeDelivery };
}
async function copy(showQr = false) {
  busy.value = true;
  notice.value = undefined;
  try {
    const link = await makeLink();
    if (showQr) {
      qrLinks.value = link;
      qrMode.value = supportsScheme.value && scheme.value ? "scheme" : "plain";
      await renderQr();
      qrOpen.value = true;
      return;
    }
    try {
      await navigator.clipboard.writeText(link.delivery);
    } catch {
      revealedUrl.value = link.delivery;
      showFullUrl.value = true;
      message("剪贴板不可用，请在订阅入口手动复制完整链接。", "info");
      return;
    }
    copied.value = true;
    message(
      supportsScheme.value && scheme.value
        ? "一键导入地址已复制，打开客户端即可导入"
        : "订阅地址已复制",
    );
    window.setTimeout(() => (copied.value = false), 1800);
  } catch (failure) {
    message(
      failure instanceof Error ? failure.message : "复制失败，请检查浏览器权限",
      "error",
    );
  } finally {
    busy.value = false;
  }
}
async function renderQr() {
  const content =
    qrMode.value === "scheme"
      ? qrLinks.value.schemeDelivery
      : qrLinks.value.plain;
  qrImage.value = await QRCode.toDataURL(content, {
    width: 360,
    margin: 2,
  });
}
async function selectQrMode(mode: "plain" | "scheme") {
  qrMode.value = mode;
  await renderQr();
}
async function toggleFullUrl() {
  if (showFullUrl.value) {
    showFullUrl.value = false;
    return;
  }
  busy.value = true;
  notice.value = undefined;
  try {
    const link = await makeLink();
    revealedUrl.value = link.plain;
    showFullUrl.value = true;
  } catch (failure) {
    message(
      failure instanceof Error ? failure.message : "无法生成订阅链接",
      "error",
    );
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="pageStack">
    <div class="summaryGrid">
      <div class="summaryCard">
        <span class="summaryIcon"><Layers3 /></span>
        <div>
          <small>可见订阅源</small><strong>{{ model.sources.length }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon green"><Router /></span>
        <div>
          <small>可下发节点</small><strong>{{ model.nodes.length }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon purple"><Smartphone /></span>
        <div>
          <small>客户端模板</small><strong>{{ clients.length }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon orange"><Save /></span>
        <div>
          <small>已存设备预设</small><strong>{{ presets.length }}</strong>
        </div>
      </div>
    </div>
    <p
      v-if="notice"
      class="notice"
      :class="
        notice.kind === 'error' ? 'error' : notice.kind === 'info' ? 'info' : ''
      "
      role="status"
    >
      <AlertCircle v-if="notice.kind === 'error'" /><CheckCircle2 v-else />{{
        notice.text
      }}
    </p>

    <section class="devicePanel">
      <div class="panelHead">
        <div>
          <h2>生成订阅链接</h2>
          <p>选择客户端模板，配置端口与导入方式，生成当前账号的专属地址。</p>
        </div>
        <span class="badge blue"
          ><ShieldCheck />{{ local ? "仅本机可用" : "独立订阅地址" }}</span
        >
      </div>
      <div class="deviceLayout">
        <form class="deviceForm" @submit.prevent="copy()">
          <p v-if="!model.nodes.length" class="notice info">
            尚无可用节点。<RouterLink to="/sources">管理订阅源 →</RouterLink>
          </p>
          <fieldset class="clientPicker">
            <legend>客户端</legend>
            <div class="clientGrid">
              <button
                v-for="item in clients"
                :key="item.id"
                type="button"
                class="clientOption"
                :class="{ selected: client === item.id }"
                :aria-pressed="client === item.id"
                @click="client = item.id"
              >
                <span><component :is="item.icon" /></span>
                <div>
                  <strong>{{ item.label }}</strong><small>{{
                    item.note
                  }}</small>
                </div>
                <CheckCircle2 v-if="client === item.id" class="selectedMark" />
              </button>
            </div>
          </fieldset>
          <label class="field">
            <span
              >订阅标题 <small>{{ title.length }} / 128</small></span
            >
            <input
              v-model="title"
              maxlength="128"
              placeholder="显示在客户端配置列表中的名称"
            />
          </label>
          <details v-if="supportsTailscale || supportsScheme">
            <summary>高级选项</summary>
            <div v-if="supportsTailscale" class="optionRow">
              <span class="optionIcon"><RadioTower /></span>
              <div>
                <strong>包含内嵌 Tailscale 节点</strong>
                <small>生成的配置会包含订阅源中的 Tailscale 通道。</small>
              </div>
              <SwitchRoot
                aria-label="包含内嵌 Tailscale 节点"
                v-model="tailscale"
                ><SwitchThumb
              /></SwitchRoot>
            </div>
            <label
              v-if="supportsTailscale && tailscale"
              class="field hostnameField"
            >
              <span>设备主机名 <small>可选</small></span>
              <input
                v-model="hostname"
                pattern="[a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?"
                placeholder="例如：stash-ios"
                autocomplete="off"
              />
              <small class="hint"
                >留空沿用订阅源中的主机名或客户端默认值。</small
              >
            </label>
            <div v-if="supportsScheme" class="optionRow">
              <span class="optionIcon"><Workflow /></span>
              <div>
                <strong>客户端一键导入格式</strong>
                <small
                  >复制后可唤起客户端导入，不一定直接展示纯订阅地址。</small
                >
              </div>
              <SwitchRoot aria-label="客户端一键导入格式" v-model="scheme"
                ><SwitchThumb
              /></SwitchRoot>
            </div>
          </details>
          <div class="deviceActions">
            <button class="uiBtn primary" :disabled="busy">
              <CheckCircle2 v-if="copied" /><Copy v-else />{{
                copied ? "已复制" : "复制订阅链接"
              }}
            </button>
            <button
              type="button"
              class="uiBtn"
              :disabled="busy"
              @click="copy(true)"
            >
              <QrCode />显示二维码
            </button>
            <button
              type="button"
              class="uiBtn ghost savePreset"
              @click="savePreset"
            >
              <Save />保存为预设
            </button>
          </div>
        </form>

        <div class="linkPreview">
          <div class="previewHead">
            <span><component :is="selectedClient.icon" /></span>
            <div>
              <small>当前生成配置</small
              ><strong>{{ selectedClient.name }}</strong>
            </div>
            <em>实时预览</em>
          </div>
          <div class="profilePreview">
            <span class="profileIcon"
              ><component :is="selectedClient.icon"
            /></span>
            <div>
              <strong>{{ title.trim() || model.settings.title }}</strong>
              <small
                >{{ model.sources.length }} 个来源 ·
                {{ model.nodes.length }} 个可用节点</small
              >
            </div>
          </div>
          <dl class="previewDetails">
            <div>
              <dt>输出格式</dt>
              <dd>{{ targetFormat }}</dd>
            </div>
            <div>
              <dt>导入方式</dt>
              <dd>{{ currentMode }}</dd>
            </div>
            <div>
              <dt>内嵌 Tailscale</dt>
              <dd>
                {{
                  supportsTailscale
                    ? tailscale
                      ? "包含"
                      : "不包含"
                    : "当前客户端不适用"
                }}
              </dd>
            </div>
            <div v-if="supportsTailscale && tailscale">
              <dt>覆盖主机名</dt>
              <dd>{{ hostname.trim() || "跟随配置" }}</dd>
            </div>
            <div>
              <dt>更新提示</dt>
              <dd>每 {{ model.platform.interval }} 小时</dd>
            </div>
          </dl>
          <div class="maskedLink">
            <div class="maskedHead">
              <small>订阅入口</small>
              <button
                type="button"
                class="iconBtn"
                :aria-label="
                  showFullUrl ? '隐藏完整订阅链接' : '显示完整订阅链接'
                "
                :disabled="busy"
                @click="toggleFullUrl"
              >
                <EyeOff v-if="showFullUrl" /><Eye v-else />
              </button>
            </div>
            <code :class="{ revealed: showFullUrl }">{{
              showFullUrl ? revealedUrl : summaryUrl
            }}</code>
          </div>
          <p v-if="showFullUrl" class="fullUrlWarning">
            <AlertCircle />完整链接包含个人令牌，仅在当前浏览器中临时显示。
          </p>
          <p>
            <ShieldCheck />链接包含个人订阅令牌，仅用于当前账号，请勿公开分享。
          </p>
          <p v-if="local">
            手机上的 127.0.0.1
            指向手机自己。跨设备使用需先开启分享，并确保设备能访问分享地址。
          </p>
        </div>
      </div>
    </section>

    <section v-if="addresses.length">
      <details>
        <summary>跨设备分享 · {{ active ? "已开启" : "已关闭" }}</summary>
        <form class="formStack" @submit.prevent="configure(true)">
          <p>
            只提供订阅下载，不开放后台。选择局域网或虚拟网卡；反代请选择回环地址。明文
            HTTP 会暴露令牌，公网请使用 HTTPS。服务退出或电脑休眠后无法刷新。
          </p>
          <label class="field"
            ><span>监听地址</span
            ><select v-model="sharing.host">
              <option v-for="address in addresses" :key="address">
                {{ address }}
              </option>
            </select></label
          >
          <label class="field"
            ><span>分享端口</span
            ><input
              v-model.number="sharing.port"
              type="number"
              min="1024"
              max="65535"
              required
          /></label>
          <label class="field"
            ><span>外部 HTTPS 源站（可选，需自行配置反向代理）</span
            ><input
              v-model.trim="sharing.external"
              type="url"
              placeholder="https://sub.example.com"
          /></label>
          <button class="uiBtn primary" :disabled="busy">
            {{ active ? "更新分享" : "开启分享" }}
          </button>
          <button
            v-if="active"
            type="button"
            class="uiBtn"
            :disabled="busy"
            @click="configure(false)"
          >
            停止分享
          </button>
        </form>
      </details>
    </section>
    <section>
      <div class="panelHead">
        <div>
          <div class="panelTitleRow">
            <h2>设备预设</h2>
            <span class="countPill">{{ presets.length }}</span>
          </div>
          <p>按设备保存客户端、标题和 Tailscale 选项，预设只存在当前浏览器。</p>
        </div>
      </div>
      <div v-if="presets.length" class="presetGrid">
        <article
          v-for="preset in presets"
          :key="preset.title"
          class="presetCard"
          :class="{
            active: preset.title === title && preset.client === client,
          }"
        >
          <span class="presetIcon"
            ><component
              :is="clients.find((item) => item.id === preset.client)?.icon"
          /></span>
          <div>
            <strong>{{ preset.title }}</strong>
            <small
              >{{ clients.find((item) => item.id === preset.client)?.name
              }}<template v-if="preset.tailscale && preset.hostname">
                · {{ preset.hostname }}</template
              ></small
            >
          </div>
          <button type="button" class="uiBtn soft" @click="applyPreset(preset)">
            载入
          </button>
          <button
            type="button"
            class="iconBtn danger"
            :aria-label="'移除预设 ' + preset.title"
            @click="removePreset(preset.title)"
          >
            <Trash2 />
          </button>
        </article>
      </div>
      <div v-else class="emptyState presetEmpty">
        <Save /><strong>还没有设备预设</strong>
        <p>在上方选择客户端并填写订阅标题，保存后下次可以一键载入。</p>
      </div>
    </section>

    <Modal
      v-model="qrOpen"
      title="订阅二维码"
      :description="title + ' · ' + selectedClient.name"
      size="sm"
    >
      <div class="qrBox">
        <div v-if="supportsScheme" class="qrModes" aria-label="二维码内容">
          <button
            type="button"
            :class="{ active: qrMode === 'plain' }"
            @click="selectQrMode('plain')"
          >
            订阅链接
          </button>
          <button
            type="button"
            :class="{ active: qrMode === 'scheme' }"
            @click="selectQrMode('scheme')"
          >
            一键导入码
          </button>
        </div>
        <img :src="qrImage" :alt="title + ' 的订阅二维码'" />
        <p><QrCode />仅用于本机订阅导入，请勿截图分享。</p>
      </div>
    </Modal>
  </div>
</template>

<style scoped>
.devicePanel {
  overflow: hidden;
}
.deviceLayout {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(290px, 0.85fr);
  gap: 24px;
  margin-top: 22px;
}
.deviceForm {
  display: grid;
  align-content: start;
  gap: 17px;
  max-width: none;
}
.clientPicker {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.clientPicker legend {
  margin-bottom: 8px;
  color: var(--ink);
  font-size: 12px;
  font-weight: 620;
}
.clientGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.clientOption {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 11px;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--bg);
  color: var(--ink);
  text-align: left;
  transition:
    border-color 0.15s,
    background 0.15s,
    box-shadow 0.15s;
}
.clientOption:hover {
  border-color: #b6c9ea;
  background: var(--paper);
}
.clientOption.selected {
  border-color: var(--accent);
  background: var(--tint);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 12%, transparent);
}
.clientOption > span {
  display: grid;
  flex: none;
  place-items: center;
  width: 31px;
  height: 31px;
  border-radius: 9px;
  background: var(--paper);
  color: var(--accent);
}
.clientOption > span svg {
  width: 16px;
  height: 16px;
}
.clientOption > div {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.clientOption strong {
  font-size: 12px;
  font-weight: 650;
}
.clientOption small {
  overflow: hidden;
  color: var(--muted);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.selectedMark {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 14px;
  height: 14px;
  color: var(--accent);
}
.optionRow {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 12px;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--bg);
}
.optionIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--paper);
  color: var(--accent);
}
.optionIcon svg {
  width: 16px;
  height: 16px;
}
.optionRow > div {
  flex: 1;
  min-width: 0;
}
.optionRow strong {
  display: block;
  font-size: 12px;
  font-weight: 630;
}
.optionRow small {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  line-height: 1.45;
}
.hostnameField {
  padding-left: 43px;
}
.deviceActions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 3px;
}
.deviceActions .savePreset {
  margin-left: auto;
}
.linkPreview {
  display: flex;
  flex-direction: column;
  gap: 15px;
  min-width: 0;
  padding: 17px;
  border: 1px solid var(--edge);
  border-radius: 15px;
  background: linear-gradient(145deg, var(--bg), var(--paper));
}
.previewHead {
  display: flex;
  align-items: center;
  gap: 10px;
}
.previewHead > span {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--tint);
  color: var(--accent);
}
.previewHead > span svg {
  width: 17px;
  height: 17px;
}
.previewHead > div {
  display: grid;
  min-width: 0;
}
.previewHead small {
  font-size: 10px;
}
.previewHead strong {
  font-size: 13px;
  font-weight: 650;
}
.previewHead em {
  margin-left: auto;
  background: var(--paper);
  color: var(--muted);
  font-style: normal;
}
.profilePreview {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--paper);
  box-shadow: 0 4px 14px #17365b0b;
}
.profileIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: #2857ce;
  color: white;
}
.profileIcon svg {
  width: 19px;
  height: 19px;
}
.profilePreview > div {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.profilePreview strong {
  overflow: hidden;
  color: var(--ink);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profilePreview small {
  font-size: 10px;
}
.previewDetails {
  display: grid;
  gap: 0;
  margin: 0;
}
.previewDetails > div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 0;
  border-bottom: 1px dashed var(--edge);
  font-size: 11px;
}
.previewDetails dt {
  color: var(--muted);
}
.previewDetails dd {
  max-width: 65%;
  margin: 0;
  color: var(--ink);
  font-weight: 580;
  text-align: right;
  overflow-wrap: anywhere;
}
.maskedLink {
  display: grid;
  gap: 5px;
  padding: 10px;
  border-radius: 10px;
  background: var(--rail);
}
.maskedHead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.maskedHead .iconBtn {
  width: 26px;
  height: 26px;
  color: var(--muted);
}
.maskedHead .iconBtn svg {
  width: 14px;
  height: 14px;
}
.maskedLink small {
  font-size: 10px;
}
.maskedLink code {
  overflow: hidden;
  color: var(--muted);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.maskedLink code.revealed {
  overflow: visible;
  color: var(--ink);
  line-height: 1.55;
  text-overflow: clip;
  white-space: normal;
  overflow-wrap: anywhere;
  user-select: all;
}
.linkPreview > p {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  font-size: 10px;
  line-height: 1.5;
}
.linkPreview > p svg {
  flex: none;
  width: 13px;
  height: 13px;
  margin-top: 1px;
  color: var(--accent);
}
.linkPreview > p.fullUrlWarning {
  color: #a55b24;
}
.presetGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-top: 17px;
}
.presetCard {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--bg);
}
.presetCard.active {
  border-color: #b6c9ea;
  background: var(--tint);
}
.presetIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 33px;
  height: 33px;
  border-radius: 9px;
  background: var(--paper);
  color: var(--accent);
}
.presetIcon svg {
  width: 16px;
  height: 16px;
}
.presetCard > div {
  flex: 1;
  display: grid;
  min-width: 0;
}
.presetCard strong {
  overflow: hidden;
  font-size: 12px;
  font-weight: 630;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.presetCard small {
  overflow: hidden;
  margin-top: 2px;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.presetEmpty {
  margin-top: 17px;
}
.qrBox {
  display: grid;
  justify-items: center;
  gap: 13px;
}
.qrModes {
  display: inline-flex;
  gap: 3px;
  padding: 3px;
  border-radius: 10px;
  background: var(--rail);
}
.qrModes button {
  padding: 6px 12px;
  border-radius: 8px;
  color: var(--muted);
  font-size: 11px;
}
.qrModes button.active {
  background: var(--paper);
  color: var(--accent);
  box-shadow: 0 1px 4px #17396b22;
}
.qrBox img {
  display: block;
  width: min(100%, 300px);
  border: 1px solid var(--edge);
  border-radius: 14px;
  background: white;
}
.qrBox p {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 11px;
}
.qrBox p svg {
  width: 14px;
  height: 14px;
  color: var(--accent);
}
@media (max-width: 980px) {
  .deviceLayout {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 700px) {
  .clientGrid,
  .presetGrid {
    grid-template-columns: 1fr;
  }
  .deviceActions .savePreset {
    margin-left: 0;
  }
  .hostnameField {
    padding-left: 0;
  }
}
</style>
