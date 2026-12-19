import { ref, reactive, watch, computed, onMounted } from 'vue';
import { useOidc } from '../useOidc.js';
import IdentityDetails from './IdentityDetails.vue';

// 辅助 Base64URL 转换函数
function bufferToBase64url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlToBuffer(base64url) {
  let base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) {
    output[i] = raw.charCodeAt(i);
  }
  return output.buffer;
}

function formatTime(isoStr) {
  if (!isoStr) return '从未使用';
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch (e) {
    return isoStr;
  }
}

export default {
  name: 'UserSecurityModal',
  components: { IdentityDetails },
  props: {
    openIdentities: Boolean,
    visible: { type: Boolean, default: false },
    user: { type: Object, default: () => ({}) }
  },
  emits: ['close', 'userUpdated'],
  setup(props, { emit }) {
    const activeTab = ref('passkeys'); // passkeys | password | oauth | tokens
    const loading = ref(false);
    const passkeys = ref([]);
    const identities = ref([]);
    const profiles = ref({});
    const apiTokens = ref([]);
    const revealedApiToken = ref('');
    const copiedApiToken = ref(false);
    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    const tokenForm = reactive({
      name: '',
      expires_in_days: null
    });
    const newPasskeyName = ref('');
    const errorMessage = ref('');
    const successMessage = ref('');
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

    const oidc = useOidc();
    const oauthProviders = computed(() => [
      {
        key: 'oidc',
        name: oidc.value.name,
        desc: '绑定后可用统一身份登录当前账号，不会创建新账号',
        icon: 'fa-solid fa-right-to-bracket',
        iconBoxClass: 'bg-blue-100 text-blue-600 dark:bg-blue-950 dark:text-blue-400',
        bindUrl: '/api/auth/oidc/start?mode=link'
      },
      {
        key: 'github',
        name: 'GitHub',
        desc: '通过 GitHub 账号授权一键快捷登录',
        icon: 'fa-brands fa-github',
        iconBoxClass: 'bg-slate-900 text-white dark:bg-slate-700 dark:text-white',
        bindUrl: '/api/auth/github/start?mode=link'
      }
    ].filter(provider => provider.key !== 'oidc' || oidc.value.enabled || getProviderIdentity('oidc')));

    const fetchIdentities = async () => {
      try {
        const response = await fetch('/api/user/identities');
        if (response.ok) {
          identities.value = await response.json();
          const details = await fetch('/api/user/identity-profiles', {cache: 'no-store'});
          if (details.ok && props.visible) profiles.value = await details.json();
        }
      } catch (error) {
        console.error('Failed to load identities', error);
      }
    };

    const openOAuthTab = async () => {
      activeTab.value = 'oauth';
      errorMessage.value = '';
      await fetchIdentities();
    };

    const fetchApiTokens = async () => {
      try {
        const res = await fetch('/api/user/api-tokens');
        if (res.ok) {
          apiTokens.value = await res.json();
        }
      } catch (e) {
        console.error('Failed to load API tokens', e);
      }
    };

    const openTokensTab = async () => {
      activeTab.value = 'tokens';
      errorMessage.value = '';
      await fetchApiTokens();
    };

    const createApiToken = async () => {
      const cleanName = (tokenForm.name || '').trim();
      if (!cleanName || loading.value) return;
      errorMessage.value = '';
      successMessage.value = '';
      loading.value = true;
      try {
        const res = await fetch('/api/user/api-tokens', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: cleanName,
            expires_in_days: tokenForm.expires_in_days
          })
        });
        const data = await res.json();
        if (res.ok) {
          revealedApiToken.value = data.token;
          copiedApiToken.value = false;
          tokenForm.name = '';
          successMessage.value = `已生成 API Token【${data.name}】，请立即复制保存。`;
          await fetchApiTokens();
        } else {
          errorMessage.value = data.detail || '生成 API Token 失败';
        }
      } catch (e) {
        errorMessage.value = '网络请求异常，生成失败';
      } finally {
        loading.value = false;
      }
    };

    const copyApiToken = () => {
      if (!revealedApiToken.value) return;
      navigator.clipboard.writeText(revealedApiToken.value);
      copiedApiToken.value = true;
      setTimeout(() => { copiedApiToken.value = false; }, 2500);
    };

    const revokeApiToken = async (id, name) => {
      errorMessage.value = '';
      successMessage.value = '';
      try {
        const res = await fetch(`/api/user/api-tokens/${id}`, { method: 'DELETE' });
        const data = await res.json();
        if (res.ok) {
          successMessage.value = `API Token【${name}】已吊销`;
          await fetchApiTokens();
        } else {
          errorMessage.value = data.detail || '吊销失败';
        }
      } catch (e) {
        errorMessage.value = '吊销请求异常';
      }
    };

    const getProviderIdentity = (providerKey) => {
      const match = identities.value.find((i) => i.provider === providerKey);
      if (match) return match;
      if (props.user && props.user.oauth_provider === providerKey) {
        return {
          id: 'legacy',
          provider: providerKey,
          subject: props.user.oauth_id || props.user.username
        };
      }
      return null;
    };

    const handleUnlinkProvider = async (provider) => {
      const identity = getProviderIdentity(provider.key);
      if (!identity) return;

      errorMessage.value = '';
      successMessage.value = '';
      loading.value = true;

      try {
        if (identity.id === 'legacy') {
          const res = await fetch('/api/user/unbind-oauth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ provider: provider.key })
          });
          const data = await res.json();
          if (res.ok) {
            successMessage.value = `已成功解除 ${provider.name} 绑定`;
            await fetchIdentities();
            emit('userUpdated');
          } else {
            errorMessage.value = data.detail || '解绑失败';
          }
        } else {
          const res = await fetch(`/api/user/identities/${identity.id}`, { method: 'DELETE' });
          const data = await res.json();
          if (res.ok) {
            successMessage.value = `已成功解除 ${provider.name} 绑定`;
            identities.value = identities.value.filter((i) => i.id !== identity.id);
            delete profiles.value[identity.id];
            emit('userUpdated');
          } else {
            errorMessage.value = data.detail || '解绑失败';
          }
        }
      } catch (e) {
        errorMessage.value = '解绑请求异常，请稍后重试';
      } finally {
        loading.value = false;
      }
    };

    const isPasskeyLimitReached = computed(() => passkeys.value.length >= 5);

    // 修改密码表单
    const passwordForm = reactive({
      old_password: '',
      new_password: '',
      confirm_password: ''
    });

    const checkPasswordUppercase = (val) => {
      if (/[A-Z]/.test(val)) {
        errorMessage.value = '⚠️ 密码严禁包含大写字母，请使用小写字母、数字和符号';
      } else if (errorMessage.value.includes('密码严禁包含大写字母')) {
        errorMessage.value = '';
      }
    };

    const generatePassword = () => {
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
      const generated = pwd.join('');
      passwordForm.new_password = generated;
      passwordForm.confirm_password = generated;
      errorMessage.value = '';
      successMessage.value = '已自动为您生成 32 位全小写安全随机密码！';
    };

    // 加载当前用户的通行密钥
    const fetchPasskeys = async () => {
      try {
        const res = await fetch('/api/user/passkeys');
        if (res.ok) {
          passkeys.value = await res.json();
        }
      } catch (e) {
        console.error('Failed to load passkeys', e);
      }
    };

    // 绑定当前设备的新通行密钥 (最多 5 个限制)
    const registerPasskey = async () => {
      errorMessage.value = '';
      successMessage.value = '';

      if (isPasskeyLimitReached.value) {
        errorMessage.value = '每个账号最多只允许绑定 5 个通行密钥，已达到配额上限。';
        return;
      }

      if (!window.PublicKeyCredential) {
        errorMessage.value = '当前浏览器或系统不支持 WebAuthn 通行密钥。';
        return;
      }

      loading.value = true;
      try {
        const startRes = await fetch('/api/auth/passkey/register/start', { method: 'POST' });
        if (!startRes.ok) {
          const err = await startRes.json();
          throw new Error(err.detail || '获取注册挑战失败');
        }
        const options = await startRes.json();
        options.challenge = base64urlToBuffer(options.challenge);
        options.user.id = base64urlToBuffer(options.user.id);

        const credential = await navigator.credentials.create({
          publicKey: options
        });

        if (!credential) {
          throw new Error('未创建有效凭据');
        }

        const finishPayload = {
          id: credential.id,
          rawId: bufferToBase64url(credential.rawId),
          type: credential.type,
          name: newPasskeyName.value.trim() || '我的通行密钥',
          response: {
            clientDataJSON: bufferToBase64url(credential.response.clientDataJSON),
            attestationObject: bufferToBase64url(credential.response.attestationObject)
          }
        };

        const finishRes = await fetch('/api/auth/passkey/register/finish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(finishPayload)
        });
        const finishData = await finishRes.json();

        if (finishRes.ok) {
          successMessage.value = '🎉 成功绑定当前设备通行密钥！下次可直接指纹/面容免密登录。';
          newPasskeyName.value = '';
          await fetchPasskeys();
          emit('userUpdated');
        } else {
          errorMessage.value = finishData.detail || '绑定失败，请重试';
        }
      } catch (e) {
        if (e.name === 'NotAllowedError') {
          errorMessage.value = '已取消通行密钥绑定操作。';
        } else {
          errorMessage.value = e.message || '通行密钥绑定出错';
        }
      } finally {
        loading.value = false;
      }
    };

    // 解除已绑定的通行密钥
    const deletePasskey = async (id, name) => {
      try {
        const res = await fetch(`/api/user/passkeys/${id}`, { method: 'DELETE' });
        if (res.ok) {
          successMessage.value = `通行密钥【${name}】已成功解绑`;
          await fetchPasskeys();
          emit('userUpdated');
        } else {
          const data = await res.json();
          errorMessage.value = data.detail || '解绑失败';
        }
      } catch (e) {
        console.error('Failed to delete passkey', e);
        errorMessage.value = '解绑失败';
      }
    };

    // 提交修改密码
    const submitChangePassword = async () => {
      errorMessage.value = '';
      successMessage.value = '';

      if (passwordForm.new_password !== passwordForm.confirm_password) {
        errorMessage.value = '两次输入的新密码不一致！';
        return;
      }
      if (/[A-Z]/.test(passwordForm.new_password)) {
        errorMessage.value = '新密码严禁包含大写字母！请使用纯小写字母、数字与符号。';
        return;
      }
      if (passwordForm.new_password.length < 20 || passwordForm.new_password.length > 260) {
        errorMessage.value = '密码长度必须在 20~260 字符之间！';
        return;
      }

      loading.value = true;
      try {
        const res = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            old_password: passwordForm.old_password || null,
            new_password: passwordForm.new_password
          })
        });
        const data = await res.json();
        if (res.ok) {
          successMessage.value = '密码修改成功！请妥善保存您的新密码。';
          passwordForm.old_password = '';
          passwordForm.new_password = '';
          passwordForm.confirm_password = '';
          emit('userUpdated');
        } else {
          errorMessage.value = data.detail || '修改密码失败';
        }
      } catch (e) {
        errorMessage.value = '网络请求异常，请稍后重试';
      } finally {
        loading.value = false;
      }
    };

    onMounted(() => {
      window.addEventListener('click', () => {
        activeConfirm.value = null;
      });
    });

    watch(() => props.visible, (val) => {
      profiles.value = {};
      if (val && props.openIdentities) activeTab.value = 'oauth';
      if (val) {
        errorMessage.value = '';
        successMessage.value = '';
        revealedApiToken.value = '';
        copiedApiToken.value = false;
        fetchPasskeys();
        fetchIdentities();
        fetchApiTokens();
      }
    });

    return {
      activeTab,
      oidc,
      profiles,
      loading,
      passkeys,
      identities,
      apiTokens,
      revealedApiToken,
      copiedApiToken,
      currentOrigin,
      tokenForm,
      oauthProviders,
      openOAuthTab,
      openTokensTab,
      createApiToken,
      copyApiToken,
      revokeApiToken,
      getProviderIdentity,
      profileLabel(provider) {
        const profile = profiles.value[getProviderIdentity(provider.key)?.id];
        return profile?.fields?.[profile.sources.username] || profile?.fields?.[profile.sources.display_name] || '已绑定账号';
      },
      handleUnlinkProvider,
      newPasskeyName,
      isPasskeyLimitReached,
      errorMessage,
      successMessage,
      activeConfirm,
      toggleConfirm,
      runConfirm,
      passwordForm,
      formatTime,
      checkPasswordUppercase,
      generatePassword,
      registerPasskey,
      deletePasskey,
      submitChangePassword
    };
  }
};
