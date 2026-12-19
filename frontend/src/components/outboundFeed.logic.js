import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { buildSubscriptionUrl, isValidTsHostname, resolveQrPayload } from '../utils/subscription.js';

export default {
  name: 'OutboundFeed',
  props: {
    settings: { type: Object, required: true },
    selectedTarget: { type: String, default: 'clash' },
    routingRefreshKey: { type: Number, default: 0 }
  },
  emits: ['update:selectedTarget', 'openSettings', 'openLookup', 'tokenReset'],
  setup(props, { emit }) {
    const copied = ref(false);
    const showSubscriptionUrl = ref(false);
    const showQr = ref(false);
    const qrMode = ref('url');
    const qrWrapperRef = ref(null);
    const qrContainerRef = ref(null);
    const resettingToken = ref(false);
    const tokenResetMessage = ref('');
    const tokenResetError = ref(false);
    const includeTailscale = ref(false);
    const tsHostname = ref('');

    const tsHostnameValid = computed(() => {
      if (!['clash', 'flclash', 'stash'].includes(props.selectedTarget) || !includeTailscale.value) return true;
      return isValidTsHostname(tsHostname.value);
    });

    const tsHostnameError = computed(() => {
      if (tsHostnameValid.value) return '';
      return '仅允许字母、数字和短横线，且不能以短横线开头或结尾（1-63 位）。';
    });

    const resetSubscriptionToken = async () => {
      if (resettingToken.value || !window.confirm('重置后旧订阅链接将失效，需要在所有客户端更新链接。确定重置吗？')) return;
      resettingToken.value = true;
      tokenResetMessage.value = '';
      try {
        const res = await fetch('/api/user/regenerate-token', { method: 'POST' });
        if (!res.ok) throw new Error('reset failed');
        const data = await res.json();
        if (typeof data.new_token !== 'string' || !data.new_token) throw new Error('invalid response');
        emit('tokenReset', data.new_token);
        tokenResetError.value = false;
        tokenResetMessage.value = '订阅链接已重置，请复制新链接并更新客户端。';
      } catch (e) {
        tokenResetError.value = true;
        tokenResetMessage.value = '重置结果未确认，请刷新页面查看当前链接后再重试。';
      } finally {
        resettingToken.value = false;
      }
    };
    const customName = ref(localStorage.getItem('sub_egress_custom_name') || '');

    const onNameChange = () => {
      if (customName.value && customName.value.trim()) {
        localStorage.setItem('sub_egress_custom_name', customName.value.trim());
      } else {
        localStorage.removeItem('sub_egress_custom_name');
      }
    };

    const defaultPlaceholder = computed(() => {
      return props.settings.subscription_title || 'sub-egress';
    });

    const activeSubscriptionUrl = computed(() => {
      return buildSubscriptionUrl({
        origin: window.location.origin,
        token: props.settings.sub_hash_token,
        target: props.selectedTarget,
        customName: customName.value,
        includeTailscale: includeTailscale.value,
        tsHostname: tsHostname.value
      });
    });

    const maskedSubscriptionUrl = computed(() => {
      return (activeSubscriptionUrl.value || '').replace(/(\/c\/)[^/?#]+/, '$1••••••••••••');
    });

    const qrPayload = computed(() => {
      return resolveQrPayload({
        target: props.selectedTarget,
        qrMode: qrMode.value,
        origin: window.location.origin,
        token: props.settings.sub_hash_token,
        customName: customName.value,
        defaultTitle: defaultPlaceholder.value,
        includeTailscale: includeTailscale.value,
        tsHostname: tsHostname.value
      });
    });

    const formatExt = computed(() => qrPayload.value.meta.formatLabel);

    const renderQrCode = () => {
      nextTick(() => {
        const container = qrContainerRef.value;
        if (!container) return;
        container.innerHTML = '';
        if (!tsHostnameValid.value) return;
        const text = qrPayload.value.text;
        if (!text) return;
        if (window.QRCode) {
          const correctLevel =
            qrPayload.value.mode === 'scheme' || text.length > 140
              ? window.QRCode.CorrectLevel.L
              : window.QRCode.CorrectLevel.M;
          new window.QRCode(container, {
            text,
            width: 180,
            height: 180,
            colorDark: '#0f172a',
            colorLight: '#ffffff',
            correctLevel
          });
        }
      });
    };

    const toggleQr = () => {
      if (!tsHostnameValid.value) return;
      showQr.value = !showQr.value;
      if (showQr.value) renderQrCode();
    };

    const setQrMode = (mode) => {
      qrMode.value = mode;
      if (showQr.value) renderQrCode();
    };

    const handleDocumentClick = (e) => {
      if (showQr.value && qrWrapperRef.value && !qrWrapperRef.value.contains(e.target)) {
        showQr.value = false;
      }
    };

    const handleDocumentKeydown = (e) => {
      if (e.key === 'Escape' && showQr.value) {
        showQr.value = false;
      }
    };

    onMounted(() => {
      document.addEventListener('click', handleDocumentClick);
      document.addEventListener('keydown', handleDocumentKeydown);
    });

    onBeforeUnmount(() => {
      document.removeEventListener('click', handleDocumentClick);
      document.removeEventListener('keydown', handleDocumentKeydown);
    });

    watch(() => qrPayload.value.text, () => {
      if (showQr.value) renderQrCode();
    });

    watch(tsHostnameValid, (valid) => {
      if (!valid && showQr.value) showQr.value = false;
    });

    const copySubscriptionUrl = () => {
      if (!activeSubscriptionUrl.value || !tsHostnameValid.value) return;
      navigator.clipboard.writeText(activeSubscriptionUrl.value);
      copied.value = true;
      setTimeout(() => { copied.value = false; }, 2500);
    };

    const setTarget = (t) => {
      emit('update:selectedTarget', t);
    };

    const routeQuery = ref('');
    const checkingRoute = ref(false);
    const routeResult = ref(null);
    const routeCheckError = ref('');

    const checkRoute = async () => {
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

    watch(() => props.routingRefreshKey, () => {
      if (routeResult.value && routeQuery.value.trim()) {
        checkRoute();
      }
    });

    const routeBadgeClass = (category) => {
      if (category === 'premium') return 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800';
      if (category === 'direct') return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800';
      if (category === 'reject') return 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800';
      if (category === 'main') return 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800';
      return 'bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800';
    };

    return {
      copied,
      showSubscriptionUrl,
      showQr,
      qrWrapperRef,
      qrContainerRef,
      resettingToken,
      tokenResetMessage,
      tokenResetError,
      resetSubscriptionToken,
      includeTailscale,
      tsHostname,
      tsHostnameValid,
      tsHostnameError,
      customName,
      onNameChange,
      defaultPlaceholder,
      activeSubscriptionUrl,
      maskedSubscriptionUrl,
      qrPayload,
      formatExt,
      toggleQr,
      setQrMode,
      copySubscriptionUrl,
      setTarget,
      routeQuery,
      checkingRoute,
      routeResult,
      routeCheckError,
      checkRoute,
      routeBadgeClass
    };
  }
};
