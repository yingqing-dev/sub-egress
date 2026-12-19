import { ref, reactive, onMounted } from 'vue';

export default {
  name: 'AdminPanel',
  props: {
    visible: { type: Boolean, default: false },
    currentAdmin: { type: Object, default: () => ({}) }
  },
  emits: ['close'],
  setup(props, { emit }) {
    const users = ref([]);
    const loading = ref(false);
    const errorMessage = ref('');
    const successMessage = ref('');
    const newUsername = ref('');
    const newUserPassword = ref('');
    const createdUser = ref(null);
    const copyStateText = ref('');
    const activeConfirm = ref(null);

    const toggleConfirm = (id, msg, onConfirm) => {
      if (activeConfirm.value && activeConfirm.value.id === id) {
        activeConfirm.value = null;
      } else {
        activeConfirm.value = { id, msg, onConfirm };
      }
    };

    const runConfirm = async () => {
      if (activeConfirm.value && typeof activeConfirm.value.onConfirm === 'function') {
        const fn = activeConfirm.value.onConfirm;
        activeConfirm.value = null;
        await fn();
      }
    };

    const copyText = async (txt) => {
      if (!txt) return;
      try {
        await navigator.clipboard.writeText(txt);
        copyStateText.value = txt;
        setTimeout(() => {
          if (copyStateText.value === txt) {
            copyStateText.value = '';
          }
        }, 2000);
      } catch (err) {
        errorMessage.value = '复制失败，请手动选中文本复制';
      }
    };

    const createUser = async () => {
      try {
        const response = await fetch('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: newUsername.value,
            password: newUserPassword.value || null
          })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || '创建失败');
        createdUser.value = { username: data.username, password: data.initial_password };
        newUsername.value = '';
        newUserPassword.value = '';
        await fetchUsers();
      } catch (error) {
        errorMessage.value = error.message;
      }
    };

    // 重置密码弹窗状态
    const showResetModal = ref(false);
    const targetUser = ref(null);
    const newPasswordInput = ref('');
    const resetLoading = ref(false);
    const resetResultPassword = ref('');

    // 加载用户列表
    const fetchUsers = async () => {
      loading.value = true;
      errorMessage.value = '';
      try {
        const res = await fetch('/api/admin/users');
        if (res.ok) {
          users.value = await res.json();
        } else {
          const err = await res.json();
          errorMessage.value = err.detail || '获取用户列表失败';
        }
      } catch (e) {
        errorMessage.value = '请求失败，请稍后重试';
      } finally {
        loading.value = false;
      }
    };

    // 激活用户
    const activateUser = async (user) => {
      try {
        const res = await fetch(`/api/admin/users/${user.id}/activate`, { method: 'POST' });
        if (res.ok) {
          user.is_active = true;
          successMessage.value = `用户 ${user.username} 已激活`;
        }
      } catch (e) {
        errorMessage.value = '激活失败';
      }
    };

    // 禁用用户
    const deactivateUser = async (user) => {
      if (user.id === props.currentAdmin.id) {
        errorMessage.value = '管理员不能禁用自身账号！';
        return;
      }
      try {
        const res = await fetch(`/api/admin/users/${user.id}/deactivate`, { method: 'POST' });
        if (res.ok) {
          user.is_active = false;
          successMessage.value = `用户 ${user.username} 已禁用`;
        } else {
          const data = await res.json();
          errorMessage.value = data.detail || '禁用失败';
        }
      } catch (e) {
        errorMessage.value = '禁用失败';
      }
    };

    // 打开重置密码弹窗
    const openResetPasswordModal = (user) => {
      if (user.id === props.currentAdmin.id) {
        errorMessage.value = '管理员不能在管理页面重置自身的密码！若需修改自身密码请使用个人安全中心，若遗忘密码请通过服务器重启配置 RESET_ADMIN_PASSWORD 重设。';
        return;
      }
      targetUser.value = user;
      newPasswordInput.value = '';
      resetResultPassword.value = '';
      showResetModal.value = true;
    };

    // 生成随机合规密码
    const generatePasswordForReset = () => {
      const lowers = 'abcdefghijklmnopqrstuvwxyz';
      const digits = '0123456789';
      const symbols = '!@#%&*+-=._';
      const all = lowers + digits + symbols;
      let pwd = [
        lowers[Math.floor(Math.random() * lowers.length)],
        digits[Math.floor(Math.random() * digits.length)],
        symbols[Math.floor(Math.random() * symbols.length)]
      ];
      for (let i = 3; i < 32; i++) {
        pwd.push(all[Math.floor(Math.random() * all.length)]);
      }
      pwd.sort(() => Math.random() - 0.5);
      newPasswordInput.value = pwd.join('');
    };

    // 执行重置用户密码
    const executeResetPassword = async () => {
      if (!targetUser.value) return;
      if (newPasswordInput.value && /[A-Z]/.test(newPasswordInput.value)) {
        errorMessage.value = '密码严禁包含大写字母！请使用小写字母、数字和符号。';
        return;
      }

      resetLoading.value = true;
      try {
        const res = await fetch(`/api/admin/users/${targetUser.value.id}/reset-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ new_password: newPasswordInput.value || null })
        });
        const data = await res.json();
        if (res.ok) {
          resetResultPassword.value = data.new_password;
          successMessage.value = `用户 ${targetUser.value.username} 的密码重置成功！`;
        } else {
          errorMessage.value = data.detail || '重置密码失败';
        }
      } catch (e) {
        errorMessage.value = '网络异常，请重试';
      } finally {
        resetLoading.value = false;
      }
    };

    // 解绑指定通行密钥
    const unbindPasskey = async (userId, passkeyId) => {
      try {
        const res = await fetch(`/api/admin/users/${userId}/passkeys/${passkeyId}`, { method: 'DELETE' });
        if (res.ok) {
          await fetchUsers();
          successMessage.value = '通行密钥解绑成功';
        } else {
          const data = await res.json();
          errorMessage.value = data.detail || '解绑失败';
        }
      } catch (e) {
        errorMessage.value = '解绑失败';
      }
    };

    // 解绑第三方授权
    const unbindOAuth = async (user) => {
      try {
        const res = await fetch(`/api/admin/users/${user.id}/unbind-oauth`, { method: 'POST' });
        if (res.ok) {
          user.oauth_provider = null;
          user.identities = [];
          successMessage.value = `用户 ${user.username} 的第三方绑定已解除`;
        } else {
          const data = await res.json();
          errorMessage.value = data.detail || '解除绑定失败';
        }
      } catch (e) {
        errorMessage.value = '解除绑定失败';
      }
    };

    onMounted(() => {
      fetchUsers();
      window.addEventListener('click', () => {
        activeConfirm.value = null;
      });
    });

    return {
      users,
      newUsername,
      newUserPassword,
      createdUser,
      copyStateText,
      activeConfirm,
      toggleConfirm,
      runConfirm,
      createUser,
      loading,
      errorMessage,
      successMessage,
      showResetModal,
      targetUser,
      newPasswordInput,
      resetLoading,
      resetResultPassword,
      fetchUsers,
      activateUser,
      deactivateUser,
      openResetPasswordModal,
      generatePasswordForReset,
      executeResetPassword,
      unbindPasskey,
      unbindOAuth,
      copyText
    };
  }
};
