<script setup>
import { computed, ref } from 'vue';

const props = defineProps({ identity: Object, provider: Object, profile: Object, sync: Boolean });
const failedImage = ref('');
const raw = computed(() => props.profile?.fields || {});
const mapped = key => raw.value[props.profile?.sources?.[key]];
const username = computed(() => mapped('username'));
const display = computed(() => mapped('display_name') || username.value || props.provider.name);
const photo = computed(() => mapped('avatar'));
const labels = {
  sub: '身份编号', id: '账号编号', name: '姓名', display_name: '显示名称', preferred_username: '用户名',
  login: '用户名', given_name: '名', family_name: '姓', middle_name: '中间名', locale: '语言',
  email: '邮箱', email_verified: '邮箱已验证', picture: '头像地址', avatar_url: '头像地址',
  groups: '所属群组', client_groups: '应用群组', amr: '认证方式', auth_time: '认证时间',
  followers: '关注者', following: '关注中', public_repos: '公开仓库', public_gists: '公开 Gist',
  company: '公司', location: '所在地', bio: '简介', blog: '网站', html_url: '主页', created_at: '注册时间',
  updated_at: '更新时间', emails: '邮箱列表', organizations: '组织成员关系', teams: '所属团队',
  social_accounts: '社交账号', pronouns: '称谓', twitter_username: '社交用户名', type: '账号类别',
  hireable: '接受工作邀请', site_admin: '站点管理员', userinfo: '用户资料接口',
  public: '公开', owned_private_repos: '自有私有仓库数', total_private_repos: '私有仓库数',
  private_gists: '私有 Gist', collaborators: '协作者数', two_factor_authentication: '已启用双重验证'
};
const states = {not_granted: '未授权', failed: '获取失败', truncated: '超出分页上限', not_provided: '未提供', ok: '已获取'};
function format(value) {
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) return value.length ? value.join('、') : '无';
  return value ?? '未提供';
}
function describe(item) {
  return [item.email, item.primary && '主邮箱', item.email && (item.verified ? '已验证' : '未验证'),
    item.visibility, item['organization.login'], item.name, item.role, item.state, item.provider, item.url]
    .filter(Boolean).join(' · ');
}
</script>

<template>
  <div class="flex items-center gap-3 min-w-0">
    <div class="w-11 h-11 bg-slate-100 dark:bg-slate-700 rounded-full flex items-center justify-center overflow-hidden font-semibold shrink-0">
      <img v-if="photo && photo !== failedImage" :src="photo" alt="" referrerpolicy="no-referrer"
           class="w-full h-full object-cover" @error="failedImage = photo">
      <span v-else>{{ Array.from(display)[0] }}</span>
    </div>
    <div class="min-w-0 flex-1">
      <div class="font-semibold text-sm truncate" :title="display">{{ display }}</div>
      <div class="text-xs text-slate-500 dark:text-slate-400 truncate">
        {{ username ? `@${username}` : (profile ? '未提供用户名' : '尚未同步个人资料') }}
      </div>
    </div>
    <a v-if="sync" :href="`/api/auth/${provider.key}/start?mode=refresh`"
       class="text-xs shrink-0 font-semibold text-sky-700 dark:text-sky-300 hover:underline">同步完整资料</a>
  </div>
  <details class="mt-3 open:pb-7 text-xs text-slate-600 dark:text-slate-300">
    <summary class="cursor-pointer select-none">资料详情</summary>
    <div class="space-y-2 mt-3 break-all">
      <div>来源：{{ identity.issuer }}</div>
      <div>绑定标识：{{ identity.subject }}</div>
      <template v-if="profile">
        <div>同步时间：{{ new Date(profile.synced_at).toLocaleString() }}</div>
        <div>申请范围：{{ profile.requested?.join(' · ') }}</div>
        <div>实际授权：{{ profile.scopes?.join(' · ') || '提供方未返回' }}</div>
        <div v-if="profile.userinfo">用户资料接口：{{ states[profile.userinfo] }}</div>
        <dl class="divide-y divide-slate-200 dark:divide-slate-700">
          <div v-for="(value, key) in raw" :key="key" class="py-2 grid grid-cols-[38%_1fr] gap-2">
            <dt>{{ labels[key] || key }}<code v-if="labels[key]" class="block text-[10px] opacity-70">{{ key }}</code></dt>
            <dd>{{ format(value) }}</dd>
          </div>
        </dl>
        <section v-for="(items, key) in profile.extra" :key="key">
          <b>{{ labels[key] || key }}</b>
          <div v-if="!Array.isArray(items)">{{ states[items] || '未提供' }}</div>
          <div v-else-if="!items.length">无</div>
          <div v-else v-for="(item, index) in items" :key="index" class="py-1">{{ describe(item) }}</div>
        </section>
        <details>
          <summary class="cursor-pointer">开发者视图 · 已过滤的资料 JSON</summary>
          <pre class="mt-2 whitespace-pre-wrap break-all bg-slate-100 dark:bg-slate-900 p-3 rounded-lg">{{ JSON.stringify(profile, null, 2) }}</pre>
        </details>
      </template>
      <div v-else>尚无资料快照。同步资料不会更换已绑定的账号。</div>
    </div>
  </details>
</template>
