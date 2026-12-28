<script setup lang="ts">
import CliAccess from "./CliAccess.vue";
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Braces,
  KeyRound,
  Link2,
  MonitorSmartphone,
  ShieldCheck,
} from "@lucide/vue";

const endpoints = [
  {
    method: "GET",
    path: "/c/{token}",
    title: "设备订阅",
    description:
      "按订阅令牌返回客户端配置，同时支持 HEAD 读取标题、更新周期和流量信息。",
    icon: Link2,
  },
  {
    method: "GET",
    path: "/api/workspace",
    title: "工作台数据",
    description:
      "返回当前账号可见的订阅源、节点和个人设置，可使用 Bearer API 密钥读取。",
    icon: Braces,
  },
  {
    method: "GET",
    path: "/health",
    title: "健康检查",
    description: "确认服务可以连接数据库，不需要身份凭据。",
    icon: Activity,
  },
];
const parameters = [
  ["target", "clash、flclash、stash、sing-box、base64", "clash", "输出格式"],
  ["client", "clash、stash、flclash", "自动判断", "客户端模板与兼容处理"],
  ["name", "任意文本", "个人订阅标题", "覆盖配置列表中的显示名称"],
  [
    "include_tailscale",
    "true 或 false",
    "false",
    "Clash 系配置是否包含内嵌 Tailscale",
  ],
  ["ts_hostname", "合法主机名", "节点默认值", "覆盖内嵌 Tailscale 主机名"],
  [
    "ts_interface",
    "1–63 位英文字母、数字、点、下划线或连字符",
    "不覆盖",
    "仅为 Clash 系 100.64.0.0/10 节点指定出站网卡（如 utun0），无需开启内嵌 Tailscale",
  ],
];
</script>

<template>
  <div class="docs pageStack">
    <section class="docsHero">
      <span class="heroIcon"><BookOpen /></span>
      <div>
        <span class="eyebrow">API REFERENCE</span>
        <h2>订阅与工作台 API</h2>
        <p>
          设备订阅使用个人令牌，自动化读取使用可单独撤销的 API
          密钥。两类凭据相互独立。
        </p>
      </div>
      <div class="heroActions">
        <RouterLink class="uiBtn soft" to="/devices"
          ><MonitorSmartphone />生成设备订阅</RouterLink
        >
        <RouterLink class="uiBtn" to="/security/tokens"
          ><KeyRound />管理密钥</RouterLink
        >
      </div>
    </section>

    <CliAccess />

    <section>
      <div class="panelHead">
        <div>
          <h2>接口概览</h2>
          <p>设备订阅、工作台读取和健康检查的常用入口。</p>
        </div>
      </div>
      <div class="endpointGrid">
        <article
          v-for="endpoint in endpoints"
          :key="endpoint.path"
          class="endpointCard"
        >
          <header>
            <span class="endpointIcon"><component :is="endpoint.icon" /></span>
            <span class="method">{{ endpoint.method }}</span>
          </header>
          <code>{{ endpoint.path }}</code>
          <strong>{{ endpoint.title }}</strong>
          <p>{{ endpoint.description }}</p>
        </article>
      </div>
    </section>

    <section>
      <div class="panelHead">
        <div>
          <div class="panelTitleRow">
            <h2>订阅参数</h2>
            <span class="countPill">{{ parameters.length }}</span>
          </div>
          <p>这些参数可以附加在 /c/{token} 地址后面，不影响原有令牌。</p>
        </div>
      </div>
      <div class="paramTableWrap">
        <table class="paramTable">
          <thead>
            <tr>
              <th>参数</th>
              <th>可选值</th>
              <th>默认</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in parameters" :key="row[0]">
              <td>
                <code>{{ row[0] }}</code>
              </td>
              <td>{{ row[1] }}</td>
              <td>{{ row[2] }}</td>
              <td>{{ row[3] }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <div class="docsNotes">
      <section class="docNote">
        <span class="summaryIcon"><ShieldCheck /></span>
        <div>
          <h2>凭据边界</h2>
          <p>
            订阅令牌只能获取设备配置，不能访问工作台。API 密钥可读写工作台、
            分流规则与订阅源配置（管理员密钥可修改平台规则），但不能操作密码、
            通行密钥、密钥管理、用户管理或轮换订阅令牌。
          </p>
        </div>
      </section>
      <section class="docNote">
        <span class="summaryIcon orange"><KeyRound /></span>
        <div>
          <h2>轮换规则</h2>
          <p>
            轮换订阅令牌会使旧设备链接失效；撤销 API
            密钥只影响对应的自动化调用。
          </p>
        </div>
      </section>
    </div>

    <RouterLink class="docsFooterLink" to="/security/tokens">
      <span
        ><KeyRound /><strong>创建或撤销 API 密钥</strong
        ><small>在账号安全中管理有期限的个人访问密钥。</small></span
      >
      <ArrowUpRight />
    </RouterLink>
  </div>
</template>

<style scoped>
.docs {
  grid-template-columns: minmax(0, 1fr);
}
.docsHero {
  display: flex;
  align-items: center;
  gap: 15px;
  flex-wrap: wrap;
}
.heroIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 14px;
  background: var(--tint);
  color: var(--accent);
}
.heroIcon svg {
  width: 23px;
  height: 23px;
}
.docsHero > div:nth-child(2) {
  flex: 1;
  min-width: 230px;
}
.eyebrow {
  color: var(--accent);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 1.2px;
}
.docsHero h2 {
  margin: 3px 0 4px;
  color: var(--ink);
  font-size: 20px;
}
.docsHero p {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
}
.heroActions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.endpointGrid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-top: 18px;
}
.endpointCard {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  padding: 15px;
  border: 1px solid var(--edge);
  border-radius: 13px;
  background: var(--bg);
}
.endpointCard header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0;
}
.endpointIcon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--edge);
  color: var(--accent);
}
.endpointIcon svg {
  width: 16px;
  height: 16px;
}
.method {
  padding: 2px 7px;
  border-radius: var(--radius-xs);
  border: 1px solid color-mix(in srgb, var(--ok) 35%, transparent);
  background: var(--ok-bg);
  color: var(--ok);
  font: 700 10px/1.5 var(--font-mono);
  letter-spacing: 0.08em;
}
.endpointCard code {
  margin-top: 3px;
  color: var(--accent);
  font: 600 12px/1.4 var(--font-mono);
  overflow-wrap: anywhere;
}
.endpointCard > strong {
  color: var(--ink);
  font-size: 13px;
}
.endpointCard p {
  margin: 0;
  font-size: 11px;
  line-height: 1.6;
}
.paramTableWrap {
  margin-top: 17px;
  overflow: auto;
  border: 1px solid var(--edge);
  border-radius: var(--radius-md);
}
.paramTable {
  width: 100%;
  border-collapse: collapse;
  white-space: nowrap;
  text-align: left;
}
.paramTable th {
  padding: 10px 14px;
  background: transparent;
  color: var(--muted);
  font: 600 10.5px/1.4 var(--font-mono);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  text-align: left;
}
.paramTable td {
  padding: 10px 14px;
  border-top: 1px solid var(--edge-soft);
  color: var(--muted);
  font-size: 12px;
}
.paramTable td:first-child {
  color: var(--ink);
}
.paramTable code {
  color: var(--accent);
  font: 600 11.5px/1.4 var(--font-mono);
}
.docsNotes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.docNote {
  display: flex;
  align-items: flex-start;
  gap: 11px;
}
.docNote h2 {
  margin: 0 0 4px;
  font-size: 14px;
}
.docNote p {
  margin: 0;
  font-size: 12px;
  line-height: 1.65;
}
.docNote code {
  color: var(--accent);
  font-size: 11px;
}
.docsFooterLink {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 17px 19px;
  border: 1px solid var(--edge);
  border-radius: 14px;
  background: var(--tint);
  color: var(--accent);
}
.docsFooterLink:hover {
  background: var(--tint);
  filter: brightness(0.98);
}
.docsFooterLink > span {
  display: grid;
  grid-template-columns: auto 1fr;
  column-gap: 9px;
  min-width: 0;
}
.docsFooterLink span > svg {
  grid-row: 1/3;
  align-self: center;
  width: 19px;
  height: 19px;
}
.docsFooterLink strong {
  font-size: 12px;
}
.docsFooterLink small {
  color: var(--muted);
  font-size: 11px;
}
.docsFooterLink > svg {
  flex: none;
  width: 17px;
  height: 17px;
}
:global(.dark) .method {
  background: var(--ok-bg);
  color: var(--ok);
}
@media (max-width: 900px) {
  .endpointGrid {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 650px) {
  .docsNotes {
    grid-template-columns: 1fr;
  }
}
</style>
