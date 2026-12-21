<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { avatarUrl, personalProfile } from "@egress/contracts";
import { useSave, useWorkspace } from "./state";
import AccountAvatar from "./AccountAvatar.vue";

const { data } = useWorkspace();
const save = useSave();
const me = computed(() => data.value?.me);
const name = ref(me.value?.displayName ?? "");
const url = ref(me.value?.avatarUrl ?? "");
const preview = ref(url.value);
const failed = ref(false);
const validUrl = computed(() => avatarUrl.safeParse(url.value).success);
const validName = computed(
  () => personalProfile.shape.displayName.safeParse(name.value).success,
);
const dirty = computed(
  () =>
    name.value !== (me.value?.displayName ?? "") ||
    url.value !== (me.value?.avatarUrl ?? ""),
);
watch([name, url], () => save.reset());
watch(url, (value, _, onCleanup) => {
  failed.value = false;
  const timer = setTimeout(() => {
    preview.value = validUrl.value ? value : "";
  }, 450);
  onCleanup(() => clearTimeout(timer));
});
function submit() {
  if (
    !validName.value ||
    !validUrl.value ||
    !dirty.value ||
    save.isPending.value
  )
    return;
  save.mutate({
    path: "profile",
    data: { displayName: name.value, avatarUrl: url.value },
  });
}
</script>

<template>
  <section>
    <h2>个人资料</h2>
    <form class="formStack" @submit.prevent="submit">
      <div class="avatarRow">
        <AccountAvatar
          class="preview"
          :username="name || me?.username || ''"
          :url="preview"
          @failed="failed = true"
        />
        <div>
          <strong>账号头像</strong>
          <p>使用第三方 HTTPS 图片链接。留空时显示名称首字。</p>
        </div>
        <button
          class="uiBtn"
          type="button"
          :disabled="!url || save.isPending.value"
          @click="url = ''"
        >
          恢复默认
        </button>
      </div>
      <label class="field">
        <span>头像链接</span>
        <input
          v-model.trim="url"
          type="url"
          maxlength="2048"
          placeholder="https://example.com/avatar.png"
          :disabled="save.isPending.value"
        />
        <small v-if="!validUrl" role="alert"
          >请填写不含账号密码的 HTTPS 图片地址。</small
        >
        <small v-else-if="failed" role="alert"
          >图片加载失败，已显示默认头像。</small
        >
        <small v-else
          >浏览器会直接访问图片地址，请勿使用含私密令牌的链接。</small
        >
      </label>
      <label class="field">
        <span>显示别名</span>
        <input
          v-model.trim="name"
          maxlength="32"
          autocomplete="nickname"
          :placeholder="me?.username"
          :disabled="save.isPending.value"
        />
        <small>最多 32 个字符，支持中文。留空时显示登录用户名。</small>
      </label>
      <label class="field">
        <span>登录用户名</span>
        <input :value="me?.username" readonly />
        <small>仅管理员可在「用户管理」中修改。</small>
      </label>
      <div class="formActions">
        <button
          class="uiBtn primary"
          :disabled="!dirty || !validName || !validUrl || save.isPending.value"
        >
          {{ save.isPending.value ? "保存中…" : "保存修改" }}
        </button>
        <p v-if="save.error.value" role="alert">
          {{ save.error.value.message }}
        </p>
        <p v-else-if="save.isSuccess.value" role="status">个人资料已保存。</p>
      </div>
    </form>
  </section>
</template>

<style scoped>
form {
  display: grid;
  gap: 20px;
  max-width: 640px;
}
.avatarRow,
.formActions {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.avatarRow > div:nth-child(2) {
  flex: 1 1 180px;
}
.preview {
  flex: none;
  width: 64px;
  font-size: 24px;
}
.field {
  display: grid;
  gap: 6px;
}
input {
  width: 100%;
  min-width: 0;
}
input[readonly] {
  color: var(--muted);
  background: var(--rail);
}
small {
  font-weight: 400;
}
[role="alert"] {
  color: light-dark(#b42318, #ffaaa3);
}
</style>
