<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useQuery } from "@tanstack/vue-query";
import { startRegistration } from "@simplewebauthn/browser";
import { z } from "zod";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "reka-ui";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  Globe2,
  KeyRound,
  Link2,
  LockKeyhole,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "@lucide/vue";
import { security } from "@egress/contracts";
import Modal from "@egress/ui/Modal.vue";
import { request, securityTabs, useOptions } from "./state";

type SecurityKey = z.infer<typeof security>["keys"][number];
type BusyAction = "" | "password" | "api" | "passkey" | "remove" | "rotate";
const props = defineProps<{ id: number; admin?: boolean }>();
const route = useRoute();
const tab = computed(() => route.path.split("/").at(-1));
const { data: options, isPending: optionsPending } = useOptions();
const endpoint = "security/" + props.id;
const { data, refetch, error } = useQuery({
  queryKey: ["security", props.id],
  queryFn: async () => security.parse(await request(endpoint)),
});
const oldPassword = ref(""),
  password = ref(""),
  confirmPassword = ref(""),
  showPasswords = ref(false),
  credentialName = ref(""),
  days = ref(30),
  secret = ref(""),
  secretOpen = ref(false),
  secretCopied = ref(false),
  apiOpen = ref(false),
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
const passkeys = computed(() =>
  keys.value.filter((key) => key.kind === "passkey"),
);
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
function oauthKeys(kind: "oidc" | "github") {
  return keys.value.filter((key) => key.kind === kind);
}
function profileRows(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const labels: Record<string, string> = {
    name: "显示名称",
    preferred_username: "用户名",
    login: "GitHub 用户名",
    email: "邮箱",
    groups: "用户组",
    website: "网站",
    location: "位置",
    iss: "签发方",
    sub: "用户标识",
  };
  const values = raw as Record<string, unknown>;
  const priority = [
    "name",
    "preferred_username",
    "login",
    "email",
    "groups",
    "website",
    "location",
    "iss",
    "sub",
  ];
  return [
    ...priority,
    ...Object.keys(values).filter((key) => !priority.includes(key)),
  ]
    .filter((key) => values[key] != null && values[key] !== "")
    .map((key) => ({
      key,
      label: labels[key] ?? key,
      value:
        typeof values[key] === "object"
          ? JSON.stringify(values[key], null, 2)
          : String(values[key]),
    }));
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
function openApiDialog() {
  credentialName.value = "";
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
  status.value = "";
  if (action === "password" && password.value !== confirmPassword.value) {
    setStatus("两次输入的新密码不一致。", "error");
    return;
  }
  busy.value = true;
  busyAction.value = action;
  if (action === "api") secret.value = "";
  try {
    if (action === "password")
      await request(endpoint + "/password", "PUT", {
        password: password.value,
        old: oldPassword.value,
      });
    if (action === "api") {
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
    if (action === "password") {
      oldPassword.value = "";
      password.value = "";
      confirmPassword.value = "";
    }
    setStatus(
      (
        {
          password: props.admin ? "成员密码已更新。" : "登录密码已更新。",
          api: "API 密钥已创建，请保存一次性显示的密钥。",
          passkey: "通行密钥已注册。",
          remove: removeId.value ? "凭据已撤销。" : "订阅令牌已轮换。",
          rotate: "订阅令牌已轮换，请重新导入设备订阅。",
        } as Record<string, string>
      )[action] ?? "操作已完成。",
    );
    await refetch();
  } catch (failure) {
    setStatus(failure instanceof Error ? failure.message : "操作失败", "error");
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
    <nav v-if="!admin" class="securityTabs" aria-label="账号安全分类">
      <RouterLink
        v-for="[slug, label] in securityTabs"
        :key="slug"
        :to="'/security/' + slug"
        :class="{ active: tab === slug }"
      >
        <component :is="tabIcon(slug)" />{{ label }}
      </RouterLink>
    </nav>

    <p v-if="error" class="notice error">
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
              <h2>API 密钥</h2>
              <span class="countPill">{{ apiKeys.length }}</span>
            </div>
            <p>
              使用 Bearer
              密钥读取工作台，不会暴露订阅令牌，也不能修改账号或配置。
            </p>
          </div>
          <button class="uiBtn primary" @click="openApiDialog">
            <Plus />创建 API 密钥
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
            <button
              class="iconBtn danger"
              :aria-label="'撤销 ' + key.name"
              :disabled="busy"
              @click="askRevoke(key.id)"
            >
              <Trash2 />
            </button>
          </article>
        </div>
        <div v-else class="emptyState compactEmpty">
          <KeyRound /><strong>还没有 API 密钥</strong>
          <p>需要自动化读取工作台时再创建，密钥只会在创建后完整显示一次。</p>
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
          <label v-if="data.password && !admin" class="field">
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
            <ShieldCheck />修改密码不会更改设备订阅令牌或 API 密钥。
          </p>
          <div class="formActions">
            <button type="button" class="uiBtn" @click="generatePassword">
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
        <div v-else-if="oauthAvailable" class="providerGrid">
          <article v-if="options?.oidc" class="providerCard">
            <div class="providerTop">
              <span class="providerIcon"><Globe2 /></span>
              <div>
                <strong>统一身份认证</strong><small>OpenID Connect / SSO</small>
              </div>
              <template v-if="oauthKeys('oidc').length">
                <span class="badge green"><CheckCircle2 />已绑定</span>
                <button
                  v-for="key in oauthKeys('oidc')"
                  :key="key.id"
                  class="iconBtn danger"
                  :aria-label="'解绑 ' + key.name"
                  :disabled="busy"
                  @click="askRevoke(key.id)"
                >
                  <Trash2 />
                </button>
              </template>
              <a v-else class="uiBtn soft" href="/api/auth/oidc/start?bind=1"
                ><Link2 />绑定 SSO</a
              >
            </div>
            <CollapsibleRoot
              v-for="key in oauthKeys('oidc')"
              :key="'details-' + key.id"
              class="profileDetails"
            >
              <CollapsibleTrigger type="button" class="profileTrigger">
                <span>身份资料</span><ChevronDown />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div class="profileActions">
                  <small>创建于 {{ formatDate(key.created) }}</small>
                  <a
                    class="uiBtn ghost compact"
                    href="/api/auth/oidc/start?mode=refresh"
                  >
                    <RefreshCw />重新授权并刷新资料
                  </a>
                </div>
                <dl v-if="profileRows(key.profile).length" class="profileGrid">
                  <div v-for="row in profileRows(key.profile)" :key="row.key">
                    <dt>{{ row.label }}</dt>
                    <dd>{{ row.value }}</dd>
                  </div>
                </dl>
                <p v-else class="profileEmpty">
                  该绑定尚未保存详细资料，重新授权后即可查看。
                </p>
              </CollapsibleContent>
            </CollapsibleRoot>
          </article>
          <article v-if="options?.github" class="providerCard">
            <div class="providerTop">
              <span class="providerIcon github"><Globe2 /></span>
              <div>
                <strong>GitHub</strong><small>使用 GitHub 身份登录</small>
              </div>
              <template v-if="oauthKeys('github').length">
                <span class="badge green"><CheckCircle2 />已绑定</span>
                <button
                  v-for="key in oauthKeys('github')"
                  :key="key.id"
                  class="iconBtn danger"
                  :aria-label="'解绑 ' + key.name"
                  :disabled="busy"
                  @click="askRevoke(key.id)"
                >
                  <Trash2 />
                </button>
              </template>
              <a v-else class="uiBtn soft" href="/api/auth/github/start?bind=1"
                ><Link2 />绑定 GitHub</a
              >
            </div>
            <CollapsibleRoot
              v-for="key in oauthKeys('github')"
              :key="'details-' + key.id"
              class="profileDetails"
            >
              <CollapsibleTrigger type="button" class="profileTrigger">
                <span>身份资料</span><ChevronDown />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div class="profileActions">
                  <small>创建于 {{ formatDate(key.created) }}</small>
                  <a
                    class="uiBtn ghost compact"
                    href="/api/auth/github/start?mode=refresh"
                  >
                    <RefreshCw />重新授权并刷新资料
                  </a>
                </div>
                <dl v-if="profileRows(key.profile).length" class="profileGrid">
                  <div v-for="row in profileRows(key.profile)" :key="row.key">
                    <dt>{{ row.label }}</dt>
                    <dd>{{ row.value }}</dd>
                  </div>
                </dl>
                <p v-else class="profileEmpty">
                  该绑定尚未保存详细资料，重新授权后即可查看。
                </p>
              </CollapsibleContent>
            </CollapsibleRoot>
          </article>
        </div>
        <div v-else class="emptyState compactEmpty">
          <Globe2 /><strong>本地尚未配置第三方登录</strong>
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
      title="创建 API 密钥"
      description="密钥用于 Bearer 身份读取工作台。完整密钥只显示一次，不能再次查看。"
      size="sm"
    >
      <form id="apiKeyForm" class="formStack" @submit.prevent="run('api')">
        <label class="field">
          <span>用途名称</span>
          <input
            v-model="credentialName"
            required
            maxlength="64"
            placeholder="例如：状态面板"
            autocomplete="off"
          />
        </label>
        <label class="field">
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
        <button class="uiBtn primary" form="apiKeyForm" :disabled="busy">
          <RefreshCw v-if="busyAction === 'api'" class="spin" /><Plus
            v-else
          />创建密钥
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
        <p class="notice info">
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
      title="保存 API 密钥"
      description="这是唯一一次显示完整密钥。关闭后只能看到用途和有效期。"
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
      :title="removeId ? '撤销登录凭据？' : '轮换订阅令牌？'"
      :description="
        removeId
          ? '该凭据将立即失效。如果它是唯一登录方式，系统会拒绝撤销。'
          : '原有订阅令牌会立即失效，所有已导入设备都需要重新导入。'
      "
      size="sm"
    >
      <p class="notice error">
        <AlertCircle />{{
          removeId ? "撤销后无法恢复。" : "API 密钥和设备登录会话不受影响。"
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
          {{ removeId ? "确认撤销" : "确认轮换" }}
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
  box-shadow: 0 1px 4px #17396b22;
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
  width: 45px;
  height: 45px;
  border-radius: 13px;
  background: var(--tint);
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
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--bg);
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
.providerGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 19px;
}
.providerCard {
  display: grid;
  gap: 11px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--edge);
  border-radius: 13px;
  background: var(--bg);
}
.providerTop {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}
.providerIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: var(--tint);
  color: var(--accent);
}
.providerIcon.github {
  background: #eee7ff;
  color: #6533ae;
}
.providerIcon svg {
  width: 19px;
  height: 19px;
}
.providerTop > div {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 2px;
}
.providerCard strong {
  font-size: 12px;
  font-weight: 640;
}
.providerCard small {
  font-size: 11px;
}
.profileDetails {
  padding-top: 9px;
  border-top: 1px solid var(--edge);
}
.profileTrigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 3px 0;
  color: var(--muted);
  font-size: 11px;
  font-weight: 560;
}
.profileTrigger svg {
  width: 14px;
  height: 14px;
  transition: transform 0.18s;
}
.profileTrigger[data-state="open"] svg {
  transform: rotate(180deg);
}
.profileActions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 6px;
}
.uiBtn.compact {
  min-height: 30px;
  padding: 6px 8px;
  font-size: 11px;
}
.profileGrid {
  display: grid;
  gap: 0;
  margin: 9px 0 0;
}
.profileGrid > div {
  display: grid;
  grid-template-columns: 95px minmax(0, 1fr);
  gap: 8px;
  padding: 6px 0;
  border-top: 1px dashed var(--edge);
  font-size: 11px;
}
.profileGrid dt {
  color: var(--muted);
}
.profileGrid dd {
  min-width: 0;
  margin: 0;
  color: var(--ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.profileEmpty {
  margin: 8px 0 0;
  font-size: 11px;
  line-height: 1.55;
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
:global(.dark) .providerIcon.github {
  background: #3b2859;
  color: #d5b5ff;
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
  .providerGrid,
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
