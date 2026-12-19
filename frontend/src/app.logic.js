import { ref, computed, onMounted } from 'vue';
import Navbar from './components/Navbar.vue';
import SourceList from './components/SourceList.vue';
import OutboundFeed from './components/OutboundFeed.vue';
import NodePool from './components/NodePool.vue';
import SettingsModal from './components/SettingsModal.vue';
import AddSourceModal from './components/AddSourceModal.vue';
import UserSecurityModal from './components/UserSecurityModal.vue';
import AdminPanel from './components/AdminPanel.vue';
import AdminRules from './components/AdminRules.vue';
import AdminSources from './components/AdminSources.vue';
import ThemeToggle from './components/ThemeToggle.vue';
import { syncAccountTheme } from './theme.js';

export default {
  name: 'App',
  components: {
    Navbar,
    SourceList,
    OutboundFeed,
    NodePool,
    SettingsModal,
    AddSourceModal,
    UserSecurityModal,
    AdminPanel,
    AdminRules,
    AdminSources,
    ThemeToggle
  },
  setup() {
    const currentUser = ref(null);
    const isAdminRoute = computed(() => {
      const p = window.location.pathname;
      return p === '/admin' || p.startsWith('/admin/');
    });

    const getInitialAdminTab = () => {
      const p = window.location.pathname;
      if (p === '/admin/rules') return 'rules';
      if (p === '/admin/sources') return 'sources';
      if (p === '/admin/users') return 'users';
      const params = new URLSearchParams(window.location.search);
      const tab = params.get('tab');
      if (tab === 'rules' || tab === 'sources' || tab === 'users') return tab;
      return 'users';
    };

    const adminTab = ref(getInitialAdminTab());

    const switchAdminTab = (tab) => {
      adminTab.value = tab;
      window.history.pushState(null, '', `/admin?tab=${tab}`);
    };

    const navigateAdmin = (tab = 'users') => {
      if (isAdminRoute.value) {
        switchAdminTab(tab);
      } else {
        window.location.href = `/admin?tab=${tab}`;
      }
    };

    const navigateHome = () => { window.location.href = '/'; };
    const sources = ref([]);
    const nodes = ref([]);
    const dynamicGroups = ref([]);
    const syncing = ref(false);
    const refreshingIds = ref([]);
    const selectedTarget = ref('clash');

    // 模态弹窗状态
    const showSettingsModal = ref(false);
    const settingsInitialTab = ref('rules');
    const routingRefreshKey = ref(0);
    const showSecurityModal = ref(false);
    const openIdentities = ref(false);
    const showAdminModal = ref(false);
    const showAddModal = ref(false);
    const savingSettings = ref(false);
    const creatingSource = ref(false);
    const globalNotification = ref(null);

    const openSettingsModal = (tab = 'rules') => {
      settingsInitialTab.value = tab;
      showSettingsModal.value = true;
    };

    const settings = ref({
      sub_hash_token: '',
      default_target: 'clash',
      update_interval: '12',
      subscription_title: 'sub-egress',
      clash_mixed_port: '7897',
      clash_terminal_port: '7898',
      fake_ip_bypass_domains: '',
      custom_proxy_domains: '',
      custom_premium_domains: '',
      custom_rules: ''
    });

    // 服务端下发版本号
    const appVersion = computed(() => {
      return settings.value?.version ? `v${settings.value.version}` : '';
    });

    // 鉴权与获取当前登录用户
    const fetchCurrentUser = async () => {
      try {
        const res = await fetch('/api/auth/me');
        if (res.ok) {
          currentUser.value = await res.json();
          syncAccountTheme(currentUser.value);
          // 同步用户专属的 Token 和配置
          if (currentUser.value.sub_hash_token) {
            settings.value.sub_hash_token = currentUser.value.sub_hash_token;
          }
          if (currentUser.value.subscription_title) {
            settings.value.subscription_title = currentUser.value.subscription_title;
          }
          if (currentUser.value.clash_mixed_port) {
            settings.value.clash_mixed_port = currentUser.value.clash_mixed_port;
          }
          if (currentUser.value.clash_terminal_port) {
            settings.value.clash_terminal_port = currentUser.value.clash_terminal_port;
          }
          if (currentUser.value.fake_ip_bypass_domains !== undefined) {
            settings.value.fake_ip_bypass_domains = currentUser.value.fake_ip_bypass_domains;
          }
          if (currentUser.value.custom_proxy_domains !== undefined) {
            settings.value.custom_proxy_domains = currentUser.value.custom_proxy_domains;
          }
          if (currentUser.value.custom_premium_domains !== undefined) {
            settings.value.custom_premium_domains = currentUser.value.custom_premium_domains;
          }
          if (currentUser.value.custom_rules !== undefined) {
            settings.value.custom_rules = currentUser.value.custom_rules;
          }
        } else if (res.status === 401) {
          // 未登录，自动重定向到独立登录页 (无 html 后缀)
          window.location.href = '/login';
        }
      } catch (e) {
        console.error('Failed to fetch user', e);
      }
    };

    // 数据加载
    const fetchSources = async () => {
      try {
        const res = await fetch('/api/sources');
        if (res.ok) {
          sources.value = await res.json();
        }
      } catch (e) {
        console.error('Failed to load sources', e);
      }
    };

    const fetchNodes = async () => {
      try {
        const res = await fetch('/api/nodes');
        if (res.ok) {
          const data = await res.json();
          nodes.value = data.nodes || [];
          dynamicGroups.value = data.dynamic_groups || [];
        }
      } catch (e) {
        console.error('Failed to load nodes', e);
      }
    };

    const fetchSettings = async () => {
      try {
        const res = await fetch('/api/settings');
        if (res.ok) {
          const data = await res.json();
          settings.value = { ...settings.value, ...data };
          if (data.default_target) {
            selectedTarget.value = data.default_target;
          }
        }
      } catch (e) {
        console.error('Failed to load settings', e);
      }
    };

    // 操作
    const refreshAll = async () => {
      syncing.value = true;
      try {
        for (const s of sources.value) {
          await fetch(`/api/sources/${s.id}/refresh`, { method: 'POST' });
        }
        await Promise.all([fetchSources(), fetchNodes()]);
        // 自动级联并发测速，让节点大盘即刻显示最新延迟
        try {
          await fetch('/api/nodes/ping', {
            method: 'POST',
            credentials: 'include'
          });
          await fetchNodes();
        } catch (pingErr) {
          console.error('Cascade batch ping error', pingErr);
        }
      } catch (e) {
        console.error('Failed to refresh all', e);
      } finally {
        syncing.value = false;
      }
    };

    const refreshSource = async (id) => {
      refreshingIds.value.push(id);
      try {
        await fetch(`/api/sources/${id}/refresh`, { method: 'POST' });
        await Promise.all([fetchSources(), fetchNodes()]);
        // 后端在同步后会触发后台异步测速，延迟 1.5 秒后静默拉取最新测速结果
        setTimeout(async () => {
          await fetchNodes();
        }, 1500);
      } catch (e) {
        console.error(`Failed to refresh source ${id}`, e);
      } finally {
        refreshingIds.value = refreshingIds.value.filter(item => item !== id);
      }
    };

    const deleteSource = async (id) => {
      if (!confirm('删除后此源及其节点将从页面和订阅中移除。确定删除吗？')) return;
      try {
        const response = await fetch(`/api/sources/${id}`, { method: 'DELETE' });
        if (!response.ok) throw new Error('删除失败');
        await Promise.all([fetchSources(), fetchNodes()]);
        routingRefreshKey.value += 1;
      } catch (e) {
        console.error(`Failed to delete source ${id}`, e);
      }
    };

    const toggleSharedSource = async (id) => {
      try {
        const res = await fetch(`/api/user/shared-sources/${id}/toggle`, {
          method: 'POST',
          credentials: 'include'
        });
        if (res.ok) {
          await Promise.all([fetchSources(), fetchNodes()]);
          routingRefreshKey.value += 1;
        }
      } catch (e) {
        console.error('Failed to toggle shared source', e);
      }
    };

    const toggleSourceTier = async (src) => {
      const nextTier = src.tier === 'premium' ? 'standard' : 'premium';
      try {
        const res = await fetch(`/api/sources/${src.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ tier: nextTier })
        });
        if (res.ok) {
          await Promise.all([fetchSources(), fetchNodes()]);
          routingRefreshKey.value += 1;
        }
      } catch (e) {
        console.error('Failed to toggle source tier', e);
      }
    };

    const createSource = async (formData) => {
      creatingSource.value = true;
      try {
        const res = await fetch('/api/sources', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formData)
        });
        if (res.ok) {
          showAddModal.value = false;
          await Promise.all([fetchSources(), fetchNodes()]);
          routingRefreshKey.value += 1;
        }
      } catch (e) {
        console.error('Failed to create source', e);
      } finally {
        creatingSource.value = false;
      }
    };

    const saveSettings = async (newSettings) => {
      savingSettings.value = true;
      try {
        const personalSettings = Object.fromEntries(
          ['subscription_title', 'clash_mixed_port', 'clash_terminal_port', 'fake_ip_bypass_domains', 'custom_proxy_domains', 'custom_premium_domains', 'custom_rules']
            .filter((key) => newSettings[key] !== undefined)
            .map((key) => [key, newSettings[key]])
        );
        const res = await fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(personalSettings)
        });
        if (res.ok) {
          settings.value = JSON.parse(JSON.stringify(newSettings));
          if (newSettings.default_target) {
            selectedTarget.value = newSettings.default_target;
          }
          showSettingsModal.value = false;
          await fetchCurrentUser();
          routingRefreshKey.value += 1;
        }
      } catch (e) {
        console.error('Failed to save settings', e);
      } finally {
        savingSettings.value = false;
      }
    };

    const applySubscriptionToken = (token) => {
      settings.value.sub_hash_token = token;
      if (currentUser.value) currentUser.value.sub_hash_token = token;
    };

    const handleLogout = async () => {
      try {
        await fetch('/api/auth/logout', { method: 'POST' });
      } catch (e) {}
      window.location.href = '/login';
    };

    onMounted(async () => {
      window.addEventListener('popstate', () => {
        adminTab.value = getInitialAdminTab();
      });
      await fetchCurrentUser();
      fetchSources();
      fetchNodes();
      fetchSettings();

      // 检查第三方登录 / SSO 绑定授权回调状态反馈
      try {
        const urlParams = new URLSearchParams(window.location.search);
        const msg = urlParams.get('msg');
        const err = urlParams.get('error');
        if (msg === 'profile_updated' || err?.startsWith('profile_')) {
          openIdentities.value = true;
          showSecurityModal.value = true;
          if (msg === 'profile_updated') {
            globalNotification.value = { type: 'success', text: '账号资料已更新。' };
          } else {
            globalNotification.value = { type: 'error', text: err === 'profile_mismatch' ? '授权账号与原绑定不一致，未更新资料。' : '未取得新资料，原绑定已保留。' };
          }
        } else if (msg === 'oidc_linked') {
          globalNotification.value = { type: 'success', text: '统一登录已绑定到当前账号。' };
        } else if (err === 'oidc_conflict') {
          globalNotification.value = { type: 'error', text: '已有其他绑定，未更改账号关联。' };
        } else if (err === 'oidc_cancelled' || err === 'oidc_invalid') {
          globalNotification.value = { type: 'error', text: '绑定已取消或验证未通过，原有登录方式不受影响。' };
        } else if (msg === 'github_linked') {
          globalNotification.value = { type: 'success', text: '🎉 成功绑定 GitHub 账号！下次可直接通过 GitHub 免密登录。' };
          showSecurityModal.value = true;
        } else if (err === 'github_already_linked') {
          globalNotification.value = { type: 'error', text: '⚠️ 该 GitHub 账号已被其他系统用户绑定，无法重复关联。' };
          showSecurityModal.value = true;
        }
        if (msg || err) {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
      } catch (e) {}
    });

    return {
      currentUser,
      isAdminRoute,
      adminTab,
      switchAdminTab,
      navigateAdmin,
      navigateHome,
      sources,
      nodes,
      dynamicGroups,
      syncing,
      refreshingIds,
      selectedTarget,
      settings,
      showSettingsModal,
      settingsInitialTab,
      routingRefreshKey,
      openSettingsModal,
      showSecurityModal,
      openIdentities,
      showAdminModal,
      savingSettings,
      showAddModal,
      creatingSource,
      globalNotification,
      appVersion,
      fetchCurrentUser,
      refreshAll,
      refreshSource,
      deleteSource,
      toggleSharedSource,
      toggleSourceTier,
      createSource,
      saveSettings,
      applySubscriptionToken,
      handleLogout
    };
  }
};
