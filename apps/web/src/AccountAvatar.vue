<script setup lang="ts">
import { ref, watch } from "vue";
const props = defineProps<{ username: string; url?: string }>();
const emit = defineEmits<{ failed: [] }>();
const failed = ref(false);
watch(
  () => props.url,
  () => (failed.value = false),
);
</script>

<template>
  <div class="accountAvatar" aria-hidden="true">
    <img
      v-if="url && !failed"
      :key="url"
      :src="url"
      alt=""
      referrerpolicy="no-referrer"
      @error="
        failed = true;
        emit('failed');
      "
    />
    <template v-else>{{ username[0]?.toUpperCase() }}</template>
  </div>
</template>

<style scoped>
.accountAvatar {
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 50%;
  color: var(--accent);
  background: var(--tint);
  font-weight: 650;
}
img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  min-height: 0;
}
</style>
