<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { SwitchRoot, SwitchThumb } from "reka-ui";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  CloudDownload,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
} from "@lucide/vue";
import { z } from "zod";
import {
  downloadMode,
  type DownloadMode,
  sourceFormat,
  sourceLink,
  type SourceLink,
  type Workspace,
} from "@egress/contracts";
import FieldSelect from "@egress/ui/FieldSelect.vue";
import Modal from "@egress/ui/Modal.vue";
import { request, useSave } from "./state";

type Source = Workspace["sources"][number];
type Filter = "all" | "enabled" | "disabled";
const props = defineProps<{ model: Workspace; shared: boolean }>();
const save = useSave();
const editing = ref<Source>(),
  deleting = ref<Source>(),
  show = ref(false),
  confirm = ref(false),
  pending = ref("");
const modeLabels: Record<DownloadMode, string> = {
  "direct-first": "直连优先",
  "proxy-first": "代理优先",
  "proxy-only": "仅代理",
  "direct-only": "仅直连",
};
const mode = ref<DownloadMode>("direct-first");
const name = ref(""),
  code = ref(""),
  links = ref<(SourceLink & { index?: number; key: number })[]>([]),
  premium = ref(false),
  limited = ref(false),
  grants = ref<number[]>([]);
const search = ref(""),
  filter = ref<Filter>("all"),
  error = ref(""),
  probe = ref<{ ok: boolean; text: string }>();
const notice = ref<{ kind: "success" | "error" | "info"; text: string }>();
const syncingAll = ref(false);
const added = ref(false);
const router = useRouter();
let linkKey = 0;
const labels = {
  clash: "Clash",
  "sing-box": "Sing-box",
  base64: "Base64",
  socks5: "SOCKS5",
  auto: "自动识别",
};
function addLink() {
  links.value.push({ key: ++linkKey, format: "clash", url: "" });
}
const addresses = computed(() =>
  links.value.map(({ format, index, url }) =>
    index !== undefined && !url.trim()
      ? { format, index }
      : { format, url: url.trim() },
  ),
);
function validateLinks() {
  const seen = new Set<string>();
  for (const [i, link] of addresses.value.entries()) {
    if (!("url" in link) || link.url === undefined) continue;
    if (!sourceLink.safeParse(link).success) {
      error.value = `第 ${i + 1} 条地址请填写有效的 ${link.format === "socks5" ? "socks5:// 主机和端口" : "HTTPS 订阅链接"}`;
      return false;
    }
    if (seen.has(link.url)) {
      error.value = `第 ${i + 1} 条地址重复`;
      return false;
    }
    seen.add(link.url);
  }
  return true;
}
watch(addresses, resetForm);
watch(show, (open) => {
  if (!open) links.value = [];
});
if (!props.shared && useRoute().query.add === "1") {
  edit();
  void router.replace("/sources");
}

const scoped = computed(() =>
  props.model.sources.filter((source) => !props.shared || source.shared),
);
const counts = computed(() => ({
  all: scoped.value.length,
  enabled: scoped.value.filter((source) => source.enabled).length,
  disabled: scoped.value.filter((source) => !source.enabled).length,
  nodes: scoped.value.reduce((total, source) => total + source.count, 0),
  issues: scoped.value.filter(
    (source) => source.enabled && source.remote && source.status === "error",
  ).length,
}));
const list = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  return scoped.value.filter(
    (source) =>
      (!keyword || source.name.toLowerCase().includes(keyword)) &&
      (filter.value === "all" ||
        (filter.value === "enabled" ? source.enabled : !source.enabled)),
  );
});
const refreshable = computed(
  () =>
    scoped.value.filter(
      (source) => canManage(source) && source.remote && source.enabled,
    ).length,
);

function notify(text: string, kind: "success" | "error" | "info" = "success") {
  notice.value = { text, kind };
}
function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 GB";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / 1024 ** index;
  return (
    new Intl.NumberFormat("zh-CN", {
      maximumFractionDigits: value >= 100 ? 0 : 1,
    }).format(value) +
    " " +
    units[index]
  );
}
function usage(source: Source) {
  const quota = source.quota;
  if (!quota?.total) return null;
  return {
    used: formatBytes(quota.used),
    total: formatBytes(quota.total),
    percent: Math.min(100, Math.max(0, (quota.used / quota.total) * 100)),
    remaining: formatBytes(Math.max(0, quota.total - quota.used)),
  };
}
function expiry(source: Source) {
  if (!source.quota?.expire) return null;
  const date = new Date(source.quota.expire * 1000);
  const days = Math.ceil((date.getTime() - Date.now()) / 86400000);
  return {
    date: date.toLocaleDateString("zh-CN"),
    days,
    urgent: days <= 7,
  };
}
function checkedAt(value: string | null) {
  if (!value) return "等待首次同步";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function canManage(source: Source) {
  return props.shared || !source.shared;
}
function resetForm() {
  error.value = "";
  probe.value = undefined;
}
function edit(source?: Source) {
  editing.value = source;
  name.value = source?.name ?? "";
  code.value = source?.code ?? "";
  links.value =
    source?.formats.map((format, index) => ({
      format,
      index,
      url: "",
      key: ++linkKey,
    })) ?? [];
  if (!links.value.length) addLink();
  mode.value = source?.downloadMode ?? "direct-first";
  premium.value = source?.premium ?? false;
  limited.value = !!source?.grants;
  grants.value = [...(source?.grants ?? [])];
  resetForm();
  show.value = true;
}
function askDelete(source: Source) {
  deleting.value = source;
  error.value = "";
  confirm.value = true;
}
function toggleGrant(id: number) {
  grants.value = grants.value.includes(id)
    ? grants.value.filter((value) => value !== id)
    : [...grants.value, id];
}
async function mutate(
  path: string,
  data: unknown,
  method = "PUT",
  success = "已保存",
  key = path,
) {
  pending.value = key;
  error.value = "";
  try {
    await save.mutateAsync({ path, data, method });
    added.value = path === "sources" && method === "POST" && !props.shared;
    show.value = false;
    confirm.value = false;
    notify(success);
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : "请求失败";
    error.value = message;
    notify(message, "error");
  } finally {
    pending.value = "";
  }
}
async function preview() {
  if (pending.value || !validateLinks()) return;
  const submitted = addresses.value;
  pending.value = "probe";
  probe.value = undefined;
  try {
    const result = z
      .object({
        count: z.number(),
        types: z.array(z.string()),
        quota: z.object({ used: z.number(), total: z.number() }).nullable(),
      })
      .parse(
        await request("sources/probe", "POST", {
          links: submitted,
          downloadMode: mode.value,
          id: editing.value?.id,
          revision: editing.value?.revision,
        }),
      );
    if (submitted !== addresses.value) return;
    probe.value = {
      ok: true,
      text:
        `${result.count} 个节点 · ${result.types.join(" / ")}` +
        (result.quota?.total
          ? ` · 已用 ${(result.quota.used / 2 ** 30).toFixed(2)} / ${(result.quota.total / 2 ** 30).toFixed(2)} GiB`
          : ""),
    };
  } catch (failure) {
    if (submitted !== addresses.value) return;
    probe.value = {
      ok: false,
      text: failure instanceof Error ? failure.message : "配置解析失败",
    };
  } finally {
    pending.value = "";
  }
}
async function refreshAll() {
  syncingAll.value = true;
  notice.value = undefined;
  try {
    const result = z
      .object({ refreshed: z.number(), failed: z.number() })
      .parse(
        await save.mutateAsync({
          path: "sources/refresh-all",
          method: "POST",
          data: {},
        }),
      );
    notify(
      result.failed
        ? `已刷新 ${result.refreshed} 个订阅源，${result.failed} 个失败并保留原有节点`
        : `已刷新 ${result.refreshed} 个订阅源`,
      result.failed ? "error" : "success",
    );
  } catch (failure) {
    notify(
      failure instanceof Error ? failure.message : "批量刷新失败",
      "error",
    );
  } finally {
    syncingAll.value = false;
  }
}
function submit() {
  if (pending.value) return;
  const label = name.value.trim();
  if (!label) {
    error.value = "请输入订阅源名称";
    return;
  }
  const sourceCode = code.value.trim().toUpperCase();
  if (sourceCode && !/^[A-Z0-9]{1,8}$/.test(sourceCode)) {
    error.value = "来源编码须为 1 到 8 位大写字母或数字";
    return;
  }
  if (props.shared && limited.value && !grants.value.length) {
    error.value = "请至少选择一位可见成员";
    return;
  }
  const source = editing.value;
  if (!validateLinks()) return;
  const unchanged =
    source &&
    source.formats.length === addresses.value.length &&
    addresses.value.every(
      (link, i) => link.index === i && link.format === source.formats[i],
    );
  return mutate(
    source ? "sources/" + source.id : "sources",
    {
      name: label,
      ...(sourceCode ? { code: sourceCode } : {}),
      premium: premium.value,
      downloadMode: mode.value,
      shared: source ? undefined : props.shared,
      revision: source?.revision,
      links: unchanged ? undefined : addresses.value,
      grants: props.shared && limited.value ? grants.value : null,
    },
    source ? "PUT" : "POST",
    source ? "订阅源已更新" : "订阅源已添加",
  );
}
function toggleEnabled(source: Source, enabled: boolean) {
  return mutate(
    "sources/" + source.id,
    { enabled },
    "PUT",
    enabled ? "已启用 " + source.name : "已停用 " + source.name,
    "toggle-" + source.id,
  );
}
function subscribe(source: Source, enabled: boolean) {
  return mutate(
    "shared/" + source.id,
    { enabled },
    "PUT",
    enabled ? "已订阅 " + source.name : "已取消订阅 " + source.name,
    "toggle-" + source.id,
  );
}
function refresh(source: Source) {
  return mutate(
    "sources/" + source.id,
    {},
    "POST",
    source.name + " 已刷新",
    "refresh-" + source.id,
  );
}
function remove() {
  if (!deleting.value) return;
  return mutate(
    "sources/" + deleting.value.id,
    {},
    "DELETE",
    deleting.value.name + " 已移除",
    "delete-" + deleting.value.id,
  );
}
</script>

<template>
  <div class="pageStack">
    <div class="summaryGrid">
      <div class="summaryCard">
        <span class="summaryIcon"><Layers /></span>
        <div>
          <small>{{ shared ? "平台共享源" : "我的订阅源" }}</small><strong>{{
            counts.all
          }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon green"><CheckCircle2 /></span>
        <div>
          <small>正在启用</small><strong>{{ counts.enabled }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon purple"><Server /></span>
        <div>
          <small>可用节点</small><strong>{{ counts.nodes }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon orange"><AlertCircle /></span>
        <div>
          <small>同步异常</small><strong>{{ counts.issues }}</strong>
        </div>
      </div>
    </div>

    <p
      v-if="notice && !show && !confirm"
      class="notice"
      :class="notice.kind"
      role="status"
    >
      <CheckCircle2 v-if="notice.kind === 'success'" /><AlertCircle v-else />{{
        notice.text
      }}
      <RouterLink v-if="added && notice.kind === 'success'" to="/devices"
        >生成设备订阅 →</RouterLink
      >
    </p>

    <section>
      <div class="panelHead">
        <div>
          <h2>{{ shared ? "平台共享数据源" : "订阅源" }}</h2>
          <p>管理节点来源、同步状态、配额和个人订阅可见范围。</p>
        </div>
        <div class="panelActions">
          <button
            v-if="refreshable"
            class="uiBtn"
            :disabled="syncingAll || !!pending"
            @click="refreshAll"
          >
            <RefreshCw :class="{ spin: syncingAll }" />全部刷新
          </button>
          <button class="uiBtn primary" @click="edit()">
            <Plus />添加订阅源
          </button>
        </div>
      </div>
      <div class="toolbar">
        <div class="filterTabs" aria-label="启用状态">
          <button
            v-for="[value, label, count] in [
              ['all', '全部', counts.all],
              ['enabled', '已启用', counts.enabled],
              ['disabled', '已停用', counts.disabled],
            ] as const"
            :key="value"
            :class="{ active: filter === value }"
            @click="filter = value"
          >
            {{ label }}<small>{{ count }}</small>
          </button>
        </div>
        <label class="searchBox">
          <Search /><input
            v-model="search"
            type="search"
            placeholder="搜索订阅源"
          />
        </label>
      </div>

      <div v-if="list.length" class="sourceGrid">
        <article
          v-for="source in list"
          :key="source.id"
          class="sourceCard"
          :class="{ disabled: !source.enabled }"
        >
          <header class="sourceTop">
            <span class="sourceAvatar"><CloudDownload /></span>
            <div class="sourceIdentity">
              <div class="sourceNameLine">
                <h3>{{ source.name }}</h3>
                <span class="badge mono">{{ source.code }}</span>
                <span v-if="source.remote" class="badge">{{
                  modeLabels[source.downloadMode]
                }}</span>
                <span v-if="source.premium" class="badge purple">高级</span>
                <span v-else class="badge">标准</span>
              </div>
              <div class="sourceSubLine">
                <span>{{ source.shared ? "平台共享" : "私有" }}</span>
                <i></i>
                <span>{{ source.count }} 个节点</span>
                <span v-if="source.formats.length"
                  >{{ source.formats.length }} 条链接</span
                >
              </div>
            </div>
            <div v-if="canManage(source)" class="cardSwitch">
              <small>{{ source.enabled ? "已启用" : "已停用" }}</small>
              <SwitchRoot
                :aria-label="'启用 ' + source.name"
                :disabled="pending === 'toggle-' + source.id"
                :model-value="source.enabled"
                @update:model-value="toggleEnabled(source, $event)"
                ><SwitchThumb
              /></SwitchRoot>
            </div>
            <div v-else-if="source.enabled" class="cardSwitch">
              <small>{{ source.subscribed ? "已订阅" : "未订阅" }}</small>
              <SwitchRoot
                :aria-label="'订阅 ' + source.name"
                :disabled="pending === 'toggle-' + source.id"
                :model-value="source.subscribed"
                @update:model-value="subscribe(source, $event)"
                ><SwitchThumb
              /></SwitchRoot>
            </div>
            <span v-else class="badge">平台已停用</span>
          </header>

          <div class="sourceStatus">
            <span
              class="badge"
              :class="
                !source.enabled
                  ? 'red'
                  : source.remote && source.status === 'error'
                    ? 'orange'
                    : source.remote
                      ? 'green'
                      : 'blue'
              "
            >
              <AlertCircle
                v-if="
                  source.enabled && source.remote && source.status === 'error'
                "
              />
              <CheckCircle2 v-else-if="source.enabled && source.remote" />
              <CloudDownload v-else />
              {{
                !source.enabled
                  ? "已停用"
                  : source.remote && source.status === "error"
                    ? "同步失败，保留上次节点"
                    : source.remote
                      ? "同步正常"
                      : source.formats.length
                        ? "SOCKS5"
                        : "示例节点"
              }}
            </span>
            <small v-if="source.remote">
              {{ source.status === "error" ? "上次成功" : "最近同步" }}
              {{ checkedAt(source.checked) }}
            </small>
          </div>

          <div v-if="usage(source)" class="quotaBlock">
            <div class="quotaText">
              <span
                >流量已用 <b>{{ usage(source)?.used }}</b></span
              >
              <small
                >{{ usage(source)?.used }} / {{ usage(source)?.total }}</small
              >
            </div>
            <div class="quotaTrack">
              <i
                :class="{ high: (usage(source)?.percent ?? 0) >= 80 }"
                :style="{
                  width: Math.max(2, usage(source)?.percent ?? 0) + '%',
                }"
              ></i>
            </div>
            <div class="quotaFoot">
              <span>剩余 {{ usage(source)?.remaining }}</span>
              <span
                v-if="expiry(source)"
                :class="{ urgent: expiry(source)?.urgent }"
              >
                <b v-if="expiry(source)?.urgent">即将到期</b>
                {{ expiry(source)?.date }} 到期
              </span>
            </div>
          </div>

          <footer v-if="canManage(source)" class="sourceActions">
            <button
              v-if="source.remote"
              class="uiBtn soft"
              :disabled="!!pending"
              @click="refresh(source)"
            >
              <RefreshCw
                :class="{ spin: pending === 'refresh-' + source.id }"
              />刷新
            </button>
            <button
              class="uiBtn ghost"
              :disabled="!!pending"
              @click="edit(source)"
            >
              <Pencil />编辑
            </button>
            <button
              class="uiBtn ghost remove"
              :disabled="!!pending"
              @click="askDelete(source)"
            >
              <Trash2 />移除
            </button>
          </footer>
          <footer v-else class="sourceActions subscriberOnly">
            <small>由平台管理员维护内容与授权</small>
          </footer>
        </article>
      </div>
      <div v-else class="emptyState sourceEmpty">
        <Layers />
        <strong>{{ search ? "没有符合条件的订阅源" : "还没有订阅源" }}</strong>
        <p>
          {{
            search
              ? "换一个关键词，或调整上方启用状态筛选。"
              : "添加 HTTPS 订阅链接或 SOCKS5 代理链接。"
          }}
        </p>
        <button v-if="!search" class="uiBtn primary" @click="edit()">
          <Plus />添加订阅源
        </button>
      </div>
    </section>

    <Modal
      v-model="show"
      :title="editing ? '编辑订阅源' : '添加订阅源'"
      :description="
        editing
          ? '已保存的地址不会显示，留空保留原链接。'
          : '每条链接单独选择来源格式，最多添加 8 条。'
      "
      size="lg"
    >
      <form id="sourceForm" class="formStack" @submit.prevent="submit">
        <label class="field">
          <span>名称</span>
          <input
            v-model="name"
            required
            maxlength="64"
            placeholder="例如：公司出口"
            autocomplete="off"
          />
        </label>
        <label class="field">
          <span>来源编码 <small>可选，留空自动推断</small></span>
          <input
            v-model="code"
            maxlength="8"
            placeholder="例如：SD"
            autocomplete="off"
            spellcheck="false"
          />
          <small>节点显示名会清洗上游前缀后补上 [编码]。</small>
        </label>
        <div
          v-if="links.some((link) => link.format !== 'socks5')"
          class="field"
        >
          <span>订阅下载策略</span>
          <FieldSelect
            v-model="mode"
            label="订阅下载策略"
            :options="downloadMode.options"
            :labels="modeLabels"
          />
          <small>{{
            mode === "proxy-first"
              ? "代理连接失败时会尝试直连。"
              : mode === "direct-first"
                ? "直连失败时会尝试服务器配置的代理。"
                : mode === "proxy-only"
                  ? "代理不可用时保留原有节点，不尝试直连。"
                  : "只使用服务器直连，不经过代理。"
          }}</small>
        </div>
        <div class="sourceLinks">
          <div class="linkHeader">
            <strong>订阅地址</strong>
            <button
              type="button"
              class="addLink"
              :disabled="!!pending"
              @click="preview"
            >
              <RefreshCw v-if="pending === 'probe'" class="spin" /><CheckCircle2
                v-else
              />检查链接
            </button>
            <button
              type="button"
              class="addLink"
              :disabled="links.length >= 8"
              @click="addLink"
            >
              <Plus />添加地址
            </button>
          </div>
          <div class="linkRow" v-for="(link, i) in links" :key="link.key">
            <FieldSelect
              v-model="link.format"
              :label="`地址 ${i + 1} 的格式`"
              :options="sourceFormat.options"
              :labels="labels"
            />
            <input
              type="url"
              v-model="link.url"
              :aria-label="`订阅地址 ${i + 1}`"
              :required="link.index === undefined"
              autocomplete="off"
              spellcheck="false"
              :placeholder="
                link.index !== undefined
                  ? `已保存地址 ${link.index + 1} · 留空保留`
                  : link.format === 'socks5'
                    ? 'socks5://host:1080'
                    : 'https://example.com/subscribe'
              "
            />
            <button
              type="button"
              class="iconBtn"
              :aria-label="`移除地址 ${i + 1}`"
              :disabled="links.length === 1"
              @click="links.splice(i, 1)"
            >
              <Trash2 />
            </button>
          </div>
        </div>
        <p v-if="probe" class="notice" :class="probe.ok ? '' : 'error'">
          <CheckCircle2 v-if="probe.ok" /><AlertCircle v-else />{{ probe.text }}
        </p>
        <div class="tierRow">
          <button
            type="button"
            class="tierTag"
            :aria-pressed="premium"
            @click="premium = !premium"
          >
            <Check v-if="premium" /><Plus v-else />高级节点
          </button>
          <small>{{
            premium
              ? "已归入精选高级，不参与普通节点自动优选。"
              : "未选中时参与普通节点自动优选。"
          }}</small>
        </div>
        <div v-if="shared" class="settingRow">
          <div>
            <strong>仅指定成员可见</strong>
            <small>关闭时所有成员都可订阅该共享源。</small>
          </div>
          <SwitchRoot aria-label="仅指定成员可见" v-model="limited"
            ><SwitchThumb
          /></SwitchRoot>
        </div>
        <div v-if="shared && limited" class="memberPicker">
          <span>可见成员</span>
          <div>
            <button
              v-for="member in model.members"
              :key="member.id"
              type="button"
              class="memberOption"
              :class="{ selected: grants.includes(member.id) }"
              @click="toggleGrant(member.id)"
            >
              <span class="checkVisual"
                ><Check v-if="grants.includes(member.id)"
              /></span>
              {{ member.username }}
            </button>
          </div>
        </div>
        <p v-if="error" class="notice error" role="alert">
          <AlertCircle />{{ error }}
        </p>
      </form>
      <template #footer>
        <button type="button" class="uiBtn" @click="show = false">取消</button>
        <button class="uiBtn primary" form="sourceForm" :disabled="!!pending">
          <RefreshCw v-if="pending === 'sources'" class="spin" />{{
            editing ? "保存更改" : "添加订阅源"
          }}
        </button>
      </template>
    </Modal>

    <Modal
      v-model="confirm"
      title="移除订阅源？"
      :description="
        '移除「' + (deleting?.name ?? '') + '」后将不再下发其中的节点。'
      "
      size="sm"
    >
      <p class="notice error">
        <AlertCircle />节点配置会从订阅中移除，历史记录仍保留在数据库。
      </p>
      <p v-if="error" role="alert">{{ error }}</p>
      <template #footer>
        <button type="button" class="uiBtn" @click="confirm = false">
          保留
        </button>
        <button class="uiBtn danger" :disabled="!!pending" @click="remove">
          <Trash2 />确认移除
        </button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.panelActions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.sourceGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  margin-top: 18px;
}
.sourceCard {
  display: flex;
  flex-direction: column;
  gap: 15px;
  min-width: 0;
  padding: 18px;
  border: 1px solid var(--edge);
  border-radius: var(--radius-md);
  background: var(--paper);
  box-shadow: none;
  transition:
    border-color 0.16s,
    box-shadow 0.16s,
    transform 0.16s;
}
.sourceCard:hover {
  border-color: var(--accent);
  box-shadow: none;
}
.sourceCard.disabled {
  opacity: 0.68;
}
.sourceTop {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  margin: 0;
}
.sourceAvatar {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--edge);
  color: var(--accent);
}
.sourceAvatar svg {
  width: 19px;
  height: 19px;
}
.sourceIdentity {
  flex: 1;
  min-width: 0;
}
.sourceNameLine {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.sourceNameLine h3 {
  margin: 0;
  overflow: hidden;
  color: var(--ink);
  font-size: 14px;
  font-weight: 670;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sourceSubLine {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
  color: var(--muted);
  font-size: 11px;
}
.sourceSubLine i {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.55;
}
.cardSwitch {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
.cardSwitch small {
  font-size: 11px;
  white-space: nowrap;
}
.sourceStatus {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 9px;
  flex-wrap: wrap;
  padding: 0;
}
.sourceStatus > small {
  font: 11px var(--font-mono);
}
/* 状态：圆点 + 文字，去掉灰底子卡片 / Status as dot + text, no gray sub-card */
.sourceStatus .badge {
  padding: 0;
  gap: 7px;
  background: transparent;
  font-size: 12px;
}
.sourceStatus .badge svg {
  display: none;
}
.sourceStatus .badge::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.quotaBlock {
  display: grid;
  gap: 7px;
}
.quotaText,
.quotaFoot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--muted);
}
.quotaText b {
  color: var(--ink);
  font-weight: 620;
}
.quotaTrack {
  height: 6px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--surface-hover);
}
.quotaTrack i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--ink);
  transition: width 0.3s ease;
}
.quotaTrack i.high {
  background: var(--accent);
}
.quotaFoot .urgent {
  color: var(--accent);
}
.quotaFoot .urgent b {
  margin-right: 4px;
  font-weight: 650;
}
.sourceActions {
  display: flex;
  align-items: center;
  gap: 3px;
  padding-top: 11px;
  border-top: 1px solid var(--edge);
  margin-top: auto;
}
.sourceActions .remove {
  margin-left: auto;
  color: var(--bad);
}
.sourceActions.subscriberOnly {
  padding-top: 9px;
}
.sourceActions.subscriberOnly small {
  font-size: 11px;
}
.sourceEmpty {
  margin-top: 18px;
}
#sourceForm {
  margin: 0;
  grid-template-columns: minmax(0, 1fr);
}
.sourceLinks {
  display: grid;
  gap: 10px;
  grid-template-columns: minmax(0, 1fr);
}
.linkHeader,
.tierRow,
.tierTag,
.addLink {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.linkHeader {
  gap: 12px;
  flex-wrap: wrap;
}
.linkHeader strong {
  margin-right: auto;
}
.addLink {
  color: var(--accent);
  font-weight: 600;
  min-height: 30px;
}
.addLink:hover {
  text-decoration: underline;
}
.linkRow {
  display: grid;
  grid-template-columns: 130px minmax(0, 1fr) 32px;
  align-items: center;
  gap: 8px;
}
.linkRow input {
  min-width: 0;
}
.linkRow :deep(.fieldSelect) {
  width: 100%;
  justify-content: space-between;
}
.linkRow button:disabled,
.addLink:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.tierRow {
  gap: 12px;
  flex-wrap: wrap;
}
.tierTag {
  border: 1px solid var(--edge);
  border-radius: var(--radius-xs);
  background: var(--bg);
  padding: 7px 12px;
  color: var(--muted);
  font-weight: 600;
}
.tierTag:hover {
  border-color: var(--accent);
}
.tierTag[aria-pressed="true"] {
  color: var(--accent);
  border-color: var(--accent);
  background: var(--tint);
}
.tierTag svg,
.addLink svg {
  width: 15px;
  height: 15px;
}
@media (max-width: 560px) {
  .linkRow {
    grid-template-columns: minmax(0, 1fr) 32px;
  }
  .linkRow input {
    grid-row: 2;
    grid-column: 1/-1;
  }
  .linkRow + .linkRow {
    border-top: 1px solid var(--edge);
    padding-top: 10px;
  }
}
.settingRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-height: 58px;
  padding: 10px 12px;
  border: 1px solid var(--edge);
  border-radius: 11px;
  background: var(--bg);
}
.settingRow strong {
  display: block;
  font-size: 12px;
  font-weight: 620;
}
.settingRow small {
  display: block;
  margin-top: 3px;
  font-size: 11px;
  line-height: 1.45;
}
.memberPicker {
  display: grid;
  gap: 8px;
  font-size: 12px;
  font-weight: 620;
}
.memberPicker > div {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}
.memberOption {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border: 1px solid var(--edge);
  border-radius: 9px;
  background: var(--bg);
  color: var(--muted);
  font-size: 12px;
}
.memberOption.selected {
  border-color: var(--accent);
  background: var(--tint);
  color: var(--accent);
}
.checkVisual {
  display: grid;
  place-items: center;
  width: 15px;
  height: 15px;
  border: 1px solid var(--edge);
  border-radius: 4px;
  background: var(--paper);
}
.memberOption.selected .checkVisual {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}
.checkVisual svg {
  width: 11px;
  height: 11px;
}
@media (max-width: 980px) {
  .sourceGrid {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 520px) {
  .sourceTop {
    align-items: flex-start;
  }
  .cardSwitch {
    flex-direction: column;
    align-items: flex-end;
    gap: 5px;
  }
  .sourceNameLine {
    flex-wrap: wrap;
  }
  .sourceActions {
    flex-wrap: wrap;
  }
}
/* 列表视图：每个订阅源一行，列对齐；窄屏回落为堆叠
   List view: one row per source with aligned columns; stacks on narrow screens */
.sourceGrid {
  display: block;
  overflow: hidden;
  border: 1px solid var(--edge);
  border-radius: var(--radius-md);
}
.sourceCard {
  display: grid;
  grid-template-columns: minmax(250px, 1.5fr) minmax(150px, 1fr) minmax(
      150px,
      1fr
    ) auto;
  align-items: center;
  column-gap: 24px;
  row-gap: 0;
  padding: 14px 18px;
  border: 0;
  border-bottom: 1px solid var(--edge-soft);
  border-radius: 0;
}
.sourceCard:last-child {
  border-bottom: 0;
}
.sourceCard:hover {
  background: var(--surface-subtle);
}
.sourceCard > .sourceTop {
  grid-column: 1;
}
.sourceCard > .sourceStatus {
  grid-column: 2;
  display: grid;
  gap: 3px;
}
.sourceCard > .quotaBlock {
  grid-column: 3;
}
.sourceCard > .sourceActions {
  position: static;
  grid-column: 4;
  grid-row: 1;
  margin: 0;
  padding: 0;
  border: 0;
  justify-content: flex-end;
}
.sourceCard > .sourceActions.subscriberOnly {
  grid-column: 3 / 5;
  justify-content: flex-end;
}
@media (max-width: 1100px) {
  .sourceCard {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 12px;
  }
  .sourceCard > * {
    grid-column: 1 !important;
    grid-row: auto !important;
  }
  .sourceCard > .sourceActions {
    justify-content: flex-start;
  }
}
</style>
