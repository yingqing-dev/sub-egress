import { ref, onMounted, watch } from 'vue';
import { formatBytes, formatDate, maskUrl } from '../utils/format.js';

export default {
  name: 'AdminSources',
  props: {
    currentAdmin: { type: Object, required: true }
  },
  setup(props) {
    const sources = ref([]);
    const users = ref([]);
    const loading = ref(false);
    const saving = ref(false);
    const scope = ref('shared');
    const message = ref('');
    const isError = ref(false);
    const refreshingIds = ref([]);

    const showModal = ref(false);
    const isEditing = ref(false);
    const editingId = ref(null);
    const isProbing = ref(false);
    const probeInfo = ref(null);
    let probeTimer = null;
    let autoFilledName = '';

    const form = ref({
      name: '',
      url: '',
      source_type: 'auto',
      tier: 'standard',
      share_scope: 'all',
      granted_user_ids: [],
      raw_content: '',
      enabled: true,
      is_shared: true
    });

    const triggerProbe = async () => {
      const targetUrl = (form.value.url || '').trim();
      if (!targetUrl || targetUrl.length < 8) return;
      const hasHttpLine = targetUrl
        .split(/\r?\n/)
        .map((line) => line.trim())
        .some((line) => line.startsWith('http://') || line.startsWith('https://'));
      if (!hasHttpLine) return;

      isProbing.value = true;
      try {
        const resp = await fetch('/api/sources/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ url: targetUrl })
        });
        if (resp.ok) {
          const data = await resp.json();
          probeInfo.value = data;
          if (data.suggested_name) {
            if (!form.value.name.trim() || form.value.name === autoFilledName) {
              form.value.name = data.suggested_name;
              autoFilledName = data.suggested_name;
            }
          }
        }
      } catch (err) {
        console.debug('Probe subscription error', err);
      } finally {
        isProbing.value = false;
      }
    };

    watch(() => form.value.url, (newVal) => {
      if (isEditing.value) return;
      if (probeTimer) clearTimeout(probeTimer);
      if (!newVal || newVal.trim().length < 10) {
        probeInfo.value = null;
        return;
      }
      probeTimer = setTimeout(() => {
        triggerProbe();
      }, 500);
    });

    const setNotice = (msg, err = false) => {
      message.value = msg;
      isError.value = err;
      if (!err) {
        setTimeout(() => {
          if (message.value === msg) message.value = '';
        }, 5000);
      }
    };

    const fetchUsers = async () => {
      try {
        const res = await fetch('/api/admin/users');
        if (res.ok) {
          users.value = await res.json();
        }
      } catch (e) {
        console.debug('Failed to fetch users', e);
      }
    };

    const fetchSources = async () => {
      loading.value = true;
      try {
        const res = await fetch(`/api/admin/sources?scope=${scope.value}`);
        if (res.ok) {
          sources.value = await res.json();
        } else {
          const data = await res.json().catch(() => ({}));
          setNotice(data.detail || '获取共享数据源失败', true);
        }
      } catch (e) {
        setNotice('网络请求异常，无法加载上游源', true);
      } finally {
        loading.value = false;
      }
    };

    const switchScope = (newScope) => {
      scope.value = newScope;
      fetchSources();
    };

    watch(() => form.value.share_scope, (newScope) => {
      if (newScope === 'selected' && (!form.value.granted_user_ids || form.value.granted_user_ids.length === 0) && props.currentAdmin?.id) {
        form.value.granted_user_ids = [props.currentAdmin.id];
      }
    });

    const openAddModal = () => {
      isEditing.value = false;
      editingId.value = null;
      probeInfo.value = null;
      autoFilledName = '';
      form.value = {
        name: '',
        url: '',
        source_type: 'auto',
        tier: 'standard',
        share_scope: 'all',
        granted_user_ids: [],
        raw_content: '',
        enabled: true,
        is_shared: true
      };
      showModal.value = true;
    };

    const openEditModal = (src) => {
      if (!src.is_shared && !src.can_edit) {
        setNotice('其他租户的私有订阅源受隐私保护，管理员无权直接编辑或转化为共享源，仅支持刷新或违规删除。', true);
        return;
      }
      isEditing.value = true;
      editingId.value = src.id;
      form.value = {
        name: src.name,
        url: src.url,
        source_type: src.source_type || 'auto',
        tier: src.tier || 'standard',
        share_scope: src.share_scope || 'all',
        granted_user_ids: [...(src.granted_user_ids || [])],
        raw_content: src.raw_content || '',
        enabled: src.enabled !== false,
        is_shared: Boolean(src.is_shared)
      };
      showModal.value = true;
    };

    const handleSave = async () => {
      const payload = { ...form.value };
      if (payload.source_type === 'local_yaml' && !payload.url.trim()) {
        payload.url = 'local://yaml';
      }
      if (!payload.name.trim()) return;
      if (payload.source_type === 'local_yaml' && !payload.raw_content.trim()) return;
      if (payload.source_type !== 'local_yaml' && !payload.url.trim()) return;
      saving.value = true;
      try {
        const isPrivateEdit = isEditing.value && !payload.is_shared;
        const url = isEditing.value
          ? (isPrivateEdit ? `/api/sources/${editingId.value}` : `/api/admin/sources/${editingId.value}`)
          : '/api/admin/sources';
        const method = isEditing.value ? 'PUT' : 'POST';
        const body = isPrivateEdit
          ? {
              name: payload.name,
              url: payload.url,
              source_type: payload.source_type,
              tier: payload.tier,
              raw_content: payload.raw_content,
              enabled: payload.enabled
            }
          : payload;
        const res = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        if (res.ok) {
          setNotice(
            isPrivateEdit
              ? '个人私有源已成功更新！'
              : (isEditing.value ? '共享源已成功更新！' : '平台共享源已成功创建并完成首次同步！')
          );
          showModal.value = false;
          await fetchSources();
        } else {
          const data = await res.json().catch(() => ({}));
          setNotice(data.detail || '保存失败', true);
        }
      } catch (e) {
        setNotice('网络异常，保存失败', true);
      } finally {
        saving.value = false;
      }
    };

    const refreshSource = async (id) => {
      refreshingIds.value.push(id);
      try {
        const res = await fetch(`/api/admin/sources/${id}/refresh`, { method: 'POST' });
        if (res.ok) {
          setNotice('源节点已成功刷新并重解析！');
          await fetchSources();
        } else {
          const data = await res.json().catch(() => ({}));
          setNotice(data.detail || '刷新节点失败', true);
        }
      } catch (e) {
        setNotice('网络请求异常，刷新失败', true);
      } finally {
        refreshingIds.value = refreshingIds.value.filter(item => item !== id);
      }
    };

    const deleteSource = async (src) => {
      const confirmMsg = src.is_shared
        ? `确定要删除平台共享源「${src.name}」吗？\n删除后节点不再供用户使用。`
        : `确定以管理员身份移除租户 [${src.owner_username}] 的私有订阅源「${src.name}」吗？\n删除后节点不再供用户使用。`;
      if (!confirm(confirmMsg)) return;
      try {
        const res = await fetch(`/api/admin/sources/${src.id}`, { method: 'DELETE' });
        if (res.ok) {
          setNotice(`已成功删除源「${src.name}」`);
          await fetchSources();
        } else {
          const data = await res.json().catch(() => ({}));
          setNotice(data.detail || '删除失败', true);
        }
      } catch (e) {
        setNotice('网络异常，删除失败', true);
      }
    };

    onMounted(() => {
      fetchSources();
      fetchUsers();
    });

    const statusLabel = (st) => {
      if (st === 'healthy') return '正常';
      if (st === 'updating') return '同步中';
      if (st === 'pending') return '待同步';
      return '异常';
    };

    const statusBadgeClass = (st) => {
      if (st === 'healthy') return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800';
      if (st === 'updating') return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/80 dark:text-sky-300 dark:border-sky-800';
      if (st === 'pending') return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-800';
    };

    return {
      sources,
      users,
      statusLabel,
      statusBadgeClass,
      loading,
      saving,
      scope,
      message,
      isError,
      refreshingIds,
      showModal,
      isEditing,
      isProbing,
      probeInfo,
      triggerProbe,
      form,
      switchScope,
      fetchSources,
      openAddModal,
      openEditModal,
      handleSave,
      refreshSource,
      deleteSource,
      formatBytes,
      formatDate,
      maskUrl
    };
  }
};
