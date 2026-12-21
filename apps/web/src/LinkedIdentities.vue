<script setup lang="ts">
import { computed } from "vue";
import { Globe2, Link2, RefreshCw, Trash2 } from "@lucide/vue";
import AccountAvatar from "./AccountAvatar.vue";

type Identity = { id: number; kind: string; name: string; profile?: unknown };
const props = defineProps<{
  enabled: { oidc?: boolean; github?: boolean };
  identities: Identity[];
  busy: boolean;
}>();
defineEmits<{ revoke: [id: number] }>();

function summary(key: Identity) {
  const profile = (key.profile ?? {}) as Record<string, unknown>;
  const text = (value: unknown) =>
    typeof value === "string" ? value.trim() : "";
  const github = key.kind === "github";
  const username = text(github ? profile.login : profile.preferred_username);
  const name =
    text(profile.display_name) ||
    text(profile.name) ||
    username ||
    key.name.replace(/^(OIDC|GitHub) · /, "");
  const picture = text(github ? profile.avatar_url : profile.picture);
  const url = URL.canParse(picture) ? new URL(picture) : undefined;
  return {
    id: key.id,
    name,
    handle: username && username !== name ? `@${username}` : "",
    externalId:
      github && Number.isSafeInteger(profile.id)
        ? String(profile.id)
        : text(github ? profile.id : profile.sub),
    avatar:
      url?.protocol === "https:" && !url.username && !url.password
        ? url.href
        : undefined,
  };
}
const providers = computed(() =>
  (["oidc", "github"] as const)
    .filter((kind) => props.enabled[kind])
    .map((kind) => ({
      kind,
      label: kind === "oidc" ? "SSO" : "GitHub",
      href: `/api/auth/${kind}/start`,
      accounts: props.identities
        .filter((key) => key.kind === kind)
        .map(summary),
    })),
);
</script>

<template>
  <div class="identities">
    <template v-for="provider in providers" :key="provider.kind">
      <article
        v-for="account in provider.accounts"
        :key="account.id"
        class="identity"
      >
        <AccountAvatar :url="account.avatar" :username="account.name" />
        <div class="summary">
          <div class="name">
            <strong>{{ account.name }}</strong>
            <span v-if="account.handle">{{ account.handle }}</span>
          </div>
          <div class="source">
            {{ provider.label
            }}<template v-if="account.externalId">
              · ID <span>{{ account.externalId }}</span></template
            >
          </div>
        </div>
        <div class="actions">
          <a
            class="iconBtn"
            :href="provider.href + '?mode=refresh'"
            title="重新授权并刷新资料"
            :aria-label="`刷新 ${provider.label} 资料`"
            ><RefreshCw
          /></a>
          <button
            class="iconBtn danger"
            :aria-label="`解绑 ${provider.label} ${account.name}`"
            title="解绑"
            :disabled="busy"
            @click="$emit('revoke', account.id)"
          >
            <Trash2 />
          </button>
        </div>
      </article>
      <article v-if="!provider.accounts.length" class="identity">
        <span class="placeholder"><Globe2 /></span>
        <strong>{{ provider.label }}</strong>
        <a class="uiBtn soft" :href="provider.href + '?bind=1'"
          ><Link2 />绑定</a
        >
      </article>
    </template>
  </div>
</template>

<style scoped>
.identities {
  margin-top: 12px;
}
.identity {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px;
  padding: 16px 0;
  font-size: 14px;
}
.identity + .identity {
  border-top: 1px solid var(--edge);
}
.identity:last-child {
  padding-bottom: 0;
}
.placeholder {
  display: grid;
  place-items: center;
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--tint);
  color: var(--accent);
}
.summary {
  overflow-wrap: anywhere;
  line-height: 1.5;
}
.name {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0 8px;
}
.name span,
.source {
  color: var(--muted);
  font-size: 13px;
}
.source {
  margin-top: 2px;
}
.source span {
  user-select: all;
}
.actions {
  display: flex;
  gap: 6px;
}
@media (max-width: 540px) {
  .identity {
    grid-template-columns: 34px minmax(0, 1fr) auto;
    gap: 9px;
  }
  .actions {
    gap: 0;
  }
  .actions .iconBtn {
    width: 36px;
    height: 40px;
  }
  .source {
    font-size: 12px;
  }
}
</style>
