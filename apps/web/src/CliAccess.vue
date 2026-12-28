<script setup lang="ts">
import { computed, ref, onMounted } from "vue";
import { Copy, KeyRound, Terminal } from "@lucide/vue";
import { releaseBase } from "@egress/contracts";
const edition = ref<"cli" | "full">("cli");
const origin = location.origin;
onMounted(() => {
  if (location.hash === "#cli")
    document.getElementById("cli")?.scrollIntoView();
});
const assets = ref<string[]>([]);
const tag = ref("");
const feedback = ref("");
const busy = ref(false);
const platforms = [
  ["darwin-arm64", "macOS · Apple Silicon"],
  ["linux-x64", "Linux · x64"],
  ["win32-x64.exe", "Windows · x64"],
] as const;
const downloads = computed(() =>
  platforms.flatMap(([platform, title]) => {
    const name = "sub-egress-" + edition.value + "-" + platform;
    if (
      !assets.value.includes(name) ||
      !assets.value.includes(name + ".sha256")
    )
      return [];
    return [
      { name, title, url: releaseBase + "/download/" + tag.value + "/" + name },
    ];
  }),
);
const prompt = computed(() =>
  [
    "从 " +
      releaseBase +
      (tag.value ? "/tag/" + tag.value : "/latest") +
      " 安装 sub-egress " +
      edition.value +
      " 版。核对系统和架构、对应清单与 SHA-256，使用发布包的安装脚本。如果已有同名程序，先核对版本和实际路径。",
    edition.value === "full"
      ? "需要本机服务时用 sub-egress serve 启动。"
      : "使用已有管理实例。",
    "运行 sub-egress version、sub-egress skill install 和 sub-egress skill status。管理源站为 " +
      origin +
      "。请让我在本机终端通过隐藏输入完成 sub-egress login --server " +
      origin +
      "，然后用 status 和 capabilities 验证授权。",
  ].join("\n"),
);
async function check() {
  busy.value = true;
  try {
    const r = await fetch(
      "https://api.github.com/repos/yingqing-dev/sub-egress/releases/latest",
      {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!r.ok) throw Error();
    const release = await r.json();
    if (!/^v\d+\.\d+\.\d+$/.test(release.tag_name)) throw Error();
    tag.value = release.tag_name;
    assets.value = release.assets.map((a: { name: string }) => a.name);
    feedback.value = "";
  } catch {
    feedback.value = "暂时无法读取版本，请查看发布页。";
  } finally {
    busy.value = false;
  }
}
async function copy() {
  try {
    await navigator.clipboard.writeText(prompt.value);
    feedback.value = "安装指引已复制。";
  } catch {
    feedback.value = "请选中下方指引手动复制。";
  }
}
</script>
<template>
  <section id="cli">
    <div class="panelHead">
      <div>
        <h2>CLI 与 Agent Skill</h2>
        <p>两个版本都提供管理命令和随包 Skill，安装后使用 sub-egress。</p>
      </div>
      <RouterLink class="uiBtn soft compact" to="/security/tokens"
        ><KeyRound />创建访问令牌</RouterLink
      >
    </div>
    <div class="editions">
      <button
        v-for="option in ['cli', 'full'] as const"
        :key="option"
        :aria-pressed="edition === option"
        @click="
          edition = option;
          feedback = '';
        "
      >
        <Terminal /><span
          ><strong>{{
            option === "cli" ? "管理已有实例" : "在本机运行服务"
          }}</strong
          ><small>{{
            option === "cli"
              ? "纯 CLI 版 · 连接工作台 API"
              : "完整版 · 含 Web 工作台和本地存储"
          }}</small></span
        >
      </button>
    </div>
    <div class="actions">
      <button class="uiBtn primary compact" @click="copy">
        <Copy />复制给 Agent
      </button>
      <button class="uiBtn soft compact" :disabled="busy" @click="check">
        {{ busy ? "查询中…" : "检查可用下载" }}
      </button>
      <a :href="releaseBase" target="_blank" rel="noreferrer">发布页 ↗</a>
      <span role="status">{{ feedback }}</span>
    </div>
    <div v-if="tag" class="actions">
      {{ tag }}<span v-if="!downloads.length">此版本暂无对应安装包</span>
      <span v-for="item of downloads" :key="item.name"
        ><a :href="item.url" rel="noreferrer">{{ item.title }}</a> ·
        <a :href="item.url + '.sha256'" rel="noreferrer">SHA-256</a></span
      >
    </div>
    <details>
      <summary>查看安装指引</summary>
      <pre>{{ prompt }}</pre>
    </details>
  </section>
</template>
<style scoped>
.editions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 235px), 1fr));
  gap: 12px;
  margin: 16px 0;
}
.editions button {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--edge);
  background: var(--bg);
  color: var(--ink);
  border-radius: var(--radius-md);
  text-align: left;
  cursor: pointer;
}
.editions button[aria-pressed="true"] {
  background: var(--tint);
  border-color: var(--accent);
}
.editions svg,
a {
  color: var(--accent);
}
.editions small {
  display: block;
  margin-top: 4px;
  color: var(--muted);
}
.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  margin-bottom: 12px;
}
.actions span a {
  display: inline-flex;
  padding: 0;
  height: auto;
  background: transparent;
}
.actions span {
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
  font-size: 12px;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  line-height: 1.7;
}
</style>
