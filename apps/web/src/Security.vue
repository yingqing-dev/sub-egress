<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useQuery } from "@tanstack/vue-query";
import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { z } from "zod";
import LinkedIdentities from "./LinkedIdentities.vue";

import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  Globe2,
  KeyRound,
  LockKeyhole,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserRound,
} from "@lucide/vue";
import { security } from "@egress/contracts";
import Modal from "@egress/ui/Modal.vue";
import PersonalProfile from "./PersonalProfile.vue";
import { passkeyError, request, securityTabs, useOptions } from "./state";

type SecurityKey = z.infer<typeof security>["keys"][number];
type BusyAction =
  "" | "password" | "clear-password" | "api" | "passkey" | "remove" | "rotate";
const props = defineProps<{ id: number; admin?: boolean }>();
const route = useRoute();
const tab = computed(() => route.path.split("/").at(-1));
const { data: options, isPending: optionsPending } = useOptions();
const endpoint = "security/" + props.id;
const { data, refetch, error } = useQuery({
  queryKey: ["security", props.id],
  enabled: computed(() => !!props.admin || tab.value !== "profile"),
  queryFn: async () => security.parse(await request(endpoint)),
});
const oldPassword = ref(""),
  verifyByKey = ref(false),
  clearOpen = ref(false),
  password = ref(""),
  confirmPassword = ref(""),
  showPasswords = ref(false),
  credentialName = ref(""),
  days = ref(30),
  secret = ref(""),
  secretOpen = ref(false),
  secretCopied = ref(false),
  apiOpen = ref(false),
  editingApi = ref<SecurityKey>(),
  passkeyOpen = ref(false),
  status = ref(""),
  statusKind = ref<"success" | "error">("success"),
  busy = ref(false),
  busyAction = ref<BusyAction>(""),
  confirm = ref(false),
  removeId = ref(0);
const keys = computed<SecurityKey[]>(() => {
  const all = data.value?.keys ?? [];
  if (props.admin) return all;
  return all.filter(
    (key) =>
      (
        ({
          api: "tokens",
          oidc: "oauth",
          github: "oauth",
          passkey: "passkeys",
        }) as Record<string, string>
      )[key.kind] === tab.value,
  );
});
const apiKeys = computed(() => keys.value.filter((key) => key.kind === "api"));
const removingApi = computed(() =>
  apiKeys.value.find((key) => key.id === removeId.value),
);
const passkeys = computed(() =>
  keys.value.filter((key) => key.kind === "passkey"),
);
const hasPasskey = computed(
  () =>
    !props.admin && !!data.value?.keys.some((key) => key.kind === "passkey"),
);
const useKey = computed(
  () => hasPasskey.value && (verifyByKey.value || !data.value?.password),
);
async function verifyPasswordAction(action: "password" | "clear-password") {
  const path = `auth/passkey/${action}`;
  const next = action === "password" ? password.value : undefined;
  const optionsJSON = (await request(`${path}/start`, "POST")) as Parameters<
    typeof startAuthentication
  >[0]["optionsJSON"];
  const response = await startAuthentication({ optionsJSON });
  await request(`${path}/finish`, "POST", { response, password: next });
}
const oauthAvailable = computed(
  () => !!options.value?.oidc || !!options.value?.github,
);
watch(secretOpen, (open) => {
  if (!open) {
    secret.value = "";
    secretCopied.value = false;
  }
});
function tabIcon(slug: string) {
  return (
    (
      {
        profile: UserRound,
        tokens: KeyRound,
        password: LockKeyhole,
        passkeys: Fingerprint,
        oauth: Globe2,
      } as Record<string, typeof KeyRound>
    )[slug] ?? ShieldCheck
  );
}
function keyLabel(kind: string) {
  return (
    (
      {
        api: "API 密钥",
        passkey: "通行密钥",
        oidc: "SSO 身份",
        github: "GitHub 身份",
      } as Record<string, string>
    )[kind] ?? kind
  );
}
function formatDate(value: string | null) {
  if (!value) return "";
  return new Date(value).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}
function isExpired(value: string | null) {
  return !!value && new Date(value).getTime() <= Date.now();
}
function setStatus(text: string, kind: "success" | "error" = "success") {
  status.value = text;
  statusKind.value = kind;
}
function generatePassword() {
  const alphabet = "abcdefghijkmnopqrstuvwxyz23456789!@#%&*+-=._";
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const value = Array.from(
    bytes,
    (byte) => alphabet[byte % alphabet.length],
  ).join("");
  password.value = value;
  confirmPassword.value = value;
  showPasswords.value = true;
  setStatus("已生成随机密码，保存后才会生效。");
}
function openApiDialog(key?: SecurityKey) {
  editingApi.value = key;
  credentialName.value = key?.name ?? "";
  days.value = 30;
  status.value = "";
  apiOpen.value = true;
}
function openPasskeyDialog() {
  credentialName.value = "";
  status.value = "";
  passkeyOpen.value = true;
}
function askRevoke(id: number) {
  removeId.value = id;
  confirm.value = true;
}
function askRotate() {
  removeId.value = 0;
  confirm.value = true;
}
async function run(action: Exclude<BusyAction, "">) {
  if (busy.value) return;
  const verifying =
    action === "clear-password" || (action === "password" && useKey.value);
  status.value = "";
  if (action === "password" && password.value !== confirmPassword.value) {
    setStatus("两次输入的新密码不一致。", "error");
    return;
  }
  busy.value = true;
  busyAction.value = action;
  if (action === "api") secret.value = "";
  try {
    if (action === "clear-password" || (action === "password" && verifying))
      await verifyPasswordAction(action);
    else if (action === "password")
      await request(endpoint + "/password", "PUT", {
        password: password.value,
        old: oldPassword.value,
      });
    if (action === "api" && editingApi.value) {
      await request("security/api/" + editingApi.value.id, "PUT", {
        name: credentialName.value.trim(),
      });
      apiOpen.value = false;
    } else if (action === "api") {
      secret.value = z.object({ value: z.string() }).parse(
        await request("security/api", "POST", {
          name: credentialName.value.trim(),
          days: days.value,
        }),
      ).value;
      apiOpen.value = false;
      secretOpen.value = true;
      credentialName.value = "";
    }
    if (action === "passkey") {
      const optionsJSON = (await request(
        "auth/passkey/register/start",
        "POST",
      )) as Parameters<typeof startRegistration>[0]["optionsJSON"];
      const response = await startRegistration({ optionsJSON });
      await request("auth/passkey/register/finish", "POST", {
        response,
        name: credentialName.value.trim(),
      });
      passkeyOpen.value = false;
      credentialName.value = "";
    }
    if (action === "remove")
      await request(endpoint + "/" + removeId.value, "DELETE");
    if (action === "rotate") await request("rotate", "POST");
    if (action === "password" || action === "clear-password") {
      clearOpen.value = false;
      showPasswords.value = false;
      verifyByKey.value = false;
      oldPassword.value = "";
      password.value = "";
      confirmPassword.value = "";
    }
    setStatus(
      (
        {
          password: props.admin ? "成员密码已更新。" : "登录密码已更新。",
          "clear-password":
            "已移除登录密码，可使用通行密钥或已绑定的第三方账号登录。",
          api: editingApi.value
            ? "令牌名称已更新。"
            : "个人访问令牌已创建，请保存令牌。",
          passkey: "通行密钥已注册。",
          remove: removingApi.value ? "个人访问令牌已销毁。" : "凭据已撤销。",
          rotate: "订阅令牌已轮换，请重新导入设备订阅。",
        } as Record<string, string>
      )[action] ?? "操作已完成。",
    );
    await refetch();
  } catch (failure) {
    setStatus(
      action === "passkey" || verifying
        ? passkeyError(failure)
        : failure instanceof Error
          ? failure.message
          : "操作失败",
      "error",
    );
  } finally {
    busy.value = false;
    busyAction.value = "";
    if (action === "remove" || action === "rotate") confirm.value = false;
  }
}
async function copySecret() {
  try {
    await navigator.clipboard.writeText(secret.value);
    secretCopied.value = true;
    window.setTimeout(() => (secretCopied.value = false), 1800);
  } catch {
    setStatus("复制失败，请手动选择密钥文本。", "error");
  }
}
</script>

<template>
  <div class="security pageStack" :class="{ adminSecurity: admin }">
    <nav v-if="!admin" class="securityTabs" aria-label="个人账号分类">
      <RouterLink
        v-for="[slug, label] in securityTabs"
        :key="slug"
        :to="'/security/' + slug"
        :class="{ active: tab === slug }"
      >
        <component :is="tabIcon(slug)" />{{ label }}
      </RouterLink>
    </nav>

    <PersonalProfile v-if="!admin && tab === 'profile'" />
    <p v-else-if="error" class="notice error">
      <AlertCircle />凭据加载失败，请刷新后重试。
    </p>
    <div v-else-if="!data" class="loadingLine">
      <RefreshCw class="spin" />正在读取账号安全信息…
    </div>
    <template v-else>
      <section
        v-if="!admin && tab === 'tokens'"
        class="securityPanel subscriptionPanel"
      >
        <span class="featureIcon"><MonitorSmartphone /></span>
        <div class="featureCopy">
          <div class="panelTitleRow">
            <h2>设备订阅令牌</h2>
            <span class="badge green">当前有效</span>
          </div>
          <p>
            订阅令牌只用于生成设备配置。轮换后，所有已导入的旧链接都会立即失效。
          </p>
        </div>
        <div class="featureActions">
          <RouterLink class="uiBtn soft" to="/devices"
            ><MonitorSmartphone />打开设备订阅</RouterLink
          >
          <button class="uiBtn" :disabled="busy" @click="askRotate">
            <RefreshCw />轮换令牌
          </button>
        </div>
      </section>

      <section v-if="!admin && tab === 'tokens'" class="securityPanel">
        <div class="panelHead">
          <div>
            <div class="panelTitleRow">
              <h2>个人访问令牌（PAT）</h2>
              <span class="countPill">{{ apiKeys.length }}</span>
            </div>
            <p>
              供 CLI
              和脚本按账号权限读写配置、刷新来源和测活。管理员令牌可修改平台设置。
              <RouterLink to="/docs#cli">CLI 与 Skill 安装指引</RouterLink>
            </p>
          </div>
          <button class="uiBtn primary" @click="openApiDialog()">
            <Plus />创建令牌
          </button>
        </div>
        <div v-if="apiKeys.length" class="credentialList">
          <article v-for="key in apiKeys" :key="key.id" class="credentialRow">
            <span class="credentialIcon"><KeyRound /></span>
            <div class="credentialCopy">
              <strong>{{ key.name }}</strong>
              <span>
                创建于 {{ formatDate(key.created) }}
                <template v-if="key.used">
                  · 最近使用 {{ formatDate(key.used) }}</template
                >
              </span>
            </div>
            <span
              class="badge"
              :class="isExpired(key.expires) ? 'red' : 'green'"
            >
              {{
                isExpired(key.expires)
                  ? "已过期"
                  : key.expires
                    ? "有效至 " + formatDate(key.expires)
                    : "长期有效"
              }}
            </span>
            <div class="patActions">
              <button
                class="uiBtn"
                :disabled="busy"
                @click="openApiDialog(key)"
              >
                重命名
              </button>
              <button
                class="uiBtn danger"
                :disabled="busy"
                @click="askRevoke(key.id)"
              >
                销毁
              </button>
            </div>
          </article>
        </div>
        <div v-else class="emptyState compactEmpty">
          <KeyRound /><strong>还没有个人访问令牌</strong>
          <p>完整令牌只在创建时显示一次。</p>
        </div>
      </section>

      <section
        v-if="admin || tab === 'password'"
        :class="admin ? 'adminPassword' : 'securityPanel'"
      >
        <div v-if="!admin" class="panelHead">
          <div>
            <div class="panelTitleRow">
              <h2>{{ data.password ? "修改登录密码" : "设置登录密码" }}</h2>
              <span class="badge" :class="data.password ? 'green' : 'orange'">{{
                data.password ? "已设置" : "未设置"
              }}</span>
            </div>
            <p>
              密码长度为 12 至 256 个字符。修改成功后，其他浏览器会话会退出。
            </p>
          </div>
          <span class="featureIcon small"><LockKeyhole /></span>
        </div>
        <form
          id="passwordForm"
          class="formStack securityForm"
          @submit.prevent="run('password')"
        >
          <h2 v-if="admin" class="modalSectionTitle">
            {{ data.password ? "重置成员密码" : "为成员设置密码" }}
          </h2>
          <p v-if="admin" class="modalHint">
            设置后立即生效；成员原有登录会话会被撤销。
          </p>
          <div
            v-if="hasPasskey && data.password"
            class="verifyOptions"
            role="group"
            aria-label="验证方式"
          >
            <button
              type="button"
              :disabled="busy"
              :aria-pressed="!verifyByKey"
              @click="
                verifyByKey = false;
                status = '';
              "
            >
              <LockKeyhole />当前密码
            </button>
            <button
              type="button"
              :disabled="busy"
              :aria-pressed="verifyByKey"
              @click="
                verifyByKey = true;
                oldPassword = '';
                status = '';
              "
            >
              <Fingerprint />通行密钥
            </button>
          </div>
          <p v-if="useKey" class="notice info">
            <Fingerprint />提交时将验证本人通行密钥，无需输入当前密码。
          </p>
          <label v-else-if="data.password && !admin" class="field">
            <span>当前密码</span>
            <input
              v-model="oldPassword"
              required
              type="password"
              autocomplete="current-password"
              placeholder="输入当前密码"
            />
          </label>
          <div :class="admin ? '' : 'formGrid passwordGrid'">
            <label class="field">
              <span>新密码 <small>至少 12 个字符</small></span>
              <span class="passwordInput">
                <input
                  v-model="password"
                  required
                  :type="showPasswords ? 'text' : 'password'"
                  minlength="12"
                  maxlength="256"
                  autocomplete="new-password"
                  placeholder="输入新密码"
                />
              </span>
            </label>
            <label class="field">
              <span>确认新密码</span>
              <span class="passwordInput">
                <input
                  v-model="confirmPassword"
                  required
                  :type="showPasswords ? 'text' : 'password'"
                  minlength="12"
                  maxlength="256"
                  autocomplete="new-password"
                  placeholder="再次输入新密码"
                />
                <button
                  type="button"
                  class="iconBtn"
                  :aria-label="showPasswords ? '隐藏密码' : '显示密码'"
                  @click="showPasswords = !showPasswords"
                >
                  <EyeOff v-if="showPasswords" /><Eye v-else />
                </button>
              </span>
            </label>
          </div>
          <p v-if="!admin && data.password" class="notice info">
            <ShieldCheck />修改密码不会更改设备订阅令牌或个人访问令牌。
          </p>
          <div class="formActions">
            <button
              type="button"
              class="uiBtn"
              :disabled="busy"
              @click="generatePassword"
            >
              <KeyRound />生成随机密码
            </button>
            <button class="uiBtn primary" :disabled="busy">
              <RefreshCw
                v-if="busyAction === 'password'"
                class="spin"
              /><ShieldCheck v-else />{{
                admin ? "重置密码" : data.password ? "更新密码" : "设置密码"
              }}
            </button>
          </div>
        </form>
        <div v-if="!admin && data.password" class="clearPassword">
          <div>
            <strong>移除登录密码</strong>
            <p v-if="hasPasskey">
              需验证通行密钥。移除后只能用通行密钥或已绑定的第三方账号登录。
            </p>
            <p v-else>请先绑定通行密钥，避免移除密码后无法登录。</p>
          </div>
          <button
            v-if="hasPasskey"
            type="button"
            class="uiBtn danger"
            :disabled="busy"
            @click="
              status = '';
              clearOpen = true;
            "
          >
            移除密码
          </button>
          <RouterLink v-else class="uiBtn" to="/security/passkeys"
            >绑定通行密钥</RouterLink
          >
        </div>
        <Modal
          v-model="clearOpen"
          size="sm"
          title="移除登录密码？"
          description="验证通行密钥后，原密码将立即失效，其他浏览器会话和临时登录链接将被撤销。当前登录、订阅地址和个人访问令牌不变。"
        >
          <p
            v-if="status && statusKind === 'error'"
            class="notice error"
            role="alert"
          >
            {{ status }}
          </p>
          <p v-else>请确认你能在常用设备上使用已绑定的通行密钥。</p>
          <template #footer>
            <button class="uiBtn" :disabled="busy" @click="clearOpen = false">
              取消
            </button>
            <button
              class="uiBtn danger"
              :disabled="busy"
              @click="run('clear-password')"
            >
              <Fingerprint />{{ busy ? "正在验证…" : "验证并移除密码" }}
            </button>
          </template>
        </Modal>
      </section>

      <template v-if="!admin && tab === 'passkeys'">
        <section class="securityPanel">
          <div class="panelHead">
            <div>
              <div class="panelTitleRow">
                <h2>通行密钥</h2>
                <span class="countPill">{{ passkeys.length }}</span>
              </div>
              <p>
                使用 Touch ID、系统密码或硬件安全密钥登录，不需要输入账号密码。
              </p>
            </div>
            <button class="uiBtn primary" @click="openPasskeyDialog">
              <Plus />注册通行密钥
            </button>
          </div>
          <div v-if="passkeys.length" class="credentialList">
            <article
              v-for="key in passkeys"
              :key="key.id"
              class="credentialRow"
            >
              <span class="credentialIcon"><Fingerprint /></span>
              <div class="credentialCopy">
                <strong>{{ key.name }}</strong>
                <span
                  >创建于 {{ formatDate(key.created)
                  }}<template v-if="key.used">
                    · 最近使用 {{ formatDate(key.used) }}</template
                  ></span
                >
              </div>
              <span class="badge green">已启用</span>
              <button
                class="iconBtn danger"
                :aria-label="'撤销通行密钥 ' + key.name"
                :disabled="busy"
                @click="askRevoke(key.id)"
              >
                <Trash2 />
              </button>
            </article>
          </div>
          <div v-else class="emptyState compactEmpty">
            <Fingerprint /><strong>还没有通行密钥</strong>
            <p>在支持 WebAuthn 的浏览器中注册后，可以更安全、快捷地登录。</p>
          </div>
        </section>
      </template>

      <section v-if="!admin && tab === 'oauth'" class="securityPanel">
        <div class="panelHead">
          <div>
            <h2>第三方登录</h2>
            <p>
              绑定可信身份后可直接使用对应平台登录。每个外部身份只能绑定一个本地账号。
            </p>
          </div>
        </div>
        <div v-if="optionsPending" class="loadingLine">
          <RefreshCw class="spin" />正在读取可用登录方式…
        </div>
        <LinkedIdentities
          v-else-if="oauthAvailable && options"
          :enabled="options"
          :identities="keys"
          :busy="busy"
          @revoke="askRevoke"
        />
        <div v-else class="emptyState compactEmpty">
          <Globe2 /><strong>尚未配置第三方登录</strong>
          <p>配置 OIDC 或 GitHub 凭据后，这里会出现对应的绑定入口。</p>
        </div>
      </section>

      <section v-if="admin && keys.length" class="adminCredentials">
        <div class="panelHead">
          <div>
            <h3>成员登录凭据</h3>
            <p>管理员可以查看并撤销该成员的 API 密钥、通行密钥和第三方身份。</p>
          </div>
          <span class="countPill">{{ keys.length }}</span>
        </div>
        <div class="credentialList">
          <article v-for="key in keys" :key="key.id" class="credentialRow">
            <span class="credentialIcon"><KeyRound /></span>
            <div class="credentialCopy">
              <strong>{{ key.name }}</strong>
              <span
                >{{ keyLabel(key.kind) }} · 创建于
                {{ formatDate(key.created) }}</span
              >
            </div>
            <button
              class="uiBtn danger compact"
              :disabled="busy"
              @click="askRevoke(key.id)"
            >
              <Trash2 />撤销
            </button>
          </article>
        </div>
      </section>

      <p
        v-if="status"
        class="notice"
        :class="statusKind === 'error' ? 'error' : ''"
        role="status"
      >
        <AlertCircle v-if="statusKind === 'error'" /><CheckCircle2 v-else />{{
          status
        }}
      </p>
    </template>

    <Modal
      v-model="apiOpen"
      :title="editingApi ? '重命名个人访问令牌' : '创建个人访问令牌（PAT）'"
      :description="
        editingApi
          ? '只修改名称，令牌值和有效期不变。已接入的脚本无需更新。'
          : '可按账号权限读写工作台配置。完整令牌只在创建时显示一次。'
      "
      size="sm"
    >
      <form id="apiKeyForm" class="formStack" @submit.prevent="run('api')">
        <label class="field">
          <span>令牌名称</span>
          <input
            v-model="credentialName"
            required
            maxlength="64"
            placeholder="例如：状态面板"
            autocomplete="off"
          />
        </label>
        <p
          v-if="status && statusKind === 'error'"
          role="alert"
          class="notice error"
        >
          {{ status }}
        </p>
        <label v-if="!editingApi" class="field">
          <span>有效天数 <small>1 至 3650 天</small></span>
          <input
            v-model.number="days"
            required
            type="number"
            min="1"
            max="3650"
          />
        </label>
      </form>
      <template #footer>
        <button type="button" class="uiBtn" @click="apiOpen = false">
          取消
        </button>
        <button
          class="uiBtn primary"
          form="apiKeyForm"
          :disabled="
            busy ||
            !credentialName.trim() ||
            credentialName.trim() === editingApi?.name
          "
        >
          <RefreshCw v-if="busyAction === 'api'" class="spin" />
          {{ editingApi ? "保存名称" : "创建令牌" }}
        </button>
      </template>
    </Modal>

    <Modal
      v-model="passkeyOpen"
      title="注册通行密钥"
      description="点击注册后，浏览器会要求使用 Touch ID、系统密码或硬件安全密钥确认。"
      size="sm"
    >
      <form id="passkeyForm" class="formStack" @submit.prevent="run('passkey')">
        <label class="field">
          <span>设备名称</span>
          <input
            v-model="credentialName"
            required
            maxlength="64"
            placeholder="例如：MacBook Touch ID"
            autocomplete="off"
          />
        </label>
        <p
          v-if="status && statusKind === 'error'"
          role="alert"
          class="notice error"
        >
          {{ status }}
        </p>
        <p v-else class="notice info">
          <ShieldCheck />通行密钥保存在设备中，服务端只保存验证所需的公钥。
        </p>
      </form>
      <template #footer>
        <button type="button" class="uiBtn" @click="passkeyOpen = false">
          取消
        </button>
        <button class="uiBtn primary" form="passkeyForm" :disabled="busy">
          <RefreshCw v-if="busyAction === 'passkey'" class="spin" /><Fingerprint
            v-else
          />注册
        </button>
      </template>
    </Modal>

    <Modal
      v-model="secretOpen"
      title="保存个人访问令牌"
      description="完整令牌只显示一次。请妥善保存，并在请求头中使用 Authorization: Bearer <令牌>。"
      size="md"
    >
      <div class="secretBox">
        <p class="notice">
          <AlertCircle />请不要把密钥粘贴到公开页面或提交到代码仓库。
        </p>
        <code>{{ secret }}</code>
        <button class="uiBtn primary" @click="copySecret">
          <CheckCircle2 v-if="secretCopied" /><Copy v-else />{{
            secretCopied ? "已复制" : "复制密钥"
          }}
        </button>
      </div>
      <template #footer>
        <button class="uiBtn primary" @click="secretOpen = false">
          我已保存
        </button>
      </template>
    </Modal>

    <Modal
      v-model="confirm"
      :title="
        removingApi
          ? '销毁个人访问令牌？'
          : removeId
            ? '撤销登录凭据？'
            : '轮换订阅令牌？'
      "
      :description="
        removingApi
          ? `「${removingApi.name}」将立即失效。使用此令牌的脚本和工具将无法再访问工作台。`
          : removeId
            ? '该凭据将立即失效。如果它是唯一登录方式，系统会拒绝撤销。'
            : '原有订阅令牌会立即失效，所有已导入设备都需要重新导入。'
      "
      size="sm"
    >
      <p class="notice error">
        <AlertCircle />{{
          removingApi
            ? "销毁后无法恢复，设备订阅不受影响。"
            : removeId
              ? "撤销后无法恢复。"
              : "个人访问令牌和设备登录会话不受影响。"
        }}
      </p>
      <template #footer>
        <button type="button" class="uiBtn" @click="confirm = false">
          取消
        </button>
        <button
          class="uiBtn"
          :class="removeId ? 'danger' : 'primary'"
          :disabled="busy"
          @click="run(removeId ? 'remove' : 'rotate')"
        >
          <RefreshCw v-if="busy" class="spin" /><Trash2
            v-else-if="removeId"
          /><RefreshCw v-else />
          {{ removingApi ? "确认销毁" : removeId ? "确认撤销" : "确认轮换" }}
        </button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.securityTabs {
  display: flex;
  align-items: center;
  gap: 5px;
  width: fit-content;
  max-width: 100%;
  padding: 4px;
  overflow: auto;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--rail);
}
.securityTabs a {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 13px;
  border-radius: 9px;
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
}
.securityTabs a:hover {
  background: transparent;
  color: var(--ink);
}
.securityTabs a.active {
  background: var(--paper);
  color: var(--accent);
  box-shadow: 0 0 0 1px var(--edge);
}
.securityTabs svg {
  width: 15px;
  height: 15px;
}
.securityPanel {
  min-width: 0;
}
.subscriptionPanel {
  display: flex;
  align-items: center;
  gap: 15px;
}
.featureIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: var(--radius-sm);
  box-shadow: inset 0 0 0 1px var(--edge);
  background: transparent;
  color: var(--accent);
}
.featureIcon.small {
  width: 37px;
  height: 37px;
}
.featureIcon svg {
  width: 21px;
  height: 21px;
}
.featureCopy {
  flex: 1;
  min-width: 0;
}
.featureCopy h2 {
  margin: 0;
}
.featureCopy p {
  margin: 5px 0 0;
  font-size: 12px;
  line-height: 1.6;
}
.featureActions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.credentialList {
  display: grid;
  margin-top: 18px;
  overflow: hidden;
  border-top: 1px solid var(--edge-soft);
  border-bottom: 1px solid var(--edge-soft);
  background: transparent;
}
.patActions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}
.credentialRow {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  padding: 12px 13px;
  border-bottom: 1px solid var(--edge);
}
.credentialRow:last-child {
  border-bottom: 0;
}
.credentialIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 33px;
  height: 33px;
  border-radius: 9px;
  background: var(--paper);
  color: var(--accent);
}
.credentialIcon svg {
  width: 16px;
  height: 16px;
}
.credentialCopy {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 2px;
}
.credentialCopy strong {
  overflow: hidden;
  color: var(--ink);
  font-size: 12px;
  font-weight: 640;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.credentialCopy span {
  overflow: hidden;
  color: var(--muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.compactEmpty {
  margin-top: 17px;
  padding-block: 29px;
}
.securityForm {
  max-width: none;
}
.securityPanel > .securityForm {
  margin-top: 20px;
}
.verifyOptions {
  display: flex;
  padding: 3px;
  width: fit-content;
  border-radius: var(--radius-md);
  background: var(--surface-subtle);
  border: 1px solid var(--edge-soft);
}
.verifyOptions button {
  font-size: 13px;
  padding: 8px 12px;
  color: var(--muted);
}
.verifyOptions button[aria-pressed="true"] {
  color: var(--accent);
  background: var(--paper);
  box-shadow: 0 0 0 1px var(--edge);
}
.clearPassword {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  border-top: 1px solid var(--edge);
  margin-top: 20px;
  padding-top: 18px;
}
.clearPassword p {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 13px;
}
.passwordGrid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.passwordInput {
  position: relative;
  display: block;
}
.passwordInput input {
  padding-right: 43px !important;
}
.passwordInput .iconBtn {
  position: absolute;
  top: 3px;
  right: 3px;
}
.formActions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.uiBtn.compact {
  min-height: 30px;
  padding: 6px 8px;
  font-size: 11px;
}
.secretBox {
  display: grid;
  gap: 13px;
}
.secretBox .notice {
  margin: 0;
}
.secretBox code {
  display: block;
  padding: 14px;
  border: 1px solid var(--edge);
  border-radius: 11px;
  background: var(--bg);
  color: var(--ink);
  font-family: "SFMono-Regular", Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  user-select: all;
}
.secretBox .uiBtn {
  justify-self: start;
}
.adminSecurity > * + * {
  margin-top: 18px;
}
.adminPassword {
  min-width: 0;
}
.modalSectionTitle {
  margin: 0;
  color: var(--ink);
  font-size: 15px;
}
.modalHint {
  margin: -9px 0 0;
  color: var(--muted);
  font-size: 12px;
}
.adminCredentials {
  padding-top: 17px;
  border-top: 1px solid var(--edge);
}
.adminCredentials h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
}
.adminCredentials .credentialList {
  margin-top: 12px;
}
@media (max-width: 760px) {
  .subscriptionPanel {
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .featureCopy {
    flex-basis: calc(100% - 65px);
  }
  .featureActions {
    width: 100%;
    padding-left: 60px;
  }
  .passwordGrid {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 500px) {
  .credentialRow {
    flex-wrap: wrap;
  }
  .credentialCopy {
    flex-basis: calc(100% - 48px);
  }
  .credentialRow > .badge,
  .credentialRow > .uiBtn {
    margin-left: 44px;
  }
  .featureActions {
    padding-left: 0;
  }
}
</style>
