<template>
    <div v-if="visible" class="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4">
      <div class="fixed inset-0 bg-slate-900/60 backdrop-blur-xs transition-opacity" @click="$emit('close')"></div>

      <div class="relative bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 max-w-2xl max-h-[92dvh] overflow-y-auto w-full p-4 md:p-7 z-10">
        <!-- 弹窗标题 -->
        <div class="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-700 mb-5">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center">
              <i class="fa-solid fa-user-shield text-lg"></i>
            </div>
            <div>
              <h3 class="text-lg font-bold text-slate-900 dark:text-white">个人安全中心</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400">当前账号: <span class="font-semibold text-slate-700 dark:text-slate-200">{{ user.username }}</span> ({{ user.role === 'admin' ? '系统管理员' : '普通成员' }})</p>
            </div>
          </div>
          <button @click="$emit('close')" class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer">
            <i class="fa-solid fa-xmark text-lg"></i>
          </button>
        </div>

        <!-- 标签页切换 -->
        <div class="flex overflow-x-auto whitespace-nowrap [&>button]:shrink-0 [&>button]:grow [&>button]:justify-center border-b border-slate-200 dark:border-slate-700 mb-5">
          <button @click="activeTab = 'passkeys'" 
                  :class="{'border-sky-500 text-sky-600 dark:text-sky-400 font-semibold': activeTab === 'passkeys', 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300': activeTab !== 'passkeys'}"
                  class="pb-2.5 px-3.5 text-xs sm:text-sm border-b-2 transition-all flex items-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-fingerprint"></i>
            <span>通行密钥</span>
            <span class="px-1.5 py-0.2 text-[10px] rounded-full bg-slate-100 dark:bg-slate-700 font-mono">{{ passkeys.length }}/5</span>
          </button>

          <button @click="activeTab = 'password'" 
                  :class="{'border-sky-500 text-sky-600 dark:text-sky-400 font-semibold': activeTab === 'password', 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300': activeTab !== 'password'}"
                  class="pb-2.5 px-3.5 text-xs sm:text-sm border-b-2 transition-all flex items-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-key"></i>
            <span>修改密码</span>
          </button>

          <button @click="openOAuthTab" 
                  :class="{'border-sky-500 text-sky-600 dark:text-sky-400 font-semibold': activeTab === 'oauth', 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300': activeTab !== 'oauth'}"
                  class="pb-2.5 px-3.5 text-xs sm:text-sm border-b-2 transition-all flex items-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-id-card-clip"></i>
            <span>第三方登录</span>
            <span v-if="identities.length" class="w-2 h-2 rounded-full bg-emerald-500"></span>
          </button>

          <button @click="openTokensTab"
                  :class="{'border-sky-500 text-sky-600 dark:text-sky-400 font-semibold': activeTab === 'tokens', 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300': activeTab !== 'tokens'}"
                  class="pb-2.5 px-3.5 text-xs sm:text-sm border-b-2 transition-all flex items-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-terminal"></i>
            <span>API 密钥</span>
            <span class="px-1.5 py-0.2 text-[10px] rounded-full bg-slate-100 dark:bg-slate-700 font-mono">{{ apiTokens.length }}/10</span>
          </button>
        </div>

        <!-- 提示信息 -->
        <div v-if="errorMessage" class="mb-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <i class="fa-solid fa-circle-exclamation shrink-0"></i>
          <span class="flex-1 leading-relaxed">{{ errorMessage }}</span>
        </div>
        <div v-if="successMessage" class="mb-4 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
          <i class="fa-solid fa-circle-check shrink-0"></i>
          <span class="flex-1 leading-relaxed">{{ successMessage }}</span>
        </div>

        <!-- 页签 1: 通行密钥绑定与列表 (最多 5 个限制 + 记录名称、创建时间、使用时间) -->
        <div v-if="activeTab === 'passkeys'" class="space-y-4">
          <!-- 绑定新通行密钥卡片 -->
          <div class="p-4 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-100 dark:border-sky-900/40">
            <div class="flex items-center justify-between mb-2">
              <h4 class="text-xs font-bold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                <i class="fa-solid fa-shield-halved"></i>
                <span>添加当前设备通行密钥</span>
              </h4>
              <span class="text-[11px] font-mono" :class="isPasskeyLimitReached ? 'text-rose-500 font-bold' : 'text-sky-600 dark:text-sky-400'">
                已绑定: {{ passkeys.length }} / 5 个 (上限 5 个)
              </span>
            </div>
            <p class="text-[11px] text-sky-700 dark:text-sky-400 mb-3 leading-relaxed">
              支持通过 Apple Touch ID / Face ID、Windows Hello 或 FIDO2 硬件密钥一键免密认证。
            </p>

            <div v-if="isPasskeyLimitReached" class="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2">
              <i class="fa-solid fa-triangle-exclamation shrink-0"></i>
              <span>已达到最大配额限制 (5/5)，若需绑定新设备请先在下方解除已弃用的密钥。</span>
            </div>

            <div v-else class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input v-model="newPasskeyName" type="text" placeholder="设置密钥名称 (例如: MacBook Pro, iPhone 16)" 
                     class="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500">
              <button @click="registerPasskey" :disabled="loading || isPasskeyLimitReached"
                      class="px-4 py-2 text-xs font-semibold rounded-xl bg-sky-600 hover:bg-sky-500 text-white shadow-xs transition-all flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer">
                <i v-if="loading" class="fa-solid fa-circle-notch fa-spin"></i>
                <i v-else class="fa-solid fa-plus"></i>
                <span>立即绑定当前设备</span>
              </button>
            </div>
          </div>

          <!-- 已绑定密钥详细列表 -->
          <div>
            <div class="flex items-center justify-between mb-2">
              <h5 class="text-xs font-semibold text-slate-700 dark:text-slate-300">已绑定的通行密钥列表</h5>
              <span class="text-[10px] text-slate-400">记录名称、创建时间与最后验证时间</span>
            </div>

            <div v-if="passkeys.length === 0" class="text-center py-7 text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
              <i class="fa-solid fa-fingerprint text-2xl text-slate-300 dark:text-slate-600 mb-2 block"></i>
              暂未绑定通行密钥，建议点击上方按钮绑定当前设备
            </div>

            <div v-else class="divide-y divide-slate-100 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
              <div v-for="pk in passkeys" :key="pk.id" class="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-750 transition-colors">
                <div class="flex items-start gap-3">
                  <div class="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-950/80 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0 mt-0.5">
                    <i class="fa-solid fa-shield-halved text-sm"></i>
                  </div>
                  <div>
                    <div class="flex items-center gap-2">
                      <span class="text-xs font-bold text-slate-800 dark:text-slate-200">{{ pk.name }}</span>
                      <span class="px-1.5 py-0.2 text-[10px] rounded bg-slate-100 dark:bg-slate-700 text-slate-500 font-mono">ID: {{ pk.credential_id }}</span>
                    </div>
                    <div class="text-[11px] text-slate-400 mt-1 space-x-3">
                      <span><i class="fa-regular fa-calendar-plus mr-1"></i>创建: {{ formatTime(pk.created_at) }}</span>
                      <span><i class="fa-regular fa-clock mr-1"></i>最后使用: {{ formatTime(pk.last_used_at) }}</span>
                      <span class="font-mono">验签: {{ pk.sign_count }}次</span>
                    </div>
                  </div>
                </div>

                <div class="relative inline-block self-end sm:self-center shrink-0">
                  <button @click.stop="toggleConfirm(`pk-${pk.id}`, `确定要解绑通行密钥【${pk.name}】吗？解绑后将无法使用该设备免密登录。`, () => deletePasskey(pk.id, pk.name))"
                          class="px-2.5 py-1 text-xs text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-1">
                    <i class="fa-regular fa-trash-can"></i><span>解绑</span>
                  </button>
                  <div v-if="activeConfirm && activeConfirm.id === `pk-${pk.id}`"
                       @click.stop
                       class="absolute right-0 bottom-full mb-1 z-40 w-56 p-3 bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 text-xs text-left">
                    <div class="flex items-start gap-1.5 mb-2 text-slate-800 dark:text-slate-200">
                      <i class="fa-solid fa-triangle-exclamation text-amber-500 mt-0.5 shrink-0"></i>
                      <span class="text-[11px] leading-tight">{{ activeConfirm.msg }}</span>
                    </div>
                    <div class="flex justify-end gap-1.5">
                      <button @click="activeConfirm = null" class="px-2 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer">取消</button>
                      <button @click="runConfirm" class="px-2 py-0.5 text-[11px] rounded bg-rose-600 hover:bg-rose-500 text-white font-medium cursor-pointer">确定解绑</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 页签 2: 修改自身密码 (20~260位，纯小写+数字+符号) -->
        <form v-else-if="activeTab === 'password'" @submit.prevent="submitChangePassword" class="space-y-4">
          <div v-if="user.has_password !== false">
            <label class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">当前原密码</label>
            <input v-model="passwordForm.old_password" type="password" required placeholder="请输入当前原密码"
                   class="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500">
          </div>
          <div v-else class="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs">
            <i class="fa-solid fa-info-circle mr-1"></i>您当前账号尚未设置过独立密码，本次提交将直接为您设置新密码。
          </div>

          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                设置新密码 <span class="text-slate-400 font-normal">(20~260位，严禁大写字母)</span>
              </label>
              <button type="button" @click="generatePassword" class="text-xs text-sky-500 hover:underline cursor-pointer">
                <i class="fa-solid fa-wand-magic-sparkles mr-0.5"></i>自动生成 32 位合规密码
              </button>
            </div>
            <input v-model="passwordForm.new_password" @input="checkPasswordUppercase(passwordForm.new_password)"
                   type="text" required placeholder="纯小写字母 + 数字 + 符号"
                   class="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-sky-500">
            <div class="flex items-center justify-between mt-1 text-[11px] text-slate-400">
              <span :class="{'text-emerald-500': passwordForm.new_password.length >= 20, 'text-rose-500': passwordForm.new_password.length > 0 && passwordForm.new_password.length < 20}">
                当前长度: {{ passwordForm.new_password.length }}/260 (至少20位)
              </span>
            </div>
          </div>

          <div>
            <label class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">确认新密码</label>
            <input v-model="passwordForm.confirm_password" type="text" required placeholder="请再次输入新密码"
                   class="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-sky-500">
          </div>

          <button type="submit" :disabled="loading"
                  class="w-full py-2.5 px-4 rounded-xl text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white shadow-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 mt-2 cursor-pointer">
            <i v-if="loading" class="fa-solid fa-circle-notch fa-spin"></i>
            <span>{{ loading ? '正在提交...' : '确认更新密码' }}</span>
          </button>
        </form>

        <!-- 页签 3: 第三方登录绑定 (GitHub 与 OIDC) -->
        <div v-else-if="activeTab === 'oauth'" class="space-y-4">
          <div v-for="provider in oauthProviders" :key="provider.key"
               class="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-750 shadow-xs">
            <!-- 卡片头部: 统一尺寸图标 + 标题/描述 + 右侧统一胶囊徽标 -->
            <div class="flex items-center justify-between mb-3">
              <div class="flex items-center gap-3">
                <div :class="provider.iconBoxClass" class="w-9 h-9 rounded-xl flex items-center justify-center text-lg shrink-0">
                  <i :class="provider.icon"></i>
                </div>
                <div>
                  <h4 class="text-xs font-bold text-slate-800 dark:text-slate-100">{{ provider.name }}</h4>
                  <p v-if="!getProviderIdentity(provider.key)" class="text-[11px] text-slate-400">{{ provider.desc }}</p>
                </div>
              </div>
              <div>
                <span v-if="getProviderIdentity(provider.key)" 
                      class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                  <i class="fa-solid fa-check text-[10px]"></i>已绑定
                </span>
                <span v-else 
                      class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-700 text-slate-500 border border-slate-200 dark:border-slate-600">
                  未绑定
                </span>
              </div>
            </div>

            <!-- 已绑定状态主体 -->
            <div v-if="getProviderIdentity(provider.key)" class="relative pt-3 border-t border-slate-100 dark:border-slate-700/80">
              <IdentityDetails :provider="provider" :identity="getProviderIdentity(provider.key)"
                :profile="profiles[getProviderIdentity(provider.key).id]"
                :sync="oidc.profile && (provider.key === 'github' || (provider.key === 'oidc' && oidc.enabled))" />

              <div class="absolute right-0 bottom-0">
                <button @click.stop="toggleConfirm(`oauth-${provider.key}`, `确定解除 ${provider.name}（${profileLabel(provider)}）与 ${user.username} 的绑定吗？同步资料也会移除。`, () => handleUnlinkProvider(provider))"
                        :disabled="loading"
                        :aria-label="`解除 ${provider.name} 绑定`"
                        class="text-xs text-slate-500 hover:text-rose-600 cursor-pointer">
                  解除绑定
                </button>
                <div v-if="activeConfirm && activeConfirm.id === `oauth-${provider.key}`"
                     @click.stop
                     class="absolute right-0 bottom-full mb-1 z-40 w-56 p-3 bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 text-xs text-left">
                  <div class="flex items-start gap-1.5 mb-2 text-slate-800 dark:text-slate-200">
                    <i class="fa-solid fa-triangle-exclamation text-amber-500 mt-0.5 shrink-0"></i>
                    <span class="text-[11px] leading-tight">{{ activeConfirm.msg }}</span>
                  </div>
                  <div class="flex justify-end gap-1.5">
                    <button @click="activeConfirm = null" class="px-2 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer">取消</button>
                    <button @click="runConfirm" class="px-2 py-0.5 text-[11px] rounded bg-rose-600 hover:bg-rose-500 text-white font-medium cursor-pointer">确定解绑</button>
                  </div>
                </div>
              </div>
            </div>

            <!-- 未绑定状态主体 -->
            <div v-else class="pt-3 border-t border-slate-100 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div class="text-xs text-slate-500 dark:text-slate-400">
                尚未绑定此第三方身份源，绑定后可在登录页通过外部认证直接登录
              </div>
              <a :href="provider.bindUrl"
                 class="px-3.5 py-1.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-500 rounded-xl shadow-xs transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 self-end sm:self-center">
                <i class="fa-solid fa-plus"></i>
                <span>立即绑定</span>
              </a>
            </div>
          </div>
        </div>

        <!-- 页签 4: 个人 API Token (Agent / 脚本调用) -->
        <div v-else-if="activeTab === 'tokens'" class="space-y-4">
          <div class="p-4 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-100 dark:border-sky-900/40 space-y-3">
            <div class="flex items-center justify-between">
              <h4 class="text-xs font-bold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                <i class="fa-solid fa-terminal"></i>
                <span>生成个人 API Token (Bearer)</span>
              </h4>
              <span class="text-[11px] font-mono text-sky-700 dark:text-sky-400">
                已启用 {{ apiTokens.length }} / 10
              </span>
            </div>
            <p class="text-[11px] text-sky-800 dark:text-sky-300/80 leading-relaxed">
              用于 Agent 或自动化脚本通过 <code class="font-mono font-bold">Authorization: Bearer se_pat_...</code> 直接调用 API，继承当前账号权限并可随时独立吊销（禁止改密码/删密钥等高危操作）。
            </p>
            <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input v-model="tokenForm.name" type="text" placeholder="备注名称 (例如: Mac15-Agent)"
                     class="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500">
              <select v-model="tokenForm.expires_in_days"
                      class="px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500">
                <option :value="null">永久有效</option>
                <option :value="90">90 天</option>
                <option :value="365">365 天</option>
              </select>
              <button type="button" @click="createApiToken" :disabled="loading || !tokenForm.name.trim() || apiTokens.length >= 10"
                      class="px-4 py-2 text-xs font-semibold rounded-xl bg-sky-600 hover:bg-sky-500 text-white shadow-xs transition-all flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer">
                <i v-if="loading" class="fa-solid fa-circle-notch fa-spin"></i>
                <i v-else class="fa-solid fa-plus"></i>
                <span>生成 API Token</span>
              </button>
            </div>
          </div>

          <!-- 明文单次展示区 -->
          <div v-if="revealedApiToken" class="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <i class="fa-solid fa-triangle-exclamation text-amber-600"></i>
                <span>请立即复制保存，明文密钥仅展示这一次</span>
              </span>
              <button type="button" @click="copyApiToken"
                      class="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-amber-600 hover:bg-amber-500 text-white transition cursor-pointer">
                <i class="fa-solid mr-1" :class="copiedApiToken ? 'fa-check' : 'fa-copy'"></i>
                <span>{{ copiedApiToken ? '已复制' : '复制 Token' }}</span>
              </button>
            </div>
            <div class="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 font-mono text-xs text-slate-800 dark:text-slate-100 break-all select-all">
              {{ revealedApiToken }}
            </div>
            <div class="text-[10px] font-mono text-amber-900/80 dark:text-amber-300/80 break-all">
              示例: curl -H "Authorization: Bearer {{ revealedApiToken }}" {{ currentOrigin }}/api/routing/check?query=gemini.google.com
            </div>
          </div>

          <!-- 已创建列表 -->
          <div>
            <div class="flex items-center justify-between mb-2">
              <h5 class="text-xs font-semibold text-slate-700 dark:text-slate-300">已创建的 API Token</h5>
              <span class="text-[10px] text-slate-400">后端仅存 SHA-256 哈希</span>
            </div>

            <div v-if="apiTokens.length === 0" class="text-center py-7 text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
              <i class="fa-solid fa-terminal text-2xl text-slate-300 dark:text-slate-600 mb-2 block"></i>
              暂未创建个人 API Token
            </div>

            <div v-else class="divide-y divide-slate-100 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
              <div v-for="tk in apiTokens" :key="tk.id" class="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-750 transition-colors">
                <div class="min-w-0">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-xs font-bold text-slate-800 dark:text-slate-200">{{ tk.name }}</span>
                    <span class="px-1.5 py-0.2 text-[10px] rounded bg-slate-100 dark:bg-slate-700 text-slate-500 font-mono">{{ tk.token_prefix }}...</span>
                    <span v-if="tk.is_expired" class="px-1.5 py-0.2 text-[10px] rounded bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 font-semibold">已过期</span>
                  </div>
                  <div class="text-[11px] text-slate-400 mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span><i class="fa-regular fa-calendar-plus mr-1"></i>创建: {{ formatTime(tk.created_at) }}</span>
                    <span><i class="fa-regular fa-clock mr-1"></i>最后调用: {{ formatTime(tk.last_used_at) }}</span>
                    <span><i class="fa-regular fa-hourglass-half mr-1"></i>到期: {{ tk.expires_at ? formatTime(tk.expires_at) : '永久有效' }}</span>
                  </div>
                </div>

                <div class="relative inline-block self-end sm:self-center shrink-0">
                  <button @click.stop="toggleConfirm(`tk-${tk.id}`, `确定吊销 API Token【${tk.name}】吗？吊销后使用该令牌的脚本将立即失效。`, () => revokeApiToken(tk.id, tk.name))"
                          class="px-2.5 py-1 text-xs text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-1">
                    <i class="fa-solid fa-ban"></i><span>吊销</span>
                  </button>
                  <div v-if="activeConfirm && activeConfirm.id === `tk-${tk.id}`"
                       @click.stop
                       class="absolute right-0 bottom-full mb-1 z-40 w-56 p-3 bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 text-xs text-left">
                    <div class="flex items-start gap-1.5 mb-2 text-slate-800 dark:text-slate-200">
                      <i class="fa-solid fa-triangle-exclamation text-amber-500 mt-0.5 shrink-0"></i>
                      <span class="text-[11px] leading-tight">{{ activeConfirm.msg }}</span>
                    </div>
                    <div class="flex justify-end gap-1.5">
                      <button @click="activeConfirm = null" class="px-2 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer">取消</button>
                      <button @click="runConfirm" class="px-2 py-0.5 text-[11px] rounded bg-rose-600 hover:bg-rose-500 text-white font-medium cursor-pointer">确定吊销</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 底部关闭按钮 -->
        <div class="mt-6 pt-4 border-t border-slate-200 dark:border-slate-700 flex justify-end">
          <button @click="$emit('close')" class="px-4 py-2 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 transition-all cursor-pointer">
            关 闭
          </button>
        </div>
      </div>
    </div>
  
</template>

<script>
import component from './userSecurityModal.logic.js';
export default component;
</script>
