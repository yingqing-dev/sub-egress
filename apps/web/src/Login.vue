<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { startAuthentication } from "@simplewebauthn/browser";
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  Eye,
  EyeOff,
  Fingerprint,
  Globe2,
  KeyRound,
  RadioTower,
  LoaderCircle,
} from "@lucide/vue";
import { loginTicket, passkeyError, request, useOptions } from "./state";

const { data, error } = useOptions();
const setup = computed(() => data.value?.setup);
const initialCode =
  location.pathname === "/setup" ? location.hash.slice(1) : "";
const code = ref(initialCode);
if (initialCode) history.replaceState(history.state, "", "/setup");
watch(setup, (pending) => {
  if (pending && location.pathname !== "/setup")
    history.replaceState(history.state, "", "/setup");
});
const username = ref(""),
  password = ref(""),
  confirmPassword = ref(""),
  showPassword = ref(false),
  failure = ref(""),
  busy = ref(""),
  passwordOpen = ref(false),
  signup = ref(false);
const register = computed(() => signup.value || setup.value);
const ticketUser = ref("");
async function redeem(confirm: boolean) {
  if (busy.value) return;
  busy.value = "ticket";
  try {
    const result = (await request("auth/ticket", "POST", {
      ticket: loginTicket.value,
      confirm,
    })) as { username: string };
    if (confirm) location.replace("/");
    else ticketUser.value = result.username;
  } catch {
    failure.value = "临时链接不可用，请联系管理员重新签发。";
    ticketUser.value = "";
  } finally {
    busy.value = "";
  }
}
if (loginTicket.value) void redeem(false);
function togglePassword() {
  passwordOpen.value = !passwordOpen.value;
  failure.value = "";
  showPassword.value = false;
  if (!passwordOpen.value) password.value = "";
}
function toggleMode() {
  signup.value = !signup.value;
  passwordOpen.value = false;
  showPassword.value = false;
  failure.value = "";
  password.value = "";
  confirmPassword.value = "";
}
async function login(mode: string) {
  if (busy.value) return;
  failure.value = "";
  if (register.value && password.value !== confirmPassword.value) {
    failure.value = "两次输入的密码不一致。";
    return;
  }
  busy.value = mode;
  try {
    if (mode === "passkey") {
      const optionsJSON = (await request(
        "auth/passkey/login/start",
        "POST",
      )) as Parameters<typeof startAuthentication>[0]["optionsJSON"];
      const response = await startAuthentication({ optionsJSON });
      await request("auth/passkey/login/finish", "POST", { response });
    } else {
      await request("auth/" + mode, "POST", {
        username: username.value,
        password: password.value,
        code: mode === "setup" ? code.value.trim() : undefined,
      });
    }
    location.replace("/");
  } catch (error) {
    failure.value =
      mode === "passkey"
        ? passkeyError(error)
        : error instanceof Error
          ? error.message
          : "登录失败，请稍后重试";
  } finally {
    busy.value = "";
  }
}
</script>

<template>
  <main class="loginPage">
    <div class="loginIntro">
      <svg
        class="routes"
        viewBox="0 0 700 900"
        preserveAspectRatio="xMidYMax meet"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="atmosphere">
            <stop offset="72%" stop-color="#1852ff" stop-opacity="0" />
            <stop offset="85%" stop-color="#346fff" stop-opacity=".55" />
            <stop offset="90%" stop-color="#60e6ff" />
            <stop offset="94%" stop-color="#216bff" stop-opacity=".4" />
            <stop offset="100%" stop-color="#335eff" stop-opacity="0" />
          </radialGradient>
          <linearGradient id="planet" x2=".18" y2=".55">
            <stop stop-color="#268aff" />
            <stop offset=".18" stop-color="#1241a4" />
            <stop offset=".65" stop-color="#091f54" />
            <stop offset="1" stop-color="#050d28" />
          </linearGradient>
          <linearGradient id="arc">
            <stop stop-color="#5a8eff" stop-opacity=".35" />
            <stop offset=".55" stop-color="#a6faff" />
            <stop offset="1" stop-color="#559aff" stop-opacity=".55" />
          </linearGradient>
          <clipPath id="surface"><circle r="490" /></clipPath>
        </defs>
        <g fill="#cae5ff">
          <circle
            v-for="n in 140"
            :key="n"
            :cx="(n * 193.1) % 700"
            :cy="(n * n * 13.1) % 700"
            :r="n % 7 === 0 ? 1.6 : 0.8"
            :opacity="0.18 + (n % 5) * 0.13"
          />
        </g>
        <g transform="translate(316 1030)">
          <circle r="545" fill="url(#atmosphere)" />
          <circle
            r="490"
            fill="url(#planet)"
            stroke="#aafaff"
            stroke-width="2"
          />
          <g
            clip-path="url(#surface)"
            transform="rotate(-22)"
            stroke="#74caff"
            stroke-width=".85"
          >
            <g opacity=".22">
              <ellipse
                v-for="n in 15"
                :key="n"
                :rx="490 * Math.sin((n * Math.PI) / 32)"
                ry="490"
              />
              <ellipse
                v-for="n in 30"
                :key="n"
                :cy="482 * Math.cos((n * Math.PI) / 31)"
                :rx="490 * Math.sin((n * Math.PI) / 31)"
                :ry="88 * Math.sin((n * Math.PI) / 31)"
              />
            </g>
            <path
              v-for="n in 48"
              :key="n"
              :d="`M-500 ${-485 + n * 11} q500 ${-14 - n * 3} 1000 0`"
              stroke-dasharray="1 9"
              stroke-width="2"
              opacity=".42"
            />
          </g>
        </g>
        <g
          v-for="(line, i) in [
            'M-50 810 Q160 322 459 624',
            'M112 714 Q365 165 650 775',
            'M112 714 Q255 520 459 624',
            'M459 624 Q592 383 768 598',
            'M-44 568 Q126 477 260 849',
            'M260 849 Q530 463 650 775',
          ]"
          :key="line"
        >
          <path :d="line" stroke="url(#arc)" stroke-width="1.4" />
          <path
            :d="line"
            pathLength="100"
            stroke="white"
            stroke-width="3"
            stroke-linecap="round"
            stroke-dasharray=".4 100"
            class="packet"
            :style="{ animationDelay: `-${i * 1.3}s` }"
          />
        </g>
        <g
          v-for="point in ['112 714', '459 624', '650 775', '260 849']"
          :key="point"
          :transform="`translate(${point})`"
        >
          <circle r="17" fill="#3dceff44" stroke="#94edff99" />
          <circle r="6" fill="white" stroke="#74ebff" stroke-width="3" />
        </g>
      </svg>
      <div class="brandLockup">
        <div class="loginBrand"><RadioTower />sub-egress</div>
        <p>订阅聚合与出站调度</p>
      </div>
    </div>
    <div class="loginShell">
      <div v-if="loginTicket" class="loginCard">
        <div class="loginHeading">
          <h2>临时登录</h2>
          <p v-if="failure" role="alert">{{ failure }}</p>
          <p v-else-if="ticketUser">
            即将以 {{ ticketUser }} 登录并替换当前会话。请确认这是你的账号。
          </p>
          <p v-else role="status">正在验证临时链接…</p>
        </div>
        <div class="methods">
          <button
            v-if="ticketUser"
            class="uiBtn primary"
            :disabled="!!busy"
            @click="redeem(true)"
          >
            确认登录
          </button>
          <a class="uiBtn" href="/login">返回登录页</a>
        </div>
      </div>
      <div v-else class="loginCard">
        <div v-if="error" class="loginHeading" role="alert">
          <h2>无法读取服务状态</h2>
          <p>请检查服务是否运行，再刷新页面。</p>
        </div>
        <div v-else-if="setup" class="loginHeading">
          <span>首次设置</span>
          <h2>创建管理员账号</h2>
          <p>
            用户名使用 3–32
            位小写字母、数字、下划线或短横线。账号和订阅保存在本机数据目录。
          </p>
        </div>
        <div v-else-if="data" class="loginHeading">
          <h2>{{ register ? "创建工作台账号" : "登录工作台" }}</h2>
          <p>
            {{
              register
                ? "注册后即可创建独立的设备订阅。"
                : "使用指纹、面容或设备锁屏密码验证身份。"
            }}
          </p>
        </div>
        <p v-else role="status">正在加载登录方式…</p>
        <div v-if="data && !register" class="methods">
          <button
            class="uiBtn primary passkey"
            :disabled="!!busy"
            @click="login('passkey')"
          >
            <LoaderCircle v-if="busy === 'passkey'" class="spin" /><Fingerprint
              v-else
            />
            {{ busy === "passkey" ? "等待设备验证…" : "使用通行密钥登录" }}
          </button>
          <div
            v-if="data.oidc || data.github"
            class="providers"
            :inert="!!busy"
          >
            <a v-if="data.oidc" class="uiBtn" href="/api/auth/oidc/start"
              ><Globe2 />SSO 登录</a
            >
            <a v-if="data.github" class="uiBtn" href="/api/auth/github/start">
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path
                  d="M12 .7a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2.14c-3.21.7-3.89-1.36-3.89-1.36-.52-1.34-1.28-1.7-1.28-1.7-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.95.1-.75.4-1.25.73-1.54-2.56-.29-5.25-1.28-5.25-5.7 0-1.26.45-2.29 1.19-3.1-.12-.3-.52-1.47.11-3.06 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.06.74.81 1.19 1.84 1.19 3.1 0 4.43-2.7 5.4-5.27 5.69.42.36.79 1.06.79 2.15v3.16c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .7Z"
                />
              </svg>
              GitHub 登录
            </a>
          </div>
          <button
            class="passwordToggle"
            :aria-expanded="passwordOpen"
            aria-controls="passwordForm"
            :disabled="!!busy"
            @click="togglePassword"
          >
            <KeyRound />{{ passwordOpen ? "收起密码登录" : "使用账号密码登录"
            }}<ChevronDown />
          </button>
        </div>
        <div
          v-if="data"
          id="passwordForm"
          class="fold"
          :class="{ open: register || passwordOpen }"
          :inert="!register && !passwordOpen"
        >
          <div>
            <form
              class="formStack loginForm"
              @submit.prevent="
                login(setup ? 'setup' : register ? 'register' : 'login')
              "
            >
              <label v-if="setup && !initialCode" class="field">
                <span>一次性配对码</span>
                <input
                  v-model="code"
                  required
                  type="password"
                  autocomplete="off"
                  placeholder="从数据目录的 setup-code 文件读取"
                />
                <small
                  >Docker：<code
                    >docker compose exec sub-egress cat
                    /app/data/setup-code</code
                  ></small
                >
              </label>
              <label class="field">
                <span>登录用户名</span>
                <input
                  v-model="username"
                  required
                  :minlength="register ? 3 : 1"
                  :maxlength="register ? 32 : 256"
                  :pattern="register ? '[a-z0-9_\\-]{3,32}' : undefined"
                  autocomplete="username"
                  placeholder="输入用户名"
                />
              </label>
              <label class="field">
                <span>密码 <small v-if="register">至少 12 个字符</small></span>
                <span class="passwordInput">
                  <input
                    v-model="password"
                    :type="showPassword ? 'text' : 'password'"
                    :autocomplete="
                      register ? 'new-password' : 'current-password'
                    "
                    :minlength="register ? 12 : 1"
                    :maxlength="register ? 256 : 4096"
                    required
                    placeholder="输入密码"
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
              </label>
              <label v-if="register" class="field">
                <span>确认密码</span>
                <input
                  v-model="confirmPassword"
                  :type="showPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  minlength="12"
                  maxlength="256"
                  required
                  placeholder="再次输入密码"
                />
              </label>
              <button class="uiBtn primary loginSubmit" :disabled="!!busy">
                <span>{{
                  busy && busy !== "passkey" && busy !== "local"
                    ? "正在处理…"
                    : setup
                      ? "创建并进入工作台"
                      : register
                        ? "创建账号"
                        : "登录"
                }}</span><ArrowRight />
              </button>
            </form>
          </div>
        </div>
        <p v-if="failure" class="notice error" role="alert">
          <AlertCircle />{{ failure }}
        </p>
        <button
          v-if="data?.local && !register"
          class="localLogin"
          :disabled="!!busy"
          @click="login('local')"
        >
          <KeyRound />使用本地管理员身份进入
        </button>
        <button
          v-if="data?.registration && !setup"
          :disabled="!!busy"
          class="modeSwitch"
          type="button"
          @click="toggleMode"
        >
          {{ register ? "已有账号？返回登录" : "没有账号？创建一个" }}
        </button>
      </div>
    </div>
  </main>
</template>

<style scoped>
.loginPage {
  display: grid;
  grid-template-columns: 46% minmax(0, 1fr);
  width: 100%;
  max-width: none;
  min-height: 100dvh;
  margin: 0;
  padding: 0;
  background: var(--paper);
}
.loginShell {
  display: grid;
  place-items: center;
  padding: 40px;
  min-width: 0;
}
.loginIntro {
  position: relative;
  display: grid;
  place-items: center;
  margin: 18px 0 18px 18px;
  border-radius: 32px;
  overflow: hidden;
  background:
    radial-gradient(ellipse at 5% 4%, #2754af88, transparent 45%),
    radial-gradient(ellipse at 80% 70%, #1e54cf99, transparent 53%),
    linear-gradient(160deg, #081534, #0a2158 65%, #050d28);
  color: #fff;
}
.routes {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  fill: none;
  overflow: visible;
}
.packet {
  animation: transit 6s linear infinite;
}
@keyframes transit {
  to {
    stroke-dashoffset: -100.4;
  }
}
.brandLockup {
  position: absolute;
  top: 30%;
  transform: translateY(-50%);
  text-align: center;
}
.brandLockup p {
  color: #d3e4ff;
  font-size: 16px;
  letter-spacing: 0.18em;
  margin-top: 12px;
}
.loginBrand {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: clamp(32px, 3.6vw, 56px);
  font-weight: 720;
  letter-spacing: -0.045em;
}
.loginBrand > svg {
  width: 1.16em;
  height: 1.16em;
  padding: 0.21em;
  border-radius: 0.32em;
  background: linear-gradient(140deg, #ffffff35, #5484ff22);
  border: 1px solid #ffffff50;
  box-shadow:
    inset 0 1px 8px #cbf6ff33,
    0 0 36px #509cff55;
  color: #bcf5ff;
}
.loginCard {
  display: flex;
  flex-direction: column;
  min-width: 0;
  width: min(100%, 410px);
}
.loginHeading > span {
  color: var(--accent);
  font-size: 11px;
  font-weight: 650;
}
.loginHeading h2 {
  margin: 5px 0 7px;
  color: var(--ink);
  font-size: 30px;
  font-weight: 720;
  letter-spacing: -0.6px;
}
.loginHeading p {
  margin: 0;
  font-size: 15px;
  line-height: 1.65;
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
.loginSubmit {
  width: 100%;
  height: 42px;
  margin-top: 3px;
}
.loginSubmit span {
  flex: 1;
  text-align: center;
}
.loginSubmit > svg {
  margin-right: 2px;
}
.methods {
  display: grid;
  gap: 14px;
  margin-top: 30px;
}
.methods .uiBtn {
  height: 48px;
  font-size: 15px;
}
.methods .passkey {
  height: 56px;
  font-size: 17px;
}
.passkey svg {
  width: 23px;
  height: 23px;
}
.providers {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 12px;
}
.passwordToggle {
  justify-self: center;
  color: var(--muted);
  gap: 7px;
  margin-top: 6px;
  font-size: 13px;
}
.passwordToggle:hover {
  color: var(--accent);
}
.passwordToggle svg {
  width: 15px;
  height: 15px;
}
.passwordToggle svg:last-child {
  transition: transform 0.25s;
}
.passwordToggle[aria-expanded="true"] svg:last-child {
  transform: rotate(180deg);
}
.fold {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 0.3s cubic-bezier(0.2, 0.7, 0.2, 1),
    opacity 0.2s;
}
.fold.open {
  grid-template-rows: 1fr;
  opacity: 1;
}
.fold > div {
  min-height: 0;
  overflow: hidden;
}
.loginForm {
  padding: 4px;
  margin: 10px 0 0;
}
.notice {
  margin-top: 16px;
}
@media (prefers-reduced-motion: reduce) {
  .packet {
    animation: none;
  }
  .fold,
  .passwordToggle svg:last-child {
    transition: none;
  }
}
.localLogin {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 100%;
  margin-top: 13px;
  padding: 10px;
  border: 1px dashed var(--edge);
  border-radius: 10px;
  color: var(--muted);
  font-size: 12px;
}
.localLogin:hover {
  border-color: var(--accent);
  background: var(--tint);
  color: var(--accent);
}
.localLogin svg {
  width: 15px;
  height: 15px;
}
.modeSwitch {
  align-self: center;
  margin-top: 13px;
  color: var(--accent);
  font-size: 11px;
}
@media (max-width: 820px) {
  .loginPage {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: clamp(180px, 38svh, 370px) 1fr;
    background: #091c46;
  }
  .loginIntro {
    margin: 0;
    border-radius: 0;
  }
  .brandLockup {
    top: 29%;
    padding-top: env(safe-area-inset-top);
    text-align: center;
  }
  .routes {
    width: min(110%, 58svh);
    height: auto;
    inset: auto auto 0 50%;
    transform: translate(-46%, 17%);
  }
  .loginBrand {
    justify-content: center;
    font-size: clamp(24px, 7vw, 32px);
    gap: 10px;
  }
  .loginShell {
    position: relative;
    margin-top: -26px;
    border-radius: 26px 26px 0 0;
    background: var(--paper);
    padding: clamp(24px, 5svh, 52px) clamp(20px, 6vw, 36px)
      calc(24px + env(safe-area-inset-bottom));
    align-items: start;
  }
  .brandLockup p {
    font-size: 13px;
    margin-top: 8px;
  }
  .loginHeading {
    text-align: center;
  }
  .loginHeading h2 {
    margin-top: 0;
    font-size: 26px;
  }
  .loginHeading p,
  .passwordToggle {
    font-size: 14px;
  }
  .methods {
    gap: 14px;
    margin-top: clamp(20px, 3.6svh, 32px);
  }
  .methods .uiBtn {
    border-radius: 14px;
    height: 52px;
    font-size: 16px;
  }
  .methods .passkey {
    height: 58px;
    font-size: 17px;
  }
  .providers {
    grid-auto-flow: row;
    gap: 14px;
  }
  .passwordToggle,
  .loginSubmit {
    min-height: 48px;
  }
  .loginForm input {
    font-size: 16px;
  }
}
@media (max-width: 820px) and (max-height: 680px) {
  .loginPage {
    grid-template-rows: 31svh 1fr;
  }
  .loginShell {
    padding-block-start: 20px;
  }
  .methods,
  .providers {
    gap: 10px;
    grid-auto-flow: row;
  }
  .providers {
    grid-auto-flow: column;
  }
  .routes {
    transform: translate(-46%, 22%);
  }
}
</style>
