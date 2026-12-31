<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { SwitchRoot, SwitchThumb } from "reka-ui";
import {
  AlertCircle,
  CheckCircle2,
  LoaderCircle,
  Copy,
  Eye,
  EyeOff,
  ArrowUpRight,
  PackageOpen,
  QrCode,
  RadioTower,
  ShieldCheck,
  Smartphone,
  Workflow,
} from "@lucide/vue";
import QRCode from "qrcode";
import { z } from "zod";
import type { Workspace } from "@egress/contracts";
import { useQueryClient } from "@tanstack/vue-query";
import { request } from "./state";

const props = defineProps<{ model: Workspace }>();
const route = useRoute();
const queryClient = useQueryClient();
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
    await queryClient.invalidateQueries({ queryKey: ["workspace"] });
    message(
      mode === "inherit"
        ? "供应商分组已改为跟随平台。"
        : mode === "enable"
          ? "当前账号已开启供应商分组。"
          : "当前账号已关闭供应商分组。",
    );
  } catch (error) {
    message(
      error instanceof Error ? error.message : "供应商分组设置失败",
      "error",
    );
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
    await queryClient.invalidateQueries({ queryKey: ["workspace"] });
    message(
      mode === "inherit"
        ? "跳板组选择方式已改为跟随平台。"
        : mode === "manual"
          ? "当前账号已改为手工选择目标跳板组。"
          : "当前账号已改为自动测速目标跳板组。",
    );
  } catch (error) {
    message(
      error instanceof Error ? error.message : "跳板组选择方式设置失败",
      "error",
    );
  } finally {
    relayManualBusy.value = false;
  }
}
const clients = [
  {
    id: "clash",
    label: "Clash",
    name: "Clash / Mihomo",
    note: "Mihomo · YAML",
    tailscale: true,
    scheme: "clash",
    downloads: [
      {
        label: "Mihomo 内核下载",
        url: "https://github.com/MetaCubeX/mihomo/releases/latest",
      },
    ],
    icon: RadioTower,
  },
  {
    id: "stash",
    label: "Stash",
    name: "Stash",
    note: "精简配置 · YAML",
    tailscale: true,
    scheme: "clash",
    downloads: [
      {
        label: "App Store 下载",
        url: "https://apps.apple.com/app/stash/id1596063349",
      },
    ],
    icon: PackageOpen,
  },
  {
    id: "flclash",
    label: "FlClash",
    name: "FlClash",
    note: "专用配置 · YAML",
    tailscale: false,
    scheme: "clash",
    downloads: [
      {
        label: "官网下载",
        url: "https://concord-net.github.io/FlClash#download",
      },
      {
        label: "版本目录",
        url: "https://github.com/concord-net/FlClash/releases",
      },
    ],
    icon: Smartphone,
  },
  {
    id: "sing-box",
    label: "Sing-box",
    name: "Sing-box",
    note: "出站与路由 · JSON",
    tailscale: false,
    scheme: "sing-box",
    downloads: [
      { label: "官方下载", url: "https://sing-box.sagernet.org/clients/" },
    ],
    icon: Workflow,
  },
] as const;
type ClientId = (typeof clients)[number]["id"];
function recommendClient({
  userAgent,
  platform,
  maxTouchPoints,
}: Navigator): ClientId {
  // 桌面模式的 iPad 会报告 Mac 平台。iPadOS can report a Mac platform in desktop mode.
  if (
    /iPhone|iPad|iPod/i.test(userAgent) ||
    (/Mac/i.test(platform) && maxTouchPoints > 1)
  )
    return "stash";
  return /Android|Windows|Macintosh/i.test(userAgent) ||
    /^(Win|Mac)/i.test(platform)
    ? "flclash"
    : "clash";
}
const recommended = recommendClient(navigator);
const isMac =
  recommended === "flclash" &&
  (/^Mac/i.test(navigator.platform) || /Macintosh/i.test(navigator.userAgent));
function requestedClient() {
  for (const value of [route.query.client, route.query.target]) {
    const match = clients.find((item) => item.id === value);
    if (match) return match.id;
  }
  return recommended;
}
const title = ref(props.model.settings.title),
  client = ref<ClientId>(requestedClient()),
  tailscale = ref(false),
  hostname = ref(""),
  interfaces = ref<Partial<Record<ClientId, string>>>({});
const macFlClash = computed(() => isMac && client.value === "flclash");
// 空字符串表示用户主动清空。An empty string explicitly opts out of the suggestion.
const tsInterface = computed({
  get: () =>
    interfaces.value[client.value] ?? (macFlClash.value ? "utun0" : ""),
  set: (value: string) => {
    interfaces.value[client.value] = value;
  },
});
watch([() => route.query.client, () => route.query.target], () => {
  client.value = requestedClient();
});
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
  qrMode = ref<"plain" | "scheme" | null>(null),
  qrImage = ref(""),
  qrError = ref(""),
  showFullUrl = ref(false),
  revealedUrl = ref("");
const selectedClient = computed(
  () => clients.find((item) => item.id === client.value) ?? clients[0],
);
const supportsTailscale = computed(() => selectedClient.value.tailscale);
const isClash = computed(() => selectedClient.value.scheme === "clash");
const subscriptionParams = computed(() => {
  const params = new URLSearchParams({ target: client.value });
  if (client.value === "clash") params.set("client", "clash");
  if (isClash.value && tsInterface.value.trim())
    params.set("ts_interface", tsInterface.value.trim());
  if (supportsTailscale.value && tailscale.value) {
    params.set("include_tailscale", "true");
    if (hostname.value.trim()) params.set("ts_hostname", hostname.value.trim());
  }
  return params;
});
const summaryUrl = computed(
  () => `${base.value}/c/••••••••••••••••?${subscriptionParams.value}`,
);
watch([title, client, tailscale, hostname, tsInterface, base], () => {
  hideQr();
  showFullUrl.value = false;
  revealedUrl.value = "";
});

function message(text: string, kind: "success" | "error" | "info" = "success") {
  notice.value = { text, kind };
}
function validate() {
  if (!title.value.trim()) return "请填写订阅标题";
  if (title.value.trim().length > 128) return "订阅标题不能超过 128 个字符";
  if (isClash.value && !/^[a-z0-9._-]{0,63}$/i.test(tsInterface.value.trim()))
    return "网卡名限 63 个字符，只能包含英文字母、数字、点、下划线和连字符";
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
  subscriptionParams.value.forEach((value, key) =>
    link.searchParams.set(key, value),
  );
  link.searchParams.set("name", title.value.trim());
  const plain = link.href;
  const encoded = encodeURIComponent(plain);
  const label = encodeURIComponent(title.value.trim());
  const schemeDelivery =
    selectedClient.value.scheme === "sing-box"
      ? "sing-box://import-remote-profile?url=" + encoded + "#" + label
      : "clash://install-config?url=" + encoded + "&name=" + label;
  return { plain, schemeDelivery };
}
async function copy() {
  busy.value = true;
  notice.value = undefined;
  try {
    const link = await makeLink();
    try {
      await navigator.clipboard.writeText(link.plain);
    } catch {
      revealedUrl.value = link.plain;
      showFullUrl.value = true;
      message("剪贴板不可用，请在订阅入口手动复制完整链接。", "info");
      return;
    }
    copied.value = true;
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
const qrOptions = { plain: "订阅二维码", scheme: "一键导入码" };
let hoverTimer: ReturnType<typeof setTimeout>;
function hideQr() {
  clearTimeout(hoverTimer);
  qrMode.value = null;
}
onUnmounted(hideQr);
function hoverQr(event: PointerEvent, mode: keyof typeof qrOptions) {
  if (event.pointerType !== "mouse") return;
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => {
    qrMode.value = mode;
  }, 200);
}
function toggleQr(event: MouseEvent, mode: keyof typeof qrOptions) {
  clearTimeout(hoverTimer);
  const mouse =
    event.detail > 0 && (event as PointerEvent).pointerType === "mouse";
  qrMode.value = !mouse && qrMode.value === mode ? null : mode;
}
// 关闭或切换内容后丢弃旧二维码。Discard stale codes on close or mode change.
watch(qrMode, async (mode, _, onCleanup) => {
  qrImage.value = qrError.value = "";
  if (!mode) return;
  let stale = false;
  onCleanup(() => {
    stale = true;
  });
  try {
    const link = await makeLink();
    if (stale) return;
    const image = await QRCode.toDataURL(
      mode === "scheme" ? link.schemeDelivery : link.plain,
      { width: 480, margin: 4 },
    );
    if (!stale) qrImage.value = image;
  } catch (error) {
    if (!stale)
      qrError.value = error instanceof Error ? error.message : "二维码生成失败";
  }
});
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
          <p>选择客户端，复制订阅链接或扫码导入。</p>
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
          <div class="field">
            <span>当前账号供应商分组</span>
            <small class="hint"
              >{{
                model.settings.sourceGroups === undefined
                  ? "跟随平台"
                  : "已单独设置"
              }}，当前{{ sourceGroupsEffective ? "开启" : "关闭" }}。关闭后订阅不再生成供应商自动组和手工组。</small
            >
            <div class="clientGrid">
              <button
                type="button"
                class="clientOption"
                :disabled="sourceGroupsBusy"
                @click="setSourceGroups('enable')"
              >
                开启
              </button>
              <button
                type="button"
                class="clientOption"
                :disabled="sourceGroupsBusy"
                @click="setSourceGroups('disable')"
              >
                关闭
              </button>
              <button
                type="button"
                class="clientOption"
                :disabled="sourceGroupsBusy"
                @click="setSourceGroups('inherit')"
              >
                跟随平台
              </button>
            </div>
          </div>
          <div class="field">
            <span>当前账号目标跳板组</span>
            <small class="hint"
              >{{
                model.settings.relayManual === undefined
                  ? "跟随平台"
                  : "已单独设置"
              }}，当前{{ relayManualEffective ? "手工选择" : "自动测速" }}。手工选择后可在 [中转·CODE] 里指定落地出口。中间跳板池仍自动测速。</small
            >
            <div class="clientGrid">
              <button
                type="button"
                class="clientOption"
                :disabled="relayManualBusy"
                @click="setRelayManual('manual')"
              >
                手工选择
              </button>
              <button
                type="button"
                class="clientOption"
                :disabled="relayManualBusy"
                @click="setRelayManual('auto')"
              >
                自动测速
              </button>
              <button
                type="button"
                class="clientOption"
                :disabled="relayManualBusy"
                @click="setRelayManual('inherit')"
              >
                跟随平台
              </button>
            </div>
          </div>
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
                  <strong
                    >{{ item.label
                    }}<span v-if="recommended === item.id" class="recommended"
                      >推荐</span
                    ></strong
                  ><small>{{ item.note }}</small>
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
          <Transition name="expand">
            <div v-if="supportsTailscale" class="expandRow optionsRow">
              <div>
                <div class="deviceOptions">
                  <div class="optionRow">
                    <span class="optionIcon"><RadioTower /></span>
                    <div>
                      <strong>内嵌 Tailscale</strong>
                      <small>将订阅源中的 Tailscale 通道加入配置。</small>
                    </div>
                    <SwitchRoot
                      aria-label="包含内嵌 Tailscale 节点"
                      v-model="tailscale"
                      ><SwitchThumb
                    /></SwitchRoot>
                  </div>
                  <Transition name="expand">
                    <div v-if="tailscale" class="expandRow">
                      <div>
                        <label class="field hostnameField">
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
                      </div>
                    </div>
                  </Transition>
                </div>
              </div>
            </div>
          </Transition>
          <Transition name="expand">
            <div v-if="isClash" class="expandRow optionsRow">
              <div>
                <label class="field interfaceField">
                  <span>虚拟局域网网卡名 <small>可选</small></span>
                  <input
                    v-model="tsInterface"
                    placeholder="例如：utun0"
                    autocomplete="off"
                    autocapitalize="none"
                    spellcheck="false"
                  />
                  <small v-if="macFlClash" class="hint"
                    >macOS 建议值为
                    utun0，请按实际网卡修改。清空后由客户端自动选择。</small
                  >
                  <small v-else class="hint"
                    >仅当系统 Tailscale 与 TUN
                    同时开启、内网节点连接超时时填写。</small
                  >
                </label>
              </div>
            </div>
          </Transition>
          <div class="deviceActions" @keydown.esc="hideQr">
            <button
              type="submit"
              class="uiBtn primary"
              :disabled="busy"
              aria-live="polite"
            >
              <CheckCircle2 v-if="copied" /><Copy v-else />{{
                copied ? "已复制" : "复制订阅链接"
              }}
            </button>
            <button
              v-for="(label, mode) in qrOptions"
              :key="mode"
              type="button"
              class="uiBtn"
              aria-controls="subscriptionQr"
              :aria-pressed="qrMode === mode"
              @pointerenter="hoverQr($event, mode)"
              @pointerleave="$event.pointerType === 'mouse' && hideQr()"
              @click="toggleQr($event, mode)"
              @blur="hideQr"
            >
              <QrCode />{{ label }}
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
            <nav
              class="downloads"
              :aria-label="selectedClient.name + ' 官方下载'"
            >
              <a
                v-for="download in selectedClient.downloads"
                :key="download.url"
                :href="download.url"
                target="_blank"
                rel="noopener noreferrer"
                >{{ download.label }}<ArrowUpRight
              /></a>
            </nav>
          </div>
          <div class="previewBody">
            <div class="previewInfo">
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
                  <dd>{{ client }}</dd>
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
                <Transition name="detail">
                  <div v-if="supportsTailscale && tailscale">
                    <dt>覆盖主机名</dt>
                    <dd>{{ hostname.trim() || "跟随配置" }}</dd>
                  </div>
                </Transition>
                <div>
                  <dt>更新提示</dt>
                  <dd>每 {{ model.platform.interval }} 小时</dd>
                </div>
              </dl>
            </div>
            <div id="subscriptionQr" class="qrBox" aria-live="polite">
              <img
                v-if="qrMode && qrImage"
                :src="qrImage"
                :alt="qrOptions[qrMode]"
              />
              <div v-else class="qrState">
                <QrCode v-if="!qrMode" aria-hidden="true" />
                <template v-else-if="qrError">{{ qrError }}</template>
                <template v-else
                  ><LoaderCircle class="spin" />正在生成…</template
                >
              </div>
            </div>
          </div>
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
  </div>
</template>

<style scoped>
.devicePanel {
  overflow: hidden;
}
.deviceLayout {
  display: grid;
  grid-template-columns: minmax(0, 0.94fr) minmax(0, 1.06fr);
  gap: 24px;
  margin-top: 22px;
}
.deviceForm {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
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
  grid-auto-rows: 1fr;
  gap: 10px;
}
.clientOption {
  position: relative;
  display: flex;
  width: 100%;
  min-height: 68px;
  justify-content: flex-start;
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
  border-color: var(--accent);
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
  font-size: 14px;
  font-weight: 650;
}
.recommended {
  margin-left: 5px;
  font-size: 10px;
  font-weight: 550;
  color: var(--accent);
}
.clientOption small {
  overflow: hidden;
  color: var(--muted);
  font-size: 12px;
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
.expandRow {
  display: grid;
  grid-template-rows: 1fr;
}
.expandRow > div {
  min-height: 0;
  overflow: hidden;
}
.optionsRow {
  margin-top: -17px;
}
.interfaceField {
  margin-top: 17px;
}
.deviceOptions {
  margin-top: 17px;
  border: 1px solid var(--edge);
  border-radius: 12px;
  padding: 0 14px;
}
.optionRow {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 12px 0;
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
  font-size: 13px;
  font-weight: 630;
}
.optionRow small {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.45;
}
.hostnameField {
  padding-left: 43px;
  padding-bottom: 12px;
}
.deviceActions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.deviceActions .uiBtn {
  justify-content: center;
  flex: 1 0 auto;
}
.deviceActions .primary {
  flex: 2 0 130px;
}
.deviceActions .uiBtn[aria-pressed="true"] {
  color: var(--accent);
  background: var(--tint);
  border-color: var(--accent);
}
.linkPreview {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 12px;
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
.downloads {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px 12px;
  margin-left: auto;
}
.downloads a {
  display: inline-flex;
  align-items: center;
  color: var(--accent);
  font-size: 12px;
  white-space: nowrap;
}
.downloads a:hover,
.downloads a:focus-visible {
  text-decoration: underline;
}
.downloads svg {
  width: 14px;
  height: 14px;
}
@container (max-width:310px) {
  .previewHead {
    flex-wrap: wrap;
  }
  .downloads {
    width: 100%;
    justify-content: flex-start;
  }
}
.profilePreview {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--paper);
  box-shadow: var(--shadow-card);
}
.profileIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: var(--accent);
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
  color: var(--warn);
}
.previewBody {
  display: grid;
  grid-template-columns: minmax(0, 1fr) min(42%, 210px);
  align-items: center;
  gap: 16px;
}
.previewInfo {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.qrBox {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--paper);
  overflow: hidden;
}
.qrState {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  color: var(--muted);
  text-align: center;
  padding: 10px;
  font-size: 13px;
}
.qrState svg:not(.spin) {
  width: 72px;
  height: 72px;
  opacity: 0.18;
  stroke-width: 1.4;
}
@media (prefers-reduced-motion: no-preference) {
  .expand-enter-active,
  .expand-leave-active {
    transition:
      grid-template-rows 220ms ease,
      opacity 180ms ease;
  }
  .expand-enter-from,
  .expand-leave-to {
    grid-template-rows: 0fr;
    opacity: 0;
  }
  .previewDetails > .detail-enter-active,
  .previewDetails > .detail-leave-active {
    overflow: hidden;
    max-height: 8em;
    transition:
      max-height 220ms ease,
      padding 220ms ease,
      opacity 180ms ease;
  }
  .previewDetails > .detail-enter-from,
  .previewDetails > .detail-leave-to {
    max-height: 0;
    padding-block: 0;
    opacity: 0;
  }
  .qrState .spin {
    animation: qrLoading 1s linear infinite;
  }
}
@keyframes qrLoading {
  to {
    transform: rotate(360deg);
  }
}
.qrBox img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
@container (max-width:390px) {
  .previewBody {
    grid-template-columns: minmax(0, 1fr);
  }
  .qrBox {
    grid-row: 1;
    width: min(100%, 200px);
    justify-self: center;
  }
}
@media (max-width: 980px) {
  .deviceLayout {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 700px) {
  .deviceActions .primary {
    flex-basis: 100%;
  }
  .clientOption {
    flex-direction: column;
    gap: 6px;
    padding: 10px 4px;
    text-align: center;
  }
  .clientOption > div {
    max-width: 100%;
  }
  .clientOption small {
    font-size: 11px;
  }
  .hostnameField {
    padding-left: 0;
  }
}
</style>
