import { onMounted, ref } from 'vue';

export function useOidc() {
  const config = ref({enabled: false, profile: false, name: '统一登录'});
  onMounted(async () => {
    try {
      const response = await fetch('/api/auth/oidc/config');
      if (response.ok) config.value = await response.json();
    } catch {
      config.value.enabled = false;
    }
  });
  return config;
}
