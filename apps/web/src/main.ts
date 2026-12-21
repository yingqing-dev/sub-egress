import { createApp } from "vue";
import { createPinia } from "pinia";
import { VueQueryPlugin } from "@tanstack/vue-query";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import Page from "./Page.vue";
import { loginTicket, pages, securityTabs } from "./state";
import Login from "./Login.vue";
import "./style.css";
import "./manage.css";
const query = new URLSearchParams(location.search);
if (
  location.pathname === "/login" &&
  (query.has("ticket") || query.has("临时密钥"))
) {
  loginTicket.value = query.get("ticket") || query.get("临时密钥") || "invalid";
  history.replaceState(null, "", "/login");
}
const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/login", name: "登录", component: Login },
    { path: "/setup", name: "首次设置", component: Login },
    ...pages.map(([path, name]) => ({ path, name, component: Page })),
    ...securityTabs.slice(1).map(([slug, name]) => ({
      path: "/security/" + slug,
      name,
      component: Page,
    })),
    { path: "/docs", name: "接口文档", component: Page },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});
createApp(App).use(createPinia()).use(router).use(VueQueryPlugin).mount("#app");
