<template>
  <!-- 管理后台独立全屏大盘 (/admin?tab=users | /admin?tab=rules) -->
  <div v-if="isAdminRoute" class="max-w-7xl mx-auto px-4 py-8">
    <!-- 管理员未就绪或鉴权加载状态 -->
    <div v-if="!currentUser" class="flex flex-col items-center justify-center min-h-[50vh] text-slate-400">
      <i class="fa-solid fa-circle-notch fa-spin text-3xl mb-3 text-purple-500"></i>
      <span class="text-sm font-medium">正在校验管理员权限...</span>
    </div>

    <!-- 非管理员权限拦截卡片 -->
    <div v-else-if="currentUser.role !== 'admin'" class="bg-white dark:bg-slate-800 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-700 p-8 text-center max-w-md mx-auto mt-16 space-y-4">
      <div class="w-14 h-14 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto text-2xl shadow-inner">
        <i class="fa-solid fa-lock"></i>
      </div>
      <h3 class="text-lg font-bold text-slate-900 dark:text-white">访问权限受限</h3>
      <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        当前登录账号 <strong class="text-slate-800 dark:text-slate-200">[{{ currentUser.username }}]</strong> 不具备管理员权限，无法访问系统管理控制台。
      </p>
      <div class="pt-2">
        <button @click="navigateHome" class="w-full py-2.5 px-4 text-xs font-semibold rounded-xl bg-slate-900 hover:bg-slate-800 text-white transition-all cursor-pointer">
          返回调度中枢首页
        </button>
      </div>
    </div>

    <!-- 管理员控制台主体大盘 -->
    <div v-else class="space-y-6">
      <!-- 统一风格顶部导航栏 -->
      <header class="flex flex-col md:flex-row md:items-center md:justify-between pb-6 border-b border-slate-200 dark:border-slate-800 gap-4">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-gradient-to-tr from-purple-600 to-indigo-600 flex items-center justify-center shadow-md shadow-purple-500/20 text-white text-lg">
            <i class="fa-solid fa-users-gear"></i>
          </div>
          <div>
            <div class="flex items-center gap-2">
              <h1 class="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">sub-egress 管理控制台</h1>
              <span class="px-2 py-0.5 text-xs font-semibold rounded-full bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border border-purple-300 dark:border-purple-800 flex items-center gap-1">
                <i class="fa-solid fa-shield-halved text-[10px]"></i> 管理员专属
              </span>
              <span v-if="appVersion" class="text-xs text-slate-400 font-mono">{{ appVersion }}</span>
            </div>
            <p class="text-sm text-slate-500 dark:text-slate-400">多租户生命周期管控 · 全局订阅参数 · 权威分流规则中枢</p>
          </div>
        </div>

        <div class="flex items-center gap-2.5 flex-wrap">
          <ThemeToggle />

          <!-- 返回前台调度中枢 -->
          <button @click="navigateHome" 
                  class="px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 shadow-xs transition-all flex items-center gap-2 cursor-pointer">
            <i class="fa-solid fa-arrow-left text-sky-500"></i>
            <span>返回调度中枢</span>
          </button>

          <!-- 管理员身份标签 -->
          <div class="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 text-xs font-bold text-purple-700 dark:text-purple-300">
            <i class="fa-solid fa-user-shield"></i>
            <span>{{ currentUser.username }}</span>
          </div>

          <!-- 退出登录 -->
          <button @click="handleLogout" title="退出登录" 
                  class="p-2 text-slate-400 hover:text-rose-500 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-all cursor-pointer">
            <i class="fa-solid fa-right-from-bracket"></i>
          </button>
        </div>
      </header>

      <!-- 三级 Tab 导航切换器: ?tab=users vs ?tab=sources vs ?tab=rules -->
      <div class="flex items-center gap-2 p-1.5 bg-slate-100 dark:bg-slate-800/80 rounded-2xl border border-slate-200 dark:border-slate-700 w-fit">
        <button @click="switchAdminTab('users')" 
                :class="adminTab === 'users' ? 'bg-white dark:bg-slate-700 text-purple-600 dark:text-purple-400 font-bold shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'"
                class="px-4 py-2 text-xs sm:text-sm rounded-xl transition-all flex items-center gap-2 cursor-pointer">
          <i class="fa-solid fa-users-gear text-sm"></i>
          <span>用户与租户管理</span>
        </button>
        <button @click="switchAdminTab('sources')" 
                :class="adminTab === 'sources' ? 'bg-white dark:bg-slate-700 text-purple-600 dark:text-purple-400 font-bold shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'"
                class="px-4 py-2 text-xs sm:text-sm rounded-xl transition-all flex items-center gap-2 cursor-pointer">
          <i class="fa-solid fa-network-wired text-sm"></i>
          <span>平台共享数据源</span>
        </button>
        <button @click="switchAdminTab('rules')" 
                :class="adminTab === 'rules' ? 'bg-white dark:bg-slate-700 text-purple-600 dark:text-purple-400 font-bold shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'"
                class="px-4 py-2 text-xs sm:text-sm rounded-xl transition-all flex items-center gap-2 cursor-pointer">
          <i class="fa-solid fa-sliders text-sm"></i>
          <span>全局规则与设置</span>
        </button>
      </div>

      <!-- Tab 1: 用户管理 -->
      <AdminPanel v-if="adminTab === 'users'" :visible="true" :current-admin="currentUser" @close="navigateHome" />

      <!-- Tab 2: 平台共享数据源 -->
      <AdminSources v-else-if="adminTab === 'sources'" :current-admin="currentUser" />

      <!-- Tab 3: 全局规则与设置 -->
      <AdminRules v-else-if="adminTab === 'rules'" />
    </div>
  </div>

  <div v-else class="max-w-7xl mx-auto px-4 py-8">
      <Navbar 
        :version="appVersion"
        :syncing="syncing"
        :current-user="currentUser"
        @open-settings="openSettingsModal('rules')" 
        @open-security="showSecurityModal = true"
        @open-admin="navigateAdmin"
        @refresh-all="refreshAll" 
        @logout="handleLogout"
      />

      <!-- 全局浮动通知横幅 (OAuth 绑定与操作反馈) -->
      <div v-if="globalNotification" 
           :class="globalNotification.type === 'error' ? 'bg-rose-50 dark:bg-rose-950/70 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200' : 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'"
           class="mb-6 p-4 rounded-2xl border shadow-xs flex items-center justify-between text-xs transition-all">
        <div class="flex items-center gap-2.5">
          <i :class="globalNotification.type === 'error' ? 'fa-solid fa-circle-exclamation text-rose-500 text-base' : 'fa-solid fa-circle-check text-emerald-500 text-base'"></i>
          <span class="font-medium leading-relaxed">{{ globalNotification.text }}</span>
        </div>
        <button @click="globalNotification = null" class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-1">
          <i class="fa-solid fa-xmark text-sm"></i>
        </button>
      </div>

      <!-- 主工作区：上游数据源与下游分发中心 -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 mb-10">
        <div class="lg:col-span-6">
          <SourceList 
            :sources="sources" 
            :refreshing-ids="refreshingIds"
            @open-add-modal="showAddModal = true"
            @refresh-source="refreshSource"
            @delete-source="deleteSource"
            @toggle-shared-source="toggleSharedSource"
            @toggle-source-tier="toggleSourceTier"
          />
        </div>

        <div class="lg:col-span-6">
          <OutboundFeed 
            :settings="settings"
            :routing-refresh-key="routingRefreshKey"
            v-model:selected-target="selectedTarget"
            @open-settings="openSettingsModal('rules')"
            @open-lookup="openSettingsModal('lookup')"
            @token-reset="applySubscriptionToken"
          />
        </div>
      </div>

      <!-- 底部：合并节点池大盘 (聚合动态策略组 + 物理透传平铺，支持折叠) -->
      <NodePool :nodes="nodes" :dynamic-groups="dynamicGroups" />

      <!-- 设置与添加源模态弹窗 -->
      <SettingsModal 
        :visible="showSettingsModal"
        :settings="settings"
        :saving="savingSettings"
        :initial-tab="settingsInitialTab"
        :routing-refresh-key="routingRefreshKey"
        @close="showSettingsModal = false"
        @save="saveSettings"
      />

      <AddSourceModal 
        :visible="showAddModal"
        :creating="creatingSource"
        @close="showAddModal = false"
        @create="createSource"
      />

      <!-- 个人安全中心弹窗 (通行密钥与密码) -->
      <UserSecurityModal 
        :visible="showSecurityModal"
        :open-identities="openIdentities"
        :user="currentUser"
        @close="showSecurityModal = false; openIdentities = false"
        @user-updated="fetchCurrentUser"
      />

      <!-- 管理员专属后台管理弹窗 -->
    </div>
  
</template>

<script>
import component from './app.logic.js';
export default component;
</script>
