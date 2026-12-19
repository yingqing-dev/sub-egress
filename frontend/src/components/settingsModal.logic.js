import { ref, watch } from 'vue';

export default {
  name: 'SettingsModal',
  props: {
    visible: { type: Boolean, default: false },
    settings: { type: Object, required: true },
    saving: { type: Boolean, default: false },
    initialTab: { type: String, default: 'rules' },
    routingRefreshKey: { type: Number, default: 0 }
  },
  emits: ['close', 'save', 'regenerateToken'],
  setup(props, { emit }) {
    const activeTab = ref(props.initialTab || 'rules');
    const editSettings = ref({});
    const overview = ref(null);
    const loadingOverview = ref(false);
    const showDefaultPremiumList = ref(false);
    const routeQuery = ref('');
    const checkingRoute = ref(false);
    const routeResult = ref(null);
    const routeCheckError = ref('');

    const routeGroups = ref([]);
    const loadingGroups = ref(false);
    const savingGroups = ref(false);
    const groupMessage = ref('');
    const groupError = ref(false);

    const hydrateRouteGroups = (list) => {
      routeGroups.value = (list || []).map((g) => ({
        ...g,
        domainsText: (g.domains || []).join('\n')
      }));
    };

    const fetchRouteGroups = async () => {
      loadingGroups.value = true;
      try {
        const res = await fetch('/api/user/route-groups', { credentials: 'include' });
        if (res.ok) {
          const data = await res.json();
          hydrateRouteGroups(data.groups);
        }
      } catch (e) {
        console.debug('Failed to fetch route groups', e);
      } finally {
        loadingGroups.value = false;
      }
    };

    const addRouteGroup = () => {
      routeGroups.value.push({
        name: '',
        enabled: true,
        default_target: 'premium',
        domainsText: '',
        exact_domains: [],
        keywords: [],
        ip_cidrs: []
      });
    };

    const removeRouteGroup = (idx) => {
      routeGroups.value.splice(idx, 1);
    };

    const saveRouteGroups = async () => {
      savingGroups.value = true;
      groupMessage.value = '';
      groupError.value = false;
      try {
        const payload = {
          groups: routeGroups.value.map((g) => ({
            name: (g.name || '').trim(),
            enabled: g.enabled !== false,
            default_target: g.default_target || 'premium',
            domains: (g.domainsText || '').replace(/\n/g, ',').replace(/;/g, ',').split(',').map((s) => s.trim()).filter(Boolean),
            exact_domains: g.exact_domains || [],
            keywords: g.keywords || [],
            ip_cidrs: g.ip_cidrs || []
          }))
        };
        const res = await fetch('/api/user/route-groups', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || '保存失败');
        hydrateRouteGroups(data.groups);
        groupMessage.value = '策略组卡片已保存！刷新客户端订阅即可看到独立策略组。';
      } catch (e) {
        groupError.value = true;
        groupMessage.value = e.message;
      } finally {
        savingGroups.value = false;
      }
    };

    const resetRouteGroups = async () => {
      savingGroups.value = true;
      groupMessage.value = '';
      groupError.value = false;
      try {
        const res = await fetch('/api/user/route-groups/reset', { method: 'POST', credentials: 'include' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || '恢复默认失败');
        hydrateRouteGroups(data.groups);
        groupMessage.value = '已恢复系统默认策略组卡片（Gemini / Claude / OpenAI / AI 编程）。';
      } catch (e) {
        groupError.value = true;
        groupMessage.value = e.message;
      } finally {
        savingGroups.value = false;
      }
    };

    const fetchOverview = async () => {
      loadingOverview.value = true;
      try {
        const res = await fetch('/api/routing/overview', { credentials: 'include' });
        if (res.ok) {
          overview.value = await res.json();
        }
      } catch (e) {
        console.debug('Failed to fetch routing overview', e);
      } finally {
        loadingOverview.value = false;
      }
    };

    const runRouteCheck = async () => {
      const q = (routeQuery.value || '').trim();
      if (!q || checkingRoute.value) return;
      checkingRoute.value = true;
      routeCheckError.value = '';
      try {
        const res = await fetch(`/api/routing/check?query=${encodeURIComponent(q)}`, { credentials: 'include' });
        const data = await res.json();
        if (!res.ok) {
          routeCheckError.value = data.detail || '检测失败';
          routeResult.value = null;
        } else {
          routeResult.value = data;
        }
      } catch (e) {
        routeCheckError.value = '网络异常，检测失败';
      } finally {
        checkingRoute.value = false;
      }
    };

    const categoryBadgeClass = (category) => {
      if (category === 'premium') return 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800';
      if (category === 'direct') return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800';
      if (category === 'reject') return 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800';
      if (category === 'main') return 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800';
      return 'bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800';
    };

    watch(() => props.visible, (val) => {
      if (val) {
        activeTab.value = props.initialTab || 'rules';
        const copy = JSON.parse(JSON.stringify(props.settings || {}));
        if (!copy.clash_mixed_port) copy.clash_mixed_port = '7897';
        if (!copy.clash_terminal_port) copy.clash_terminal_port = '7898';
        if (copy.fake_ip_bypass_domains === undefined || copy.fake_ip_bypass_domains === null) {
          copy.fake_ip_bypass_domains = '';
        }
        if (copy.custom_proxy_domains === undefined) copy.custom_proxy_domains = '';
        if (copy.custom_premium_domains === undefined) copy.custom_premium_domains = '';
        if (copy.custom_rules === undefined) copy.custom_rules = '';
        editSettings.value = copy;
        if (activeTab.value === 'lookup') {
          fetchOverview();
        } else if (activeTab.value === 'groups') {
          fetchRouteGroups();
        }
      }
    });

    watch(activeTab, (tab) => {
      if (tab === 'lookup' && props.visible) {
        fetchOverview();
      } else if (tab === 'groups' && props.visible) {
        fetchRouteGroups();
      }
    });

    watch(() => props.routingRefreshKey, () => {
      if (props.visible && activeTab.value === 'lookup') {
        fetchOverview();
        if (routeQuery.value.trim()) runRouteCheck();
      }
    });

    const handleGenerate = async () => {
      try {
        const res = await fetch('/api/user/regenerate-token', { method: 'POST' });
        const data = await res.json();
        if (data.new_token) {
          editSettings.value.sub_hash_token = data.new_token;
        }
      } catch (e) {
        console.error('Failed to regenerate token', e);
      }
    };

    const handleSave = () => {
      emit('save', editSettings.value);
    };

    return {
      activeTab,
      editSettings,
      overview,
      loadingOverview,
      showDefaultPremiumList,
      routeQuery,
      checkingRoute,
      routeResult,
      routeCheckError,
      routeGroups,
      loadingGroups,
      savingGroups,
      groupMessage,
      groupError,
      addRouteGroup,
      removeRouteGroup,
      saveRouteGroups,
      resetRouteGroups,
      runRouteCheck,
      categoryBadgeClass,
      handleGenerate,
      handleSave
    };
  }
};
