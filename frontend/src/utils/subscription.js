const TARGET_QR_META = {
  clash: {
    target: 'clash',
    queryTarget: 'clash',
    label: '通用 Clash',
    formatLabel: 'YAML (Clash / Mihomo)',
    description: '适用于 OpenClash、ClashBox（鸿蒙）、Clash Verge 等客户端。',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800',
    supportsScheme: true,
    supportsTailscale: true,
    schemeLabel: 'clash:// 一键导入',
    importLabel: 'Clash 一键导入',
    importButtonClass:
      'bg-sky-50 dark:bg-sky-950 text-sky-600 dark:text-sky-300 border-sky-200 dark:border-sky-800 hover:bg-sky-100 dark:hover:bg-sky-900/60',
    urlHint: '在 OpenClash / ClashBox / Clash Verge 内扫码或导入',
    schemeHint: '手机系统相机扫码，可尝试唤起 Clash 类客户端导入'
  },
  flclash: {
    target: 'flclash',
    queryTarget: 'clash',
    label: 'FlClash',
    formatLabel: 'YAML (FlClash)',
    description: '适用于 Mac / Windows / Linux / Android；新版 FlClash 不支持订阅内嵌 Tailscale，请在 App 设置里开启自带 Tailscale（电脑端用官方版即可）。',
    badgeClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800',
    supportsScheme: true,
    supportsTailscale: false,
    schemeLabel: 'clash:// 一键导入',
    importLabel: 'FlClash 一键导入',
    importButtonClass:
      'bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/60',
    urlHint: '在 FlClash 客户端内使用扫一扫导入',
    schemeHint: '手机系统相机扫码，可直接唤起 FlClash 导入'
  },
  stash: {
    target: 'stash',
    queryTarget: 'stash',
    label: 'Stash',
    formatLabel: 'YAML (Stash iOS)',
    description: '适用于 iPhone / iPad，需要进公司内网时打开下方 Tailscale 开关即可。',
    badgeClass:
      'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/70 dark:text-cyan-300 dark:border-cyan-800',
    supportsScheme: true,
    supportsTailscale: true,
    schemeLabel: 'clash:// 一键导入',
    importLabel: 'Stash 一键导入',
    importButtonClass:
      'bg-cyan-50 dark:bg-cyan-950 text-cyan-600 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800 hover:bg-cyan-100 dark:hover:bg-cyan-900/60',
    urlHint: '在 iOS Stash 客户端内扫一扫导入',
    schemeHint: '手机系统相机扫码，可唤起 Stash 导入'
  },
  'sing-box': {
    target: 'sing-box',
    queryTarget: 'sing-box',
    label: 'Sing-box',
    formatLabel: 'JSON (Sing-box)',
    description: '适用于 Sing-box / Hiddify 等 JSON 配置客户端。',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
    supportsScheme: true,
    supportsTailscale: false,
    schemeLabel: 'sing-box:// 一键导入',
    importLabel: 'Sing-box 一键导入',
    importButtonClass:
      'bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60',
    urlHint: '在 Sing-box 客户端内使用扫一扫导入',
    schemeHint: '手机系统相机扫码，可直接唤起 Sing-box 导入'
  },
  base64: {
    target: 'base64',
    queryTarget: 'base64',
    label: 'Base64 / URI',
    formatLabel: 'TXT (Base64)',
    badgeClass:
      'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/70 dark:text-purple-300 dark:border-purple-800',
    supportsScheme: false,
    supportsTailscale: false,
    schemeLabel: '',
    importLabel: '',
    importButtonClass: '',
    urlHint: '在客户端内使用扫一扫导入 Base64 / URI 订阅链接',
    schemeHint: ''
  }
};

export const TS_HOSTNAME_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

export function isValidTsHostname(value) {
  const cleaned = (value || '').trim();
  if (!cleaned) return true;
  return TS_HOSTNAME_RE.test(cleaned);
}

/**
 * Normalize subscription export target to one of clash, sing-box, or base64.
 */
export function normalizeTarget(target) {
  if (target === 'sing-box') return 'sing-box';
  if (target === 'base64') return 'base64';
  if (target === 'flclash') return 'flclash';
  if (target === 'stash') return 'stash';
  return 'clash';
}

/**
 * Build the HTTPS subscription endpoint URL for a specific target format.
 */
export function buildSubscriptionUrl({
  origin,
  token,
  target,
  customName,
  includeTailscale = false,
  tsHostname = ''
} = {}) {
  if (!token) {
    return '';
  }
  const normalized = normalizeTarget(target);
  const meta = TARGET_QR_META[normalized];
  const params = new URLSearchParams();
  params.append('target', meta.queryTarget);
  if (customName && customName.trim()) {
    params.append('name', customName.trim());
  }
  if (meta.supportsTailscale && includeTailscale) {
    params.append('include_tailscale', 'true');
    const cleanedHost = (tsHostname || '').trim();
    if (cleanedHost && TS_HOSTNAME_RE.test(cleanedHost)) {
      params.append('ts_hostname', cleanedHost);
    }
  } else if (normalized === 'flclash') {
    params.append('include_tailscale', 'false');
  }
  const queryStr = params.toString();
  return `${origin}/c/${token}?${queryStr}`;
}

/**
 * Build the client deep-link scheme URL bound strictly to the given target format.
 */
export function buildClientSchemeUrl({
  target,
  origin,
  token,
  customName,
  defaultTitle,
  includeTailscale = false,
  tsHostname = ''
} = {}) {
  if (!token) {
    return null;
  }
  const normalized = normalizeTarget(target);
  const profileName = (customName && customName.trim()) || defaultTitle || 'sub-egress';

  if (normalized === 'clash' || normalized === 'flclash' || normalized === 'stash') {
    const subUrl = buildSubscriptionUrl({
      origin,
      token,
      target: normalized,
      customName,
      includeTailscale,
      tsHostname
    });
    return `clash://install-config?url=${encodeURIComponent(subUrl)}&name=${encodeURIComponent(profileName)}`;
  }

  if (normalized === 'sing-box') {
    const subUrl = buildSubscriptionUrl({ origin, token, target: 'sing-box', customName });
    return `sing-box://import-remote-profile?url=${encodeURIComponent(subUrl)}#${encodeURIComponent(profileName)}`;
  }

  return null;
}

/**
 * Return UI and QR metadata for the given target format.
 */
export function getTargetQrMeta(target) {
  return TARGET_QR_META[normalizeTarget(target)];
}

/**
 * Resolve the active QR code text, mode, hint, and import button state for a target.
 */
export function resolveQrPayload({
  target,
  qrMode = 'url',
  origin,
  token,
  customName,
  defaultTitle,
  includeTailscale = false,
  tsHostname = ''
} = {}) {
  const meta = getTargetQrMeta(target);
  const effectiveMode = qrMode === 'scheme' && meta.supportsScheme ? 'scheme' : 'url';
  const url = buildSubscriptionUrl({
    origin,
    token,
    target: meta.target,
    customName,
    includeTailscale,
    tsHostname
  });
  const schemeUrl = buildClientSchemeUrl({
    target: meta.target,
    origin,
    token,
    customName,
    defaultTitle,
    includeTailscale,
    tsHostname
  });
  const text = effectiveMode === 'scheme' && schemeUrl ? schemeUrl : url;
  const hint = effectiveMode === 'scheme' ? meta.schemeHint : meta.urlHint;
  const payloadLabel = effectiveMode === 'scheme' ? meta.schemeLabel : 'HTTPS 订阅链接';

  return {
    mode: effectiveMode,
    text,
    url,
    schemeUrl,
    hint,
    payloadLabel,
    meta
  };
}
