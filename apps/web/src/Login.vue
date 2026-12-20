<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { startAuthentication } from "@simplewebauthn/browser";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Fingerprint,
  Globe2,
  KeyRound,
  RadioTower,
  Route,
  Server,
  ShieldCheck,
} from "@lucide/vue";
import { request, useOptions } from "./state";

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
  busy = ref(false),
  signup = ref(false);
const register = computed(() => signup.value || setup.value);
function toggleMode() {
  signup.value = !signup.value;
  failure.value = "";
  password.value = "";
  confirmPassword.value = "";
}
async function login(mode: string) {
  failure.value = "";
  if (register.value && password.value !== confirmPassword.value) {
    failure.value = "两次输入的密码不一致。";
    return;
  }
  busy.value = true;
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
      error instanceof Error ? error.message : "登录失败，请稍后重试";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="loginPage">
    <div class="loginShell">
      <div class="loginIntro">
        <div class="introBrand"><RadioTower />sub-egress</div>
        <div class="introCopy">
          <span>订阅聚合与出站调度</span>
          <h1>一个入口，管理你的所有网络出口。</h1>
          <p>聚合并清洗订阅源，为不同设备生成清晰、稳定、可追溯的代理配置。</p>
        </div>
        <div class="introFeatures">
          <div>
            <span><Route /></span>
            <p>
              <strong>智能分流</strong
              ><small>按业务、地区和客户端选择出口</small>
            </p>
          </div>
          <div>
            <span><Server /></span>
            <p>
              <strong>多端订阅</strong
              ><small>Clash、Stash、FlClash 与 Sing-box</small>
            </p>
          </div>
          <div>
            <span><ShieldCheck /></span>
            <p>
              <strong>独立账号</strong
              ><small>一人一令牌，权限与规则相互隔离</small>
            </p>
          </div>
        </div>
        <small class="introFoot">sub-egress · 2.1</small>
      </div>

      <div class="loginCard">
        <div class="loginBrand"><RadioTower /><strong>sub-egress</strong></div>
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
          <span>{{ register ? "创建本地账号" : "欢迎回来" }}</span>
          <h2>{{ register ? "创建工作台账号" : "登录工作台" }}</h2>
          <p>
            {{
              register
                ? "注册后即可创建独立的设备订阅。"
                : "使用账号密码、通行密钥或已绑定的第三方身份进入。"
            }}
          </p>
        </div>
        <form
          v-if="data"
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
                >docker compose exec sub-egress cat /app/data/setup-code</code
              ></small
            >
          </label>
          <label class="field">
            <span>用户名</span>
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
                :autocomplete="register ? 'new-password' : 'current-password'"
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
          <p v-if="failure" class="notice error" role="alert">
            <AlertCircle />{{ failure }}
          </p>
          <button class="uiBtn primary loginSubmit" :disabled="busy">
            <span>{{
              busy
                ? "正在处理…"
                : setup
                  ? "创建并进入工作台"
                  : register
                    ? "创建账号"
                    : "登录"
            }}</span><ArrowRight />
          </button>
        </form>

        <div v-if="data && !setup" class="otherLogin">
          <div><i></i><span>其他方式</span><i></i></div>
          <button class="uiBtn" :disabled="busy" @click="login('passkey')">
            <Fingerprint />使用通行密钥
          </button>
          <a v-if="data?.oidc" class="uiBtn" href="/api/auth/oidc/start"
            ><Globe2 />使用 SSO 登录</a
          >
          <a v-if="data?.github" class="uiBtn" href="/api/auth/github/start"
            ><Globe2 />使用 GitHub 登录</a
          >
        </div>
        <button
          v-if="data?.local"
          class="localLogin"
          :disabled="busy"
          @click="login('local')"
        >
          <KeyRound />使用本地管理员身份进入
        </button>
        <button
          v-if="data?.registration"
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
  place-items: center;
  width: 100%;
  max-width: none;
  min-height: 100dvh;
  margin: 0;
  padding: 24px;
}
.loginShell {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(360px, 0.95fr);
  width: min(940px, 100%);
  overflow: hidden;
  border: 1px solid var(--edge);
  border-radius: 24px;
  background: var(--paper);
  box-shadow: 0 28px 80px #0c244f24;
}
.loginIntro {
  display: flex;
  flex-direction: column;
  min-height: 610px;
  padding: 34px;
  background:
    radial-gradient(circle at 90% 5%, #4c85e36b, transparent 34%),
    linear-gradient(150deg, #102758, #173d84 58%, #2558bb);
  color: #fff;
}
.introBrand,
.loginBrand {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 17px;
  font-weight: 720;
  letter-spacing: -0.4px;
}
.introBrand > svg,
.loginBrand > svg {
  width: 34px;
  height: 34px;
  padding: 7px;
  border-radius: 10px;
  background: #fff;
  color: #1d4eb1;
}
.introCopy {
  margin-top: 74px;
}
.introCopy > span {
  display: inline-flex;
  padding: 5px 10px;
  border: 1px solid #ffffff35;
  border-radius: 99px;
  background: #ffffff12;
  color: #dfeaff;
  font-size: 11px;
  font-weight: 600;
}
.introCopy h1 {
  max-width: 410px;
  margin: 16px 0 14px;
  color: #fff;
  font-size: clamp(28px, 3.5vw, 39px);
  font-weight: 720;
  line-height: 1.23;
  letter-spacing: -1.2px;
}
.introCopy p {
  max-width: 390px;
  margin: 0;
  color: #c8d8f7;
  font-size: 13px;
  line-height: 1.75;
}
.introFeatures {
  display: grid;
  gap: 13px;
  margin-top: 38px;
}
.introFeatures > div {
  display: flex;
  align-items: center;
  gap: 11px;
}
.introFeatures span {
  display: grid;
  flex: none;
  place-items: center;
  width: 33px;
  height: 33px;
  border: 1px solid #ffffff24;
  border-radius: 9px;
  background: #ffffff12;
  color: #dce8ff;
}
.introFeatures svg {
  width: 16px;
  height: 16px;
}
.introFeatures p {
  display: grid;
  gap: 2px;
  margin: 0;
}
.introFeatures strong {
  font-size: 12px;
  font-weight: 620;
}
.introFeatures small {
  color: #b8cdef;
  font-size: 10px;
}
.introFoot {
  margin-top: auto;
  color: #9fbae7;
  font-size: 10px;
  letter-spacing: 0.2px;
}
.loginCard {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  padding: 40px 38px;
}
.loginBrand {
  display: none;
  margin-bottom: 26px;
}
.loginHeading > span {
  color: var(--accent);
  font-size: 11px;
  font-weight: 650;
}
.loginHeading h2 {
  margin: 5px 0 7px;
  color: var(--ink);
  font-size: 24px;
  font-weight: 720;
  letter-spacing: -0.6px;
}
.loginHeading p {
  margin: 0;
  font-size: 12px;
  line-height: 1.65;
}
.loginForm {
  margin-top: 24px;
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
.otherLogin {
  display: grid;
  gap: 8px;
  margin-top: 19px;
}
.otherLogin > div {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 2px;
  color: var(--muted);
  font-size: 10px;
}
.otherLogin i {
  flex: 1;
  height: 1px;
  background: var(--edge);
}
.otherLogin .uiBtn {
  width: 100%;
  min-height: 37px;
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
    align-items: start;
    padding: 16px;
  }
  .loginShell {
    grid-template-columns: 1fr;
    max-width: 460px;
  }
  .loginIntro {
    display: none;
  }
  .loginBrand {
    display: flex;
  }
  .loginCard {
    padding: 30px 25px;
  }
}
</style>
