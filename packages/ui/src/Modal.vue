<script setup lang="ts">
import {
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from "reka-ui";
import { X } from "@lucide/vue";
withDefaults(
  defineProps<{
    title: string;
    description?: string;
    size?: "sm" | "md" | "lg" | "xl";
  }>(),
  { description: "", size: "md" },
);
const open = defineModel<boolean>({ required: true });
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="overlay" />
      <DialogContent :class="['dialog', 'dialog--' + size]">
        <header class="dialogHeader">
          <div>
            <DialogTitle class="dialogTitle">{{ title }}</DialogTitle>
            <DialogDescription v-if="description" class="dialogDescription">
              {{ description }}
            </DialogDescription>
          </div>
          <DialogClose class="dialogClose" aria-label="关闭">
            <X />
          </DialogClose>
        </header>
        <div class="dialogBody"><slot /></div>
        <footer v-if="$slots.footer" class="dialogFooter">
          <slot name="footer" />
        </footer>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.dialog {
  position: fixed;
  z-index: 100;
  top: 50%;
  left: 50%;
  display: flex;
  flex-direction: column;
  width: min(480px, calc(100vw - 32px));
  max-height: min(88dvh, 860px);
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--edge);
  border-radius: 20px;
  background: var(--paper);
  color: var(--ink);
  box-shadow:
    0 28px 80px #0b20453d,
    0 4px 16px #0b20451c;
  transform: translate(-50%, -50%);
}
.dialog--sm {
  width: min(420px, calc(100vw - 32px));
}
.dialog--lg {
  width: min(680px, calc(100vw - 32px));
}
.dialog--xl {
  width: min(820px, calc(100vw - 32px));
}
.dialogHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
  margin: 0;
  padding: 21px 22px 17px;
  border-bottom: 1px solid var(--edge);
}
.dialogHeader > div {
  min-width: 0;
}
.dialogTitle {
  margin: 0;
  color: var(--ink);
  font-size: 17px;
  font-weight: 680;
  letter-spacing: -0.25px;
}
.dialogDescription {
  margin: 5px 0 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}
.dialogClose {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 9px;
  color: var(--muted);
}
.dialogClose svg {
  width: 17px;
  height: 17px;
}
.dialogBody {
  min-height: 0;
  padding: 20px 22px 22px;
  overflow: auto;
  overscroll-behavior: contain;
}
.dialogBody > :deep(:first-child) {
  margin-top: 0;
}
.dialogFooter {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 9px;
  padding: 14px 22px;
  border-top: 1px solid var(--edge);
  background: var(--bg);
}
.overlay {
  z-index: 90;
  background: #0a142d80;
  backdrop-filter: blur(5px);
}
@media (max-width: 640px) {
  .dialog,
  .dialog--sm,
  .dialog--lg,
  .dialog--xl {
    width: calc(100vw - 16px);
    max-height: 93dvh;
    border-radius: 17px;
  }
  .dialogHeader {
    padding: 17px 17px 14px;
  }
  .dialogBody {
    padding: 17px;
  }
  .dialogFooter {
    padding: 12px 17px;
  }
}
</style>
