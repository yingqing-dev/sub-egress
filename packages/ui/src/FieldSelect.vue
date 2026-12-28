<script setup lang="ts" generic="Value extends string">
import {
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectIcon,
  SelectPortal,
  SelectContent,
  SelectViewport,
  SelectItem,
  SelectItemText,
  SelectItemIndicator,
} from "reka-ui";
import { Check, ChevronsUpDown } from "@lucide/vue";
const props = defineProps<{
  label: string;
  options: readonly Value[];
  labels?: Record<string, string>;
  empty?: string;
}>();
const value = defineModel<Value>({ required: true });
function update(next: unknown) {
  if (next === "empty" && props.empty) value.value = "" as Value;
  else {
    const selected = props.options.find((item) => "value:" + item === next);
    if (selected !== undefined) value.value = selected;
  }
}
</script>
<template>
  <SelectRoot
    :model-value="value ? 'value:' + value : 'empty'"
    @update:model-value="update"
  >
    <SelectTrigger class="fieldSelect" :aria-label="label">
      <slot /><SelectValue class="selectedLabel">{{
        value ? (labels?.[value] ?? value) : empty
      }}</SelectValue>
      <SelectIcon as-child><ChevronsUpDown class="chevrons" /></SelectIcon>
    </SelectTrigger>
    <SelectPortal>
      <SelectContent
        class="selectPopup"
        position="popper"
        align="start"
        :side-offset="6"
        :collision-padding="12"
      >
        <SelectViewport class="selectViewport">
          <SelectItem v-if="empty" value="empty" class="selectEntry">
            <SelectItemText>{{ empty }}</SelectItemText><SelectItemIndicator
              ><Check
            /></SelectItemIndicator>
          </SelectItem>
          <SelectItem
            v-for="item in options"
            :key="item"
            :value="'value:' + item"
            class="selectEntry"
          >
            <SelectItemText>{{
              labels?.[item] ?? item
            }}</SelectItemText><SelectItemIndicator
              ><Check
            /></SelectItemIndicator>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
<style scoped>
.fieldSelect {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  max-width: 100%;
  height: 38px;
  padding: 0 12px;
  background: var(--paper);
  border: 1px solid var(--edge);
  border-radius: var(--radius-sm, 7px);
  box-shadow: none;
  color: var(--ink);
  font-size: 13px;
  text-align: left;
  transition:
    border-color 0.14s,
    box-shadow 0.14s;
}
.fieldSelect:hover {
  background: var(--bg);
  border-color: var(--muted);
}
.fieldSelect:is(:focus-visible, [data-state="open"]) {
  outline: 0;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--tint);
}
.selectedLabel {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chevrons,
.selectEntry svg,
.fieldSelect :slotted(svg) {
  height: 16px;
  width: 16px;
  color: var(--muted);
}
.chevrons,
.selectEntry > span:last-child:not(:first-child) {
  margin-left: auto;
}
/* 弹层和视口不继承组件作用域标记。The portalled popup and viewport lack Vue scope attributes. */
:global(.selectPopup[role="listbox"]) {
  z-index: 120;
  min-width: max(168px, var(--reka-select-trigger-width));
  max-width: min(390px, 90vw);
  background: var(--paper);
  border: 1px solid var(--edge);
  border-radius: var(--radius-md, 9px);
  box-shadow:
    0 12px 32px rgba(20, 19, 16, 0.14),
    0 2px 6px rgba(20, 19, 16, 0.06);
  overflow: hidden;
}
:global(.selectPopup > .selectViewport) {
  padding: 5px;
  max-height: min(310px, var(--reka-select-content-available-height));
}
.selectEntry {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 34px;
  padding: 7px 10px;
  border-radius: var(--radius-xs, 5px);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  outline: 0;
  overflow-wrap: anywhere;
}
.selectEntry[data-state="checked"],
.selectEntry[data-state="checked"] svg {
  color: var(--accent);
}
.selectEntry[data-highlighted] {
  background: var(--tint);
}
label > .fieldSelect {
  width: 100%;
  margin-top: 7px;
}
</style>
