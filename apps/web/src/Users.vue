<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { z } from "zod";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Search,
  ShieldCheck,
  UserRoundCheck,
  UserRoundX,
  Users,
} from "@lucide/vue";
import type { Workspace } from "@egress/contracts";
import Modal from "@egress/ui/Modal.vue";
import Security from "./Security.vue";
import { request, useSave } from "./state";

type Member = Workspace["members"][number];
type Filter = "all" | "active" | "disabled";
const props = defineProps<{ model: Workspace }>();
const save = useSave();
const filter = ref<Filter>("all"),
  search = ref("");
const addOpen = ref(false),
  manageOpen = ref(false),
  confirmOpen = ref(false);
const selected = ref(0);
const username = ref(""),
  initial = ref(""),
  showPassword = ref(false);
const generatedOpen = ref(false),
  generatedCredential = ref({ username: "", password: "" }),
  generatedCopied = ref(false),
  tokenCopied = ref(0);
const formError = ref("");
const renameOpen = ref(false);
const loginName = ref("");
type Ticket = {
  id: number;
  expires: string;
  used: string | null;
  revoked: boolean;
  issuer: string;
};
const tickets = ref<Ticket[]>([]);
const ticketOpen = ref(false),
  ticketBusy = ref(false),
  ticketUrl = ref(""),
  copied = ref(false);
watch(ticketOpen, (open) => {
  if (!open) ticketUrl.value = "";
});
function openTickets(member: Member) {
  selected.value = member.id;
  tickets.value = [];
  ticketOpen.value = true;
  void manageTickets("GET");
}
async function manageTickets(method: "GET" | "POST" | "DELETE", id?: number) {
  const path = `admin/users/${selected.value}/tickets`;
  ticketBusy.value = true;
  formError.value = "";
  copied.value = false;
  ticketUrl.value = "";
  try {
    if (method === "POST") {
      const result = (await request(path, method)) as { url: string };
      if (ticketOpen.value) ticketUrl.value = result.url;
    } else if (method === "DELETE") await request(`${path}/${id}`, method);
    tickets.value = (await request(path)) as Ticket[];
  } catch (error) {
    formError.value = error instanceof Error ? error.message : "请求失败";
  } finally {
    ticketBusy.value = false;
  }
}
async function copyTicket() {
  try {
    await navigator.clipboard.writeText(ticketUrl.value);
    copied.value = true;
  } catch {
    formError.value = "请选中链接手动复制";
  }
}
function openRename(member: Member) {
  selected.value = member.id;
  loginName.value = member.username;
  formError.value = "";
  renameOpen.value = true;
}
async function renameLogin() {
  formError.value = "";
  try {
    await save.mutateAsync({
      path: `admin/users/${selected.value}/username`,
      data: { username: loginName.value },
    });
    renameOpen.value = false;
  } catch (error) {
    formError.value = error instanceof Error ? error.message : "修改失败";
  }
}
const disabling = ref<Member>();
const notice = ref<{ kind: "success" | "error"; text: string }>();
const counts = computed(() => ({
  all: props.model.members.length,
  active: props.model.members.filter((member) => member.active).length,
  disabled: props.model.members.filter((member) => !member.active).length,
  admins: props.model.members.filter((member) => member.role === "admin")
    .length,
}));
const members = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  return props.model.members.filter(
    (member) =>
      (!keyword || member.username.toLowerCase().includes(keyword)) &&
      (filter.value === "all" ||
        (filter.value === "active" ? member.active : !member.active)),
  );
});
const selectedMember = computed(() =>
  props.model.members.find((member) => member.id === selected.value),
);
function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value.slice(0, 10)
    : date.toLocaleDateString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
}
function openAdd() {
  username.value = "";
  initial.value = "";
  showPassword.value = false;
  formError.value = "";
  addOpen.value = true;
}
function randomPassword() {
  const alphabet = "abcdefghijkmnopqrstuvwxyz23456789!@#%&*+-=._";
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join(
    "",
  );
}
function generateInitialPassword() {
  initial.value = randomPassword();
  showPassword.value = true;
  formError.value = "";
}
async function addMember() {
  formError.value = "";
  const name = username.value.trim().toLowerCase();
  if (!/^[a-z0-9_-]{3,32}$/.test(name)) {
    formError.value = "用户名需为 3 至 32 位小写字母、数字、下划线或连字符。";
    return;
  }
  if (initial.value && initial.value.length < 12) {
    formError.value = "初始密码至少需要 12 个字符。";
    return;
  }
  try {
    const result = z.object({ initialPassword: z.string().optional() }).parse(
      await save.mutateAsync({
        path: "admin/users",
        method: "POST",
        data: {
          username: name,
          password: initial.value || undefined,
        },
      }),
    );
    addOpen.value = false;
    generatedCredential.value = {
      username: name,
      password: result.initialPassword ?? initial.value,
    };
    generatedOpen.value = true;
    notice.value = { kind: "success", text: `成员 ${name} 已添加。` };
  } catch (failure) {
    formError.value =
      failure instanceof Error ? failure.message : "添加成员失败";
  }
}
async function copyGenerated() {
  await navigator.clipboard.writeText(generatedCredential.value.password);
  generatedCopied.value = true;
  window.setTimeout(() => (generatedCopied.value = false), 1800);
}
async function copyMemberToken(member: Member) {
  try {
    const { token, origin } = z
      .object({ token: z.string(), origin: z.string().optional() })
      .parse(await request("admin/users/" + member.id + "/token"));
    await navigator.clipboard.writeText(
      new URL("/c/" + encodeURIComponent(token), origin ?? location.origin)
        .href,
    );
    tokenCopied.value = member.id;
    notice.value = {
      kind: "success",
      text:
        `已复制 ${member.username} 的订阅链接。` +
        (!origin && location.hostname === "127.0.0.1"
          ? "当前仅限本机，请在设备订阅中开启跨设备分享。"
          : ""),
    };
    window.setTimeout(() => {
      if (tokenCopied.value === member.id) tokenCopied.value = 0;
    }, 1800);
  } catch (failure) {
    notice.value = {
      kind: "error",
      text: failure instanceof Error ? failure.message : "复制令牌失败",
    };
  }
}
function openSecurity(member: Member) {
  selected.value = member.id;
  manageOpen.value = true;
}
function askToggle(member: Member) {
  if (member.active) {
    disabling.value = member;
    confirmOpen.value = true;
  } else {
    setEnabled(member, true);
  }
}
async function setEnabled(member: Member, enabled: boolean) {
  notice.value = undefined;
  try {
    await save.mutateAsync({
      path: "admin/users/" + member.id,
      method: "PUT",
      data: { enabled },
    });
    confirmOpen.value = false;
    notice.value = {
      kind: "success",
      text: enabled
        ? `已重新启用 ${member.username}。`
        : `已禁用 ${member.username}，登录会话已撤销。`,
    };
  } catch (failure) {
    confirmOpen.value = false;
    notice.value = {
      kind: "error",
      text:
        failure instanceof Error ? failure.message : "操作失败，请稍后重试。",
    };
  }
}
</script>

<template>
  <div class="pageStack">
    <p class="notice info">
      为他人创建成员后，在共享数据源中授权，再复制该成员的订阅链接。不要分享管理员令牌。
    </p>
    <div class="summaryGrid">
      <div class="summaryCard">
        <span class="summaryIcon"><Users /></span>
        <div>
          <small>全部成员</small><strong>{{ counts.all }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon green"><UserRoundCheck /></span>
        <div>
          <small>已启用</small><strong>{{ counts.active }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon purple"><ShieldCheck /></span>
        <div>
          <small>管理员</small><strong>{{ counts.admins }}</strong>
        </div>
      </div>
      <div class="summaryCard">
        <span class="summaryIcon orange"><UserRoundX /></span>
        <div>
          <small>已禁用</small><strong>{{ counts.disabled }}</strong>
        </div>
      </div>
    </div>

    <p
      v-if="notice"
      class="notice"
      :class="notice.kind === 'error' ? 'error' : ''"
      role="status"
    >
      <AlertCircle v-if="notice.kind === 'error'" /><CheckCircle2 v-else />{{
        notice.text
      }}
    </p>

    <section>
      <div class="panelHead">
        <div>
          <div class="panelTitleRow">
            <h2>成员与权限</h2>
            <span class="countPill">{{ model.members.length }}</span>
          </div>
          <p>管理登录权限、密码重置与每个成员的个人订阅入口。</p>
        </div>
        <button class="uiBtn primary" @click="openAdd"><Plus />添加成员</button>
      </div>

      <div class="toolbar">
        <div class="filterTabs" aria-label="成员状态">
          <button
            v-for="[value, label, count] in [
              ['all', '全部', counts.all],
              ['active', '已启用', counts.active],
              ['disabled', '已禁用', counts.disabled],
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
            placeholder="搜索用户名"
          />
        </label>
      </div>

      <div v-if="members.length" class="memberTableWrap">
        <table class="memberTable">
          <thead>
            <tr>
              <th>成员</th>
              <th>角色</th>
              <th>登录状态</th>
              <th>订阅令牌</th>
              <th>注册日期</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="member in members"
              :key="member.id"
              :class="{ inactive: !member.active }"
            >
              <td>
                <div class="memberIdentity">
                  <span class="avatar" :class="'tone-' + (member.id % 4)">{{
                    member.username[0]?.toUpperCase()
                  }}</span>
                  <div>
                    <strong>{{ member.username }}</strong>
                    <small
                      >#{{ member.id }} ·
                      {{
                        member.role === "admin" ? "平台管理员" : "普通成员"
                      }}</small
                    >
                  </div>
                </div>
              </td>
              <td>
                <span
                  class="badge"
                  :class="member.role === 'admin' ? 'purple' : ''"
                >
                  <ShieldCheck v-if="member.role === 'admin'" />{{
                    member.role === "admin" ? "管理员" : "普通成员"
                  }}
                </span>
              </td>
              <td>
                <span class="badge" :class="member.active ? 'green' : 'red'">
                  <CheckCircle2 v-if="member.active" /><Ban v-else />{{
                    member.active ? "已启用" : "已禁用"
                  }}
                </span>
              </td>
              <td>
                <div class="tokenCell">
                  <code>•••• {{ member.tokenSuffix }}</code>
                  <button
                    class="iconBtn"
                    :aria-label="'复制 ' + member.username + ' 的订阅链接'"
                    :title="
                      tokenCopied === member.id ? '已复制' : '复制成员订阅链接'
                    "
                    @click="copyMemberToken(member)"
                  >
                    <CheckCircle2 v-if="tokenCopied === member.id" /><Copy
                      v-else
                    />
                  </button>
                </div>
              </td>
              <td class="dateCell">{{ formatDate(member.created) }}</td>
              <td>
                <div class="memberActions">
                  <button
                    v-if="member.active"
                    class="uiBtn compact"
                    :disabled="ticketBusy"
                    @click="openTickets(member)"
                  >
                    临时登录
                  </button>
                  <button class="uiBtn compact" @click="openRename(member)">
                    修改登录名
                  </button>
                  <span v-if="member.id === model.me.id" class="currentAccount">
                    <ShieldCheck />当前账号
                  </span>
                  <template v-else>
                    <button
                      class="uiBtn soft compact"
                      @click="openSecurity(member)"
                    >
                      <KeyRound />安全设置
                    </button>
                    <button
                      class="uiBtn compact"
                      :class="{ danger: member.active }"
                      :disabled="save.isPending.value"
                      @click="askToggle(member)"
                    >
                      <Ban v-if="member.active" /><CheckCircle2 v-else />{{
                        member.active ? "禁用" : "启用"
                      }}
                    </button>
                  </template>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <footer class="tableFoot">
          显示 {{ members.length }} / {{ model.members.length }} 位成员
        </footer>
      </div>
      <div v-else class="emptyState memberEmpty">
        <Users /><strong>没有符合条件的成员</strong>
        <p>调整用户名关键词或登录状态筛选后再试。</p>
      </div>
    </section>

    <Modal
      v-model="addOpen"
      title="添加成员"
      description="创建一个可登录的本地成员账号，默认启用并拥有独立订阅令牌。"
      size="md"
    >
      <form id="addMemberForm" class="formStack" @submit.prevent="addMember">
        <label class="field">
          <span>登录用户名</span>
          <input
            v-model="username"
            required
            maxlength="32"
            pattern="[a-z0-9_\-]{3,32}"
            autocomplete="off"
            placeholder="例如：alice"
            @input="formError = ''"
          />
          <small class="hint"
            >3 至 32 位，仅支持小写字母、数字、下划线和连字符。</small
          >
        </label>
        <label class="field">
          <span>初始密码 <small>留空自动生成</small></span>
          <span class="passwordWrap">
            <input
              v-model="initial"
              :type="showPassword ? 'text' : 'password'"
              minlength="12"
              maxlength="256"
              autocomplete="new-password"
              placeholder="至少 12 个字符，或留空自动生成"
              @input="formError = ''"
            />
            <button
              type="button"
              class="iconBtn"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" /><Eye v-else />
            </button>
          </span>
          <button
            type="button"
            class="uiBtn ghost compact generatePassword"
            @click="generateInitialPassword"
          >
            <KeyRound />生成随机密码
          </button>
          <small class="hint">成员可在登录后通过账号安全修改密码。</small>
        </label>
        <p v-if="formError" class="notice error" role="alert">
          <AlertCircle />{{ formError }}
        </p>
      </form>
      <template #footer>
        <button type="button" class="uiBtn" @click="addOpen = false">
          取消
        </button>
        <button
          class="uiBtn primary"
          form="addMemberForm"
          :disabled="save.isPending.value"
        >
          <Plus />添加成员
        </button>
      </template>
    </Modal>

    <Modal
      v-model="generatedOpen"
      title="保存初始登录凭据"
      description="密码只在创建后显示一次。关闭弹窗前请妥善保存。"
      size="sm"
    >
      <div class="generatedCredential">
        <p class="notice">
          <AlertCircle />请通过可信渠道把初始密码交给该成员。
        </p>
        <div>
          <span>用户名</span><code>{{ generatedCredential.username }}</code>
        </div>
        <div>
          <span>初始密码</span><code>{{ generatedCredential.password }}</code>
        </div>
        <button class="uiBtn primary" @click="copyGenerated">
          <CheckCircle2 v-if="generatedCopied" /><Copy v-else />{{
            generatedCopied ? "已复制" : "复制初始凭据"
          }}
        </button>
      </div>
      <template #footer>
        <button class="uiBtn primary" @click="generatedOpen = false">
          我已保存
        </button>
      </template>
    </Modal>

    <Modal
      v-model="ticketOpen"
      title="临时登录链接"
      :description="`持有链接的人可以登录 ${selectedMember?.username}。链接仅显示一次，5 分钟内可用一次。`"
    >
      <div class="formStack">
        <label v-if="ticketUrl" class="field">
          <span>请仅发送给账号本人</span>
          <input
            readonly
            :value="ticketUrl"
            @focus="($event.target as HTMLInputElement).select()"
          />
        </label>
        <p v-if="formError" class="notice error" role="alert">
          {{ formError }}
        </p>
        <div v-for="item in tickets" :key="item.id" class="ticketRow">
          <span
            >#{{ item.id }} · 管理员 #{{ item.issuer }} ·
            {{ new Date(item.expires).toLocaleString() }} 到期</span
          >
          <span v-if="item.used">已使用</span>
          <span v-else-if="item.revoked">已撤销</span>
          <span v-else-if="Date.parse(item.expires) <= Date.now()">已过期</span>
          <button
            v-else
            class="uiBtn compact"
            :disabled="ticketBusy"
            @click="manageTickets('DELETE', item.id)"
          >
            撤销
          </button>
        </div>
      </div>
      <template #footer>
        <button class="uiBtn" @click="ticketOpen = false">关闭</button>
        <button v-if="ticketUrl" class="uiBtn primary" @click="copyTicket">
          {{ copied ? "已复制" : "复制链接" }}
        </button>
        <button
          v-else
          class="uiBtn primary"
          :disabled="ticketBusy"
          @click="manageTickets('POST')"
        >
          生成临时链接
        </button>
      </template>
    </Modal>
    <Modal
      v-model="renameOpen"
      title="修改登录用户名"
      size="sm"
      :description="`账号 ${selectedMember?.username} 保存后需使用新用户名登录，显示别名不变。`"
    >
      <form class="formStack" id="renameLogin" @submit.prevent="renameLogin">
        <label class="field">
          <span>登录用户名</span>
          <input
            v-model.trim="loginName"
            required
            maxlength="32"
            pattern="[a-z0-9_\-]{3,32}"
            autocomplete="off"
            @input="formError = ''"
          />
          <small>3 至 32 位小写字母、数字、下划线或短横线。</small>
        </label>
        <p v-if="formError" class="notice error" role="alert">
          {{ formError }}
        </p>
      </form>
      <template #footer>
        <button class="uiBtn" @click="renameOpen = false">取消</button>
        <button
          class="uiBtn primary"
          form="renameLogin"
          :disabled="
            save.isPending.value ||
            !loginName ||
            loginName === selectedMember?.username
          "
        >
          保存修改
        </button>
      </template>
    </Modal>
    <Modal
      v-model="manageOpen"
      title="成员安全设置"
      :description="
        selectedMember ? selectedMember.username + ' · 重置登录凭据' : ''
      "
      size="lg"
    >
      <Security v-if="selected" :key="selected" :id="selected" admin />
    </Modal>

    <Modal
      v-model="confirmOpen"
      title="禁用成员？"
      :description="
        '禁用 ' +
        (disabling?.username ?? '') +
        ' 后，其登录会话和 API 密钥会立即撤销。'
      "
      size="sm"
    >
      <p class="notice error">
        <AlertCircle />该成员的个人订阅链接也会停止下发，重新启用后可继续使用原链接。
      </p>
      <template #footer>
        <button type="button" class="uiBtn" @click="confirmOpen = false">
          取消
        </button>
        <button
          class="uiBtn danger"
          :disabled="save.isPending.value"
          @click="disabling && setEnabled(disabling, false)"
        >
          <Ban />确认禁用
        </button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.memberTableWrap {
  margin-top: 18px;
  overflow: auto;
  border: 1px solid var(--edge);
  border-radius: 13px;
}
.memberTable {
  width: 100%;
  border-collapse: collapse;
  white-space: nowrap;
}
.memberTable th {
  padding: 11px 14px;
  background: var(--bg);
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
  text-align: left;
}
.memberTable td {
  padding: 13px 14px;
  border-top: 1px solid var(--edge);
  background: var(--paper);
  font-size: 12px;
  vertical-align: middle;
}
.memberTable tr.inactive td {
  background: color-mix(in srgb, var(--bg) 60%, var(--paper));
}
.memberTable tr.inactive .memberIdentity {
  opacity: 0.65;
}
.memberIdentity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 150px;
}
.avatar {
  display: grid;
  flex: none;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--tint);
  color: var(--accent);
  font-size: 12px;
  font-weight: 700;
}
.avatar.tone-1 {
  background: #e8f1ff;
  color: #2e65c7;
}
.avatar.tone-2 {
  background: #eee7ff;
  color: #6533ae;
}
.avatar.tone-3 {
  background: #e2f6ed;
  color: #087153;
}
:global(.dark) .avatar.tone-1 {
  background: #233957;
  color: #a9ccff;
}
:global(.dark) .avatar.tone-2 {
  background: #3b2859;
  color: #d5b5ff;
}
:global(.dark) .avatar.tone-3 {
  background: #153c32;
  color: #8de1c0;
}
.memberIdentity > div {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.memberIdentity strong {
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
}
.memberIdentity small {
  color: var(--muted);
  font-size: 10px;
}
.dateCell {
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.tokenCell {
  display: flex;
  align-items: center;
  gap: 3px;
}
.tokenCell code {
  color: var(--muted);
  font:
    500 11px "SFMono-Regular",
    Consolas,
    monospace;
}
.tokenCell .iconBtn {
  width: 28px;
  height: 28px;
}
.tokenCell .iconBtn svg {
  width: 14px;
  height: 14px;
}
.ticketRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}
.memberActions {
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}
.uiBtn.compact {
  min-height: 31px;
  padding: 6px 9px;
  font-size: 11px;
}
.currentAccount {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--muted);
  font-size: 11px;
  font-weight: 550;
}
.currentAccount svg {
  width: 13px;
  height: 13px;
}
.tableFoot {
  padding: 10px 14px;
  border-top: 1px solid var(--edge);
  background: var(--bg);
  color: var(--muted);
  font-size: 11px;
}
.memberEmpty {
  margin-top: 18px;
}
.passwordWrap {
  position: relative;
  display: block;
}
.passwordWrap input {
  padding-right: 43px !important;
}
.passwordWrap .iconBtn {
  position: absolute;
  top: 3px;
  right: 3px;
}
.generatePassword {
  justify-self: start;
  margin-top: -2px;
}
.generatedCredential {
  display: grid;
  gap: 11px;
}
.generatedCredential .notice {
  margin: 0;
}
.generatedCredential > div {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr);
  align-items: center;
  gap: 9px;
  padding: 9px 11px;
  border: 1px solid var(--edge);
  border-radius: 10px;
  background: var(--bg);
  font-size: 11px;
}
.generatedCredential span {
  color: var(--muted);
}
.generatedCredential code {
  overflow-wrap: anywhere;
  color: var(--ink);
  font:
    600 12px "SFMono-Regular",
    Consolas,
    monospace;
  user-select: all;
}
.generatedCredential > .uiBtn {
  justify-self: start;
}
@media (max-width: 760px) {
  .memberTable th:nth-child(5),
  .memberTable td:nth-child(5) {
    display: none;
  }
}
</style>
