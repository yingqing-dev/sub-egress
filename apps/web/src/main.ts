import { createApp } from "vue";
import { createPinia } from "pinia";
import { VueQueryPlugin } from "@tanstack/vue-query";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import Page from "./Page.vue";
import { pages, securityTabs } from "./state";
import "./style.css";
import "./manage.css";
const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/setup", name: "首次设置", component: Page },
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
