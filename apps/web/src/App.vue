<script setup lang="ts">
import {
  AlertCircle,
  BookOpen,
  CornerDownLeft,
  LogOut,
  Moon,
  PanelLeft,
  RadioTower,
  RefreshCw,
  Search,
  ShieldAlert,
  Sun,
} from "@lucide/vue";
import {
  computed,
  nextTick,
  onUnmounted,
  ref,
  watch,
  watchEffect,
  type Component,
} from "vue";
import { useRouter } from "vue-router";
import Modal from "@egress/ui/Modal.vue";
import Login from "./Login.vue";
import { logout, pages, request, useUI, useWorkspace } from "./state";

const ui = useUI();
const router = useRouter();
const palette = ref(false),
  keyword = ref(""),
  activeIndex = ref(0),
  paletteInput = ref<HTMLInputElement>();
function shortcut(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    openPalette();
  }
}
window.addEventListener("keydown", shortcut);
onUnmounted(() => window.removeEventListener("keydown", shortcut));
const { data, error, isFetching, refetch } = useWorkspace();
type Destination = {
  url: string;
  label: string;
  icon: Component;
  section: string;
};
const choices = ["system", "light", "dark"] as const;
const media = matchMedia("(prefers-color-scheme:dark)");
function syncTheme() {
  ui.dark =
    data.value?.theme === "system"
      ? media.matches
      : data.value?.theme === "dark";
}
media.addEventListener("change", syncTheme);
watch(() => data.value?.theme, syncTheme, { immediate: true });
async function cycle() {
  const theme =
    choices[(choices.indexOf(data.value?.theme ?? "system") + 1) % 3];
  await request("theme", "PUT", { theme });
  await refetch();
}
watchEffect(() => {
  document.documentElement.classList.toggle("dark", ui.dark);
  localStorage.setItem("mode", ui.dark ? "dark" : "light");
});
const destinations = computed(() => {
  const visible: Destination[] = [];
  let currentSection = "工作台";
  for (const [url, label, icon, section] of pages) {
    if (section) currentSection = section;
    if (url.startsWith("/admin") && data.value?.me.role !== "admin") continue;
    visible.push({ url, label, icon, section: currentSection });
  }
  visible.push({
    url: "/docs",
    label: "接口文档",
    icon: BookOpen,
    section: "帮助",
  });
  const query = keyword.value.trim().toLowerCase();
  return query
    ? visible.filter((item) =>
        `${item.label} ${item.section}`.toLowerCase().includes(query),
      )
    : visible;
});
watch(keyword, () => (activeIndex.value = 0));
watch(palette, async (open) => {
  if (open) {
    await nextTick();
    paletteInput.value?.focus();
  }
});
function openPalette() {
  keyword.value = "";
  activeIndex.value = 0;
  palette.value = true;
}
function go(url: string) {
  palette.value = false;
  keyword.value = "";
  void router.push(url);
}
function paletteKeys(event: KeyboardEvent) {
  const count = destinations.value.length;
  if (!count) return;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    activeIndex.value = (activeIndex.value + 1) % count;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    activeIndex.value = (activeIndex.value - 1 + count) % count;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    const destination = destinations.value[activeIndex.value];
    if (destination) go(destination.url);
  }
}
</script>

<template>
  <Login v-if="error && 'status' in error && error.status === 401" />
  <div v-else class="shell" :class="{ compact: ui.compact }">
    <aside>
      <div class="brand">
        <RadioTower /><strong>sub-egress</strong>
        <button @click="ui.compact = !ui.compact" aria-label="切换侧栏">
          <PanelLeft />
        </button>
      </div>
      <button class="jump" aria-label="搜索或跳转" @click="openPalette">
        <Search /><span>搜索或跳转</span><small class="ml-auto">⌘ K</small>
      </button>
      <Modal
        v-model="palette"
        title="快速导航"
        description="搜索页面名称或按方向键选择，按 Enter 打开。"
        size="md"
      >
        <div class="palette">
          <label class="paletteSearch">
            <Search />
            <input
              ref="paletteInput"
              v-model="keyword"
              placeholder="搜索页面…"
              aria-label="搜索页面"
              autocomplete="off"
              @keydown="paletteKeys"
            />
            <kbd>Esc</kbd>
          </label>
          <div class="paletteMeta">
            <span>{{ destinations.length }} 个页面入口</span>
            <span><kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>Enter</kbd> 打开</span>
          </div>
          <div v-if="destinations.length" class="paletteList">
            <button
              v-for="(item, index) in destinations"
              :key="item.url"
              type="button"
              class="paletteItem"
              :class="{ active: index === activeIndex }"
              @mouseenter="activeIndex = index"
              @click="go(item.url)"
            >
              <span class="paletteIcon"><component :is="item.icon" /></span>
              <span class="paletteCopy"
                ><strong>{{ item.label }}</strong
                ><small>{{ item.section }}</small></span
              >
              <span v-if="index === activeIndex" class="paletteEnter"
                >打开<CornerDownLeft
              /></span>
            </button>
          </div>
          <div v-else class="emptyState paletteEmpty">
            <Search /><strong>没有匹配的页面</strong>
            <p>换一个关键词，或按 Esc 关闭快速导航。</p>
          </div>
        </div>
      </Modal>
      <nav>
        <template v-for="[path, label, icon, section] in pages" :key="path">
          <template
            v-if="!path.startsWith('/admin') || data?.me.role === 'admin'"
          >
            <small v-if="section">{{ section }}</small>
            <RouterLink
              :to="path"
              :title="label"
              :class="{
                'router-link-active':
                  path.startsWith('/security/') &&
                  $route.path.startsWith('/security/'),
              }"
              ><component :is="icon" /><span>{{ label }}</span></RouterLink
            >
          </template>
        </template>
        <RouterLink to="/docs"><BookOpen /><span>接口文档</span></RouterLink>
      </nav>
      <footer>
        <button @click="cycle" aria-label="切换主题">
          <Sun v-if="ui.dark" /><Moon v-else /><span>{{
            data?.theme === "system"
              ? "跟随系统"
              : ui.dark
                ? "深色模式"
                : "浅色模式"
          }}</span>
        </button>
        <div class="person">
          <b>{{ data?.me.username[0]?.toUpperCase() }}</b>
          <span
            >{{ data?.me.username
            }}<small>{{
              data?.me.role === "admin" ? "管理员" : "成员"
            }}</small></span
          >
          <button
            class="ml-auto"
            aria-label="退出登录"
            title="退出登录"
            @click="logout"
          >
            <LogOut />
          </button>
        </div>
      </footer>
    </aside>
    <main>
      <header>
        <h1>{{ $route.name }}</h1>
        <button class="mobileLogout" @click="logout" aria-label="退出登录">
          <LogOut />
        </button>
        <button aria-label="刷新" title="刷新工作台" @click="refetch()">
          <RefreshCw :class="{ 'animate-spin': isFetching }" />
        </button>
      </header>
      <section v-if="error" class="appState errorState">
        <AlertCircle />
        <h2>工作台加载失败</h2>
        <p>请检查网络连接和服务状态，然后重试。</p>
        <button class="uiBtn primary" @click="refetch()">
          <RefreshCw />重新加载
        </button>
      </section>
      <section
        v-else-if="
          data && $route.path.startsWith('/admin') && data.me.role !== 'admin'
        "
        class="appState"
      >
        <ShieldAlert />
        <h2>仅管理员可以访问</h2>
        <p>当前账号没有平台管理权限，请返回工作台。</p>
        <RouterLink class="uiBtn primary" to="/">返回概览</RouterLink>
      </section>
      <RouterView v-else-if="data" :key="$route.path" :model="data" />
      <div v-else class="appLoading">
        <RefreshCw class="spin" /><span>正在加载工作台…</span>
      </div>
    </main>
  </div>
</template>

<style scoped>
.palette {
  display: grid;
  gap: 13px;
}
.paletteSearch {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 44px;
  padding: 0 12px;
  border: 1px solid var(--edge);
  border-radius: 11px;
  background: var(--bg);
  color: var(--muted);
}
.paletteSearch:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--tint);
}
.paletteSearch > svg {
  width: 17px;
  height: 17px;
}
.paletteSearch input {
  flex: 1;
  min-width: 0;
  height: 40px;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
  font: 450 14px system-ui;
}
kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 21px;
  padding: 0 6px;
  border: 1px solid var(--edge);
  border-radius: 5px;
  background: var(--paper);
  color: var(--muted);
  font: 500 10px system-ui;
}
.paletteMeta {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  color: var(--muted);
  font-size: 11px;
}
.paletteMeta span:last-child {
  display: flex;
  align-items: center;
  gap: 4px;
}
.paletteList {
  display: grid;
  gap: 3px;
  max-height: min(50dvh, 430px);
  margin: 0 -5px -5px;
  padding: 5px;
  overflow: auto;
}
.paletteItem {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  padding: 9px 10px;
  border-radius: 10px;
  text-align: left;
}
.paletteItem.active {
  background: var(--tint);
}
.paletteIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: var(--bg);
  color: var(--accent);
}
.paletteItem.active .paletteIcon {
  background: var(--paper);
}
.paletteIcon svg {
  width: 17px;
  height: 17px;
}
.paletteCopy {
  display: grid;
  flex: 1;
  gap: 2px;
  min-width: 0;
}
.paletteCopy strong {
  color: var(--ink);
  font-size: 13px;
  font-weight: 630;
}
.paletteCopy small {
  color: var(--muted);
  font-size: 10px;
}
.paletteEnter {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--accent);
  font-size: 10px;
}
.paletteEnter svg {
  width: 13px;
  height: 13px;
}
.paletteEmpty {
  padding-block: 34px;
}
.appState {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 48px 24px;
  text-align: center;
}
.appState > svg {
  width: 32px;
  height: 32px;
  margin-bottom: 4px;
  color: var(--accent);
}
.appState h2 {
  margin: 0;
  color: var(--ink);
}
.appState p {
  margin: 0 0 10px;
}
.appLoading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 260px;
  color: var(--muted);
  font-size: 13px;
}
.appLoading svg {
  width: 18px;
  height: 18px;
  color: var(--accent);
}
@media (max-width: 640px) {
  .paletteMeta span:last-child {
    display: none;
  }
}
</style>
