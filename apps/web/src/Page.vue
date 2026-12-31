<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import type { Workspace } from "@egress/contracts";
import Diagnosis from "./Diagnosis.vue";
import Devices from "./Devices.vue";
import Docs from "./Docs.vue";
import NodeTable from "./NodeTable.vue";
import OverviewPage from "./OverviewPage.vue";
import PlatformSettings from "./PlatformSettings.vue";
import Rules from "./Rules.vue";
import Security from "./Security.vue";
import Sources from "./Sources.vue";
import Users from "./Users.vue";

const props = defineProps<{ model: Workspace }>();
const route = useRoute();
const path = computed(() => route.path);
</script>

<template>
  <Docs v-if="path === '/docs'" />
  <OverviewPage v-else-if="path === '/'" :model="model" />
  <Devices v-else-if="path === '/devices'" :model="model" />
  <Diagnosis v-else-if="path === '/diagnosis'" :model="model" />
  <Rules v-else-if="path === '/rules'" :model="model" />
  <Sources v-else-if="path === '/sources'" :model="model" :shared="false" />
  <Sources
    v-else-if="path === '/admin/sources'"
    :model="model"
    :shared="true"
  />
  <NodeTable
    v-else-if="path === '/nodes'"
    :nodes="model.nodes"
    :dynamic-global="model.platform.dynamicGlobal === true"
    :group-name-flags="model.platform.groupNameFlags === true"
  />
  <Users v-else-if="path === '/admin/users'" :model="model" />
  <PlatformSettings v-else-if="path === '/admin/rules'" :model="model" />
  <Security v-else :id="model.me.id" />
</template>
