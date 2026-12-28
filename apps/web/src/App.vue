<script setup lang="ts">
import {
  AlertCircle,
  BookOpen,
  CornerDownLeft,
  LogOut,
  Monitor,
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
  onMounted,
  onUnmounted,
  ref,
  watch,
  watchEffect,
  type Component,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  PopoverRoot,
  PopoverTrigger,
  PopoverPortal,
  PopoverContent,
} from "reka-ui";
import { useQueryClient } from "@tanstack/vue-query";
import type { Workspace } from "@egress/contracts";
import Modal from "@egress/ui/Modal.vue";
import AccountAvatar from "./AccountAvatar.vue";
import {
  loginTicket,
  logout,
  pages,
  request,
  useUI,
  useWorkspace,
} from "./state";

const ui = useUI();
const router = useRouter();
const route = useRoute();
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
const { data, error, refetch } = useWorkspace();
const appVersion = ref("");
onMounted(async () => {
  try {
    const res = (await request("version")) as { version?: string };
    if (res?.version) appVersion.value = res.version;
  } catch {
    // 忽略版本号拉取失败
  }
});
const navBadges = computed(() => {
  const model = data.value;
  const empty: Record<string, { text?: string; dot?: "ok" | "warn" | "bad" }> = {};
  if (!model) return empty;
  const total = model.nodes.length;
  const tested = model.nodes.filter((n) => Boolean(n.latency)).length;
  const healthy = model.nodes.filter((n) => n.latency?.endsWith(" ms")).length;
  const dot: "ok" | "warn" | "bad" | undefined = !total
    ? undefined
    : !tested
      ? "warn"
      : healthy === 0
        ? "bad"
        : healthy === total
          ? "ok"
          : "warn";
  const badges: Record<string, { text?: string; dot?: "ok" | "warn" | "bad" }> = {
    "/sources": { text: String(model.sources.length) },
    "/nodes": { text: String(total) },
    "/diagnosis": { dot },
  };
  return badges;
});
const unauthorized = computed(
  () => error.value && "status" in error.value && error.value.status === 401,
);
watch(
  [router.currentRoute, unauthorized, data],
  ([route, denied, model]) => {
    if (!route.matched.length || route.path === "/setup" || loginTicket.value)
      return;
    if (denied) {
      if (route.path !== "/login") {
        if (route.path !== "/")
          sessionStorage.setItem("loginReturn", route.fullPath);
        void router.replace("/login");
      }
      return;
    }
    if (!model) return;
    const back = sessionStorage.getItem("loginReturn");
    sessionStorage.removeItem("loginReturn");
    if (route.path !== "/" && route.path !== "/login") return;
    if (back && /^\/(?!\/)/.test(back) && !back.includes("\\")) {
      const target = router.resolve(back);
      if (target.name && !["/login", "/setup", "/"].includes(target.path)) {
        void router.replace(target.fullPath);
        return;
      }
    }
    if (route.path === "/login") void router.replace("/");
  },
  { immediate: true },
);
type Destination = {
  url: string;
  label: string;
  icon: Component;
  section: string;
};
const themes = {
  system: { label: "跟随系统", icon: Monitor },
  light: { label: "浅色模式", icon: Sun },
  dark: { label: "深色模式", icon: Moon },
};
type Theme = keyof typeof themes;
const client = useQueryClient();
const themeOpen = ref(false),
  savingTheme = ref(false),
  themeError = ref("");
const stored = localStorage.getItem("mode");
const localTheme = ref<Theme>(
  stored === "dark" || stored === "light" ? stored : "system",
);
const theme = computed(() => data.value?.theme ?? localTheme.value);
const media = matchMedia("(prefers-color-scheme:dark)");
const systemDark = ref(media.matches);
function syncTheme() {
  systemDark.value = media.matches;
}
media.addEventListener("change", syncTheme);
onUnmounted(() => media.removeEventListener("change", syncTheme));
async function saveTheme(choice: Theme) {
  if (savingTheme.value) return;
  if (choice === data.value?.theme) {
    themeOpen.value = false;
    return;
  }
  savingTheme.value = true;
  themeError.value = "";
  try {
    await request("theme", "PUT", { theme: choice });
    await client.cancelQueries({ queryKey: ["workspace"] });
    client.setQueryData<Workspace>(
      ["workspace"],
      (current) => current && { ...current, theme: choice },
    );
    localTheme.value = choice;
    themeOpen.value = false;
  } catch {
    themeError.value = "主题保存失败，请稍后重试。";
  } finally {
    savingTheme.value = false;
  }
}
watch(theme, (value) => localStorage.setItem("mode", value));
watchEffect(() => {
  document.documentElement.classList.toggle(
    "dark",
    theme.value === "system" ? systemDark.value : theme.value === "dark",
  );
});
// 页头眉标：当前页所在导航分组 / Eyebrow: nav section of the current page
const pageSection = computed(() => {
  const path = route.path.startsWith("/security/")
    ? "/security/profile"
    : route.path;
  let current = "";
  for (const [url, , , section] of pages) {
    if (section) current = section;
    if (url === path) return current;
  }
  return path === "/docs" ? "帮助" : "";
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
  <RouterView v-if="$route.path === '/login' || $route.path === '/setup'" />
  <div
    v-else-if="unauthorized || (!data && !error)"
    class="appLoading"
    role="status"
  >
    正在加载…
  </div>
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
              ><component :is="icon" /><span>{{ label }}</span
              ><em v-if="navBadges[path]?.text" class="navCount">{{
                navBadges[path].text
              }}</em
              ><i
                v-if="navBadges[path]?.dot"
                class="navDot"
                :class="navBadges[path].dot"
              ></i
            ></RouterLink>
          </template>
        </template>
        <RouterLink to="/docs"><BookOpen /><span>接口文档</span></RouterLink>
      </nav>
      <footer>
        <PopoverRoot v-model:open="themeOpen" @update:open="themeError = ''">
          <PopoverTrigger as-child>
            <button
              :disabled="!data"
              :aria-label="`选择主题，当前${themes[theme].label}`"
              :title="themes[theme].label"
            >
              <component :is="themes[theme].icon" /><span>{{
                themes[theme].label
              }}</span
              ><em v-if="appVersion" class="navVer">v{{ appVersion }}</em>
            </button>
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent
              side="top"
              align="start"
              :side-offset="6"
              :collision-padding="10"
              aria-label="外观主题"
              style="z-index: 120"
            >
              <div class="themeCards" :aria-busy="savingTheme">
                <button
                  v-for="(option, value) in themes"
                  :key="value"
                  class="themeCard"
                  :aria-label="option.label"
                  :aria-pressed="theme === value"
                  :disabled="savingTheme"
                  @click="saveTheme(value)"
                >
                  <span
                    class="themePreview"
                    :class="value"
                    aria-hidden="true"
                  ></span>
                  <span>{{
                    value === "system" ? "系统" : option.label.slice(0, 2)
                  }}</span>
                </button>
                <p v-if="themeError" role="alert">{{ themeError }}</p>
              </div>
            </PopoverContent>
          </PopoverPortal>
        </PopoverRoot>
        <div class="person">
          <RouterLink
            to="/security/profile"
            class="avatarLink"
            title="个人资料"
            aria-label="个人资料"
            active-class=""
            exact-active-class=""
          >
            <AccountAvatar
              :username="data?.me.displayName || data?.me.username || ''"
              :url="data?.me.avatarUrl"
            />
          </RouterLink>
          <span
            >{{ data?.me.displayName || data?.me.username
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
        <div class="pageTitle">
          <span v-if="pageSection" class="eyebrow">{{ pageSection }}</span>
          <h1>{{ $route.name }}</h1>
        </div>
        <button class="mobileLogout" @click="logout" aria-label="退出登录">
          <LogOut />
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
.navCount {
  margin-left: auto;
  padding: 0 2px;
  font-size: 11px;
  font-weight: 560;
  font-style: normal;
  font-variant-numeric: tabular-nums;
  font-family: var(--font-mono);
  color: var(--muted);
  min-width: 0;
}
.router-link-active .navCount {
  color: var(--accent);
}
.navDot {
  margin-left: auto;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
}
.navDot.ok {
  background: var(--ok);
}
.navDot.warn {
  background: var(--warn);
}
.navDot.bad {
  background: var(--bad);
}
.navVer {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: var(--radius-xs);
  font-size: 10.5px;
  font-weight: 550;
  font-style: normal;
  font-family: var(--font-mono);
  color: var(--muted);
  border: 1px solid var(--edge-soft);
}
.themeCards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  width: min(209px, calc(100vw - 20px));
  padding: 8px;
  gap: 6px;
  border: 1px solid var(--edge);
  border-radius: 14px;
  background: var(--paper);
  box-shadow:
    0 8px 24px #1a18122e,
    0 2px 6px #1a18120a;
}
.themeCards p {
  grid-column: 1/-1;
  font-size: 12px;
}
.themeCard {
  display: grid;
  grid-template-columns: 1fr;
  justify-items: stretch;
  gap: 5px;
  padding: 4px 4px 5px;
  border: 1px solid transparent;
  border-radius: 8px;
  cursor: pointer;
  text-align: center;
  font-size: 12px;
  font-weight: 600;
}
.themeCard:hover {
  background: var(--bg);
}
.themeCard[aria-pressed="true"] {
  border-color: var(--accent);
  background: var(--tint);
  color: var(--accent);
}
.themeCard:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.themePreview {
  width: 100%;
  position: relative;
  overflow: hidden;
  aspect-ratio: 1.55;
  border-radius: var(--radius-sm);
  background: #ecebe5;
}
.themePreview::before,
.themePreview::after {
  content: "";
  position: absolute;
  inset: 0;
  background:
    linear-gradient(#c94416 0 0) 5% 25%/18% 10% no-repeat,
    linear-gradient(#9c998e75 0 0) 5% 47%/18% 6% no-repeat,
    linear-gradient(#9c998e75 0 0) 5% 64%/18% 6% no-repeat,
    linear-gradient(#74726a 0 0) 46% 17%/28% 7% no-repeat,
    linear-gradient(var(--panel) 0 0) 85% 60%/60% 52% no-repeat,
    linear-gradient(90deg, var(--panel) 26%, var(--canvas) 26%);
}
.themePreview::before {
  --panel: #fcfbf8;
  --canvas: #f2f1ec;
}
.themePreview::after {
  --panel: #1a1917;
  --canvas: #11110f;
}
.themePreview.light::after {
  display: none;
}
.themePreview.system::after {
  clip-path: polygon(60% 0, 100% 0, 100% 100%, 40% 100%);
}
.avatarLink {
  flex: 0 0 32px;
  padding: 0;
  border-radius: 50%;
}
.avatarLink:hover {
  outline: 2px solid var(--accent);
}
.person > span {
  text-overflow: ellipsis;
}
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
