<template>
    <div v-if="visible" class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div class="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl max-w-xl w-full p-6 space-y-5 max-h-[92vh] flex flex-col">
        <!-- 弹窗标题 -->
        <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-700 pb-3 shrink-0">
          <div class="flex items-center gap-2.5">
            <div class="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-600 dark:text-sky-400 flex items-center justify-center">
              <i class="fa-solid fa-sliders"></i>
            </div>
            <div>
              <h3 class="font-bold text-base text-slate-900 dark:text-white">订阅偏好与分流规则设置</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400">配置用户级直连域名、双出站端口与自定义规则</p>
            </div>
          </div>
          <button @click="$emit('close')" class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
            <i class="fa-solid fa-xmark text-lg"></i>
          </button>
        </div>

        <!-- 标签页导航 -->
        <div class="flex border-b border-slate-200 dark:border-slate-700 shrink-0">
          <button @click="activeTab = 'rules'" 
                  :class="{'border-sky-500 text-sky-600 dark:text-sky-400 font-bold': activeTab === 'rules', 'border-transparent text-slate-500': activeTab !== 'rules'}"
                  class="pb-2.5 px-4 text-xs border-b-2 transition-all flex items-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-route"></i>
            <span>直连与分流规则 (用户级)</span>
          </button>
          <button @click="activeTab = 'groups'" 
                  :class="{'border-sky-500 text-sky-600 dark:text-sky-400 font-bold': activeTab === 'groups', 'border-transparent text-slate-500': activeTab !== 'groups'}"
                  class="pb-2.5 px-4 text-xs border-b-2 transition-all flex items-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-layer-group"></i>
            <span>策略组卡片</span>
          </button>
          <button @click="activeTab = 'lookup'" 
                  :class="{'border-sky-500 text-sky-600 dark:text-sky-400 font-bold': activeTab === 'lookup', 'border-transparent text-slate-500': activeTab !== 'lookup'}"
                  class="pb-2.5 px-4 text-xs border-b-2 transition-all flex items-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-magnifying-glass-location"></i>
            <span>分流清单速查</span>
          </button>
          <button @click="activeTab = 'ports'" 
                  :class="{'border-sky-500 text-sky-600 dark:text-sky-400 font-bold': activeTab === 'ports', 'border-transparent text-slate-500': activeTab !== 'ports'}"
                  class="pb-2.5 px-4 text-xs border-b-2 transition-all flex items-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-network-wired"></i>
            <span>双端口与订阅参数</span>
          </button>
          <button v-if="false" @click="activeTab = 'security'" 
                  :class="{'border-sky-500 text-sky-600 dark:text-sky-400 font-bold': activeTab === 'security', 'border-transparent text-slate-500': activeTab !== 'security'}"
                  class="pb-2.5 px-4 text-xs border-b-2 transition-all flex items-center gap-1.5">
            <i class="fa-solid fa-key"></i>
            <span>安全令牌</span>
          </button>
        </div>

        <!-- 表单主体 (支持内部滚动) -->
        <div class="flex-1 overflow-y-auto space-y-4 pr-1">

          <!-- TAB 1: 域名直连与分流规则 (用户级核心) -->
          <div v-if="activeTab === 'rules'" class="space-y-4">
            <!-- 1. 强制直连域名清单 -->
            <div class="p-3.5 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 space-y-2">
              <div class="flex items-center justify-between">
                <label class="block text-xs font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                  <i class="fa-solid fa-shield-halved text-emerald-600"></i>
                  <span>Fake-IP 豁免直连域名 (Fake-IP Bypass)</span>
                </label>
                <span class="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200 font-bold">
                  DIRECT + Fake-IP 豁免
                </span>
              </div>
              <p class="text-[11px] text-emerald-800 dark:text-emerald-300/80 leading-relaxed">
                仅填写需要<strong>绕过 Fake-IP 获取真实 IP</strong> 且强制直连的域名（如自建或内网排障域名），将置顶直连并写入 DNS <span class="font-mono font-bold">fake-ip-filter</span>。
              </p>
              <textarea v-model="editSettings.fake_ip_bypass_domains" rows="3" 
                        placeholder="每行一个或逗号分隔，例如:&#10;example.com&#10;+.corp.internal&#10;192.168.0.0/16"
                        class="w-full px-3 py-2 text-xs font-mono rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"></textarea>
              <div class="text-[10px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <i class="fa-solid fa-circle-info"></i>
                <span>普通公网直连域名无需填这里，直接放在「策略组卡片」中设为直连即可。</span>
              </div>
            </div>

            <!-- 2. 强制普通代理域名清单 -->
            <div>
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                强制走主代理域名 (Custom Proxy Domains)
              </label>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                需要强制经由普通「主出站」分流的域名（可用来把系统内置高级域名拉回便宜节点，逗号或换行分隔）。
              </p>
              <input v-model="editSettings.custom_proxy_domains" type="text" placeholder="例如: huggingface.co, docker.io"
                     class="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500">
            </div>

            <!-- 3. 我的精选高级域名清单 -->
            <div class="p-3.5 rounded-xl bg-amber-50/60 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 space-y-2">
              <div class="flex items-center justify-between">
                <label class="block text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                  <i class="fa-solid fa-star text-amber-500"></i>
                  <span>我的精选高级域名 (Custom Premium Domains)</span>
                </label>
                <span class="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/70 text-amber-800 dark:text-amber-200 font-bold">
                  仅对本人订阅生效
                </span>
              </div>
              <p class="text-[11px] text-amber-800/90 dark:text-amber-300/80 leading-relaxed">
                追加你想额外走自己「精选高级」线路的域名（每行一个或逗号分隔）。留空则沿用系统内置 AI 域名与平台全局配置。
              </p>
              <textarea v-model="editSettings.custom_premium_domains" rows="3"
                        placeholder="例如:&#10;sora.com&#10;manus.im"
                        class="w-full px-3 py-2 text-xs font-mono rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-amber-500"></textarea>
            </div>

            <!-- 4. 自定义原生 Clash 分流规则注入 -->
            <div>
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                原生 Clash 自定义分流规则注入 (Custom Rules Inject)
              </label>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                直接注入到订阅配置的规则流中（支持 <code>__MAIN_PROXY__</code> 主出站与 <code>__PREMIUM_PROXY__</code> 精选高级占位符），支持注释。
              </p>
              <textarea v-model="editSettings.custom_rules" rows="3" 
                        placeholder="例如:&#10;DOMAIN-KEYWORD,google,__MAIN_PROXY__&#10;DOMAIN-SUFFIX,openai.com,__PREMIUM_PROXY__&#10;IP-CIDR,192.168.100.0/24,DIRECT"
                        class="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500"></textarea>
            </div>
          </div>

          <!-- TAB 1.5: 策略组卡片 (个人可自维护，Clash 客户端直接显示为独立策略组) -->
          <div v-else-if="activeTab === 'groups'" class="space-y-4">
            <div class="p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-800/60 text-[11px] text-sky-900 dark:text-sky-200 flex items-center justify-between gap-2 flex-wrap">
              <span>每张卡片都会在 Clash 客户端里生成独立的策略组（如 <strong>Gemini</strong>、<strong>Claude</strong>），可在客户端直接单独切出口。</span>
              <div class="flex items-center gap-2 shrink-0">
                <button type="button" @click="addRouteGroup" class="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer">
                  + 新增卡片
                </button>
                <button type="button" @click="resetRouteGroups" :disabled="savingGroups" class="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-white dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer disabled:opacity-50">
                  恢复默认
                </button>
              </div>
            </div>

            <div v-if="groupMessage" class="p-2.5 rounded-lg text-xs border" :class="groupError ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800' : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'">
              {{ groupMessage }}
            </div>

            <div v-if="loadingGroups" class="p-6 text-center text-xs text-slate-400">
              <i class="fa-solid fa-circle-notch fa-spin mr-1"></i> 正在加载策略组卡片...
            </div>
            <div v-else class="space-y-3">
              <div v-for="(grp, idx) in routeGroups" :key="idx" class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/50 space-y-2.5">
                <div class="flex items-center gap-2 flex-wrap">
                  <input v-model="grp.name" type="text" placeholder="策略组名称 (如 Gemini)"
                         class="flex-1 min-w-[120px] px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                  <select v-model="grp.default_target"
                          class="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200">
                    <option value="premium">默认走 精选高级</option>
                    <option value="main">默认走 主出站</option>
                    <option value="direct">默认走 直连</option>
                    <option value="[地区·日区] 🇯🇵 日本节点">默认走 日本节点（可固定单节点）</option>
                    <option value="[地区·美区] 🇺🇸 美国节点">默认走 美国节点（可固定单节点）</option>
                    <option value="[地区·港区] 🇭🇰 香港节点">默认走 香港节点（可固定单节点）</option>
                    <option value="[地区·狮城] 🇸🇬 新加坡节点">默认走 新加坡节点（可固定单节点）</option>
                    <option value="[地区·台区] 🇨🇳 台湾节点">默认走 台湾节点（可固定单节点）</option>
                    <option value="[地区·韩区] 🇰🇷 韩国节点">默认走 韩国节点（可固定单节点）</option>
                    <option value="[地区·英区] 🇬🇧 英国节点">默认走 英国节点（可固定单节点）</option>
                    <option value="[地区·德区] 🇩🇪 德国节点">默认走 德国节点（可固定单节点）</option>
                    <option value="[动态·日区] 🇯🇵 日本最佳低延迟">默认走 日本优选（仅自动）</option>
                    <option value="[动态·美区] 🇺🇸 美国最佳低延迟">默认走 美国优选</option>
                    <option value="[动态·港区] 🇭🇰 香港最佳低延迟">默认走 香港优选</option>
                    <option value="[动态·狮城] 🇸🇬 新加坡最佳低延迟">默认走 新加坡优选</option>
                    <option value="[动态·台区] 🇨🇳 台湾最佳低延迟">默认走 台湾优选</option>
                    <option value="[动态·韩区] 🇰🇷 韩国最佳低延迟">默认走 韩国优选</option>
                    <option value="[动态·英区] 🇬🇧 英国最佳低延迟">默认走 英国优选</option>
                    <option value="[动态·德区] 🇩🇪 德国最佳低延迟">默认走 德国优选</option>
                    <option value="[动态·全局] 🌐 日常全网优选">默认走 日常全网优选</option>
                    <option value="[手动] 专用节点">默认走 手动专用节点</option>
                    <option v-if="grp.default_target && !['premium','main','direct','[动态·日区] 🇯🇵 日本最佳低延迟','[动态·美区] 🇺🇸 美国最佳低延迟','[动态·港区] 🇭🇰 香港最佳低延迟','[动态·狮城] 🇸🇬 新加坡最佳低延迟','[动态·台区] 🇨🇳 台湾最佳低延迟','[动态·韩区] 🇰🇷 韩国最佳低延迟','[动态·英区] 🇬🇧 英国最佳低延迟','[动态·德区] 🇩🇪 德国最佳低延迟','[动态·全局] 🌐 日常全网优选','[手动] 专用节点'].includes(grp.default_target)" :value="grp.default_target">
                      默认走 {{ grp.default_target }}
                    </option>
                  </select>
                  <label class="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input type="checkbox" v-model="grp.enabled" class="rounded text-sky-600">
                    <span>启用</span>
                  </label>
                  <button type="button" @click="removeRouteGroup(idx)" class="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer" title="删除此卡片">
                    <i class="fa-solid fa-trash-can text-xs"></i>
                  </button>
                </div>
                <textarea v-model="grp.domainsText" rows="3" placeholder="每行或逗号填一个域名后缀，如: gemini.google.com"
                          class="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"></textarea>
              </div>
              <div class="flex justify-end">
                <button type="button" @click="saveRouteGroups" :disabled="savingGroups"
                        class="px-4 py-2 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-500 text-white transition cursor-pointer disabled:opacity-50">
                  {{ savingGroups ? '保存中...' : '保存策略组卡片' }}
                </button>
              </div>
            </div>
          </div>

          <!-- TAB 2: 当前分流清单速查与域名测试 -->
          <div v-else-if="activeTab === 'lookup'" class="space-y-4">
            <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <span class="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <i class="fa-solid fa-flask text-sky-500"></i>
                  <span>域名分流速测</span>
                </span>
                <span v-if="overview"
                      :class="overview.has_premium_nodes ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800' : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'"
                      class="px-2 py-0.5 text-[10px] font-medium rounded-full border">
                  {{ overview.has_premium_nodes ? '已接入精选高级节点' : '当前无精选高级节点（将自动回落主出站）' }}
                </span>
              </div>
              <div class="flex items-center gap-2">
                <input v-model="routeQuery" @keyup.enter="runRouteCheck" type="text"
                       placeholder="输入任意域名或网址，如 gemini.google.com / youtube.com"
                       class="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500">
                <button type="button" @click="runRouteCheck" :disabled="checkingRoute || !routeQuery.trim()"
                        class="px-3.5 py-2 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-500 text-white transition cursor-pointer disabled:opacity-50 shrink-0">
                  {{ checkingRoute ? '检测中...' : '测一下' }}
                </button>
              </div>
              <div v-if="routeCheckError" class="text-[11px] text-rose-600 dark:text-rose-400">{{ routeCheckError }}</div>
              <div v-if="routeResult" class="p-3 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <span class="font-mono text-slate-700 dark:text-slate-200 font-semibold">{{ routeResult.normalized }}</span>
                  <span :class="categoryBadgeClass(routeResult.category)" class="px-2 py-0.5 text-[11px] font-bold rounded-md border">
                    {{ routeResult.target_group }}
                  </span>
                </div>
                <div class="text-[11px] text-slate-500 dark:text-slate-400">
                  来源：<strong>{{ routeResult.source }}</strong> · 命中规则：<code class="font-mono text-slate-700 dark:text-slate-300">{{ routeResult.matched_rule }}</code>
                </div>
                <div v-if="routeResult.effective_note" class="text-[11px] text-amber-700 dark:text-amber-300">
                  {{ routeResult.effective_note }}
                </div>
              </div>
              <p class="text-[10px] text-slate-400">速查与测试基于已保存生效的配置；若刚修改了规则，请先点击下方「保存配置」。</p>
            </div>

            <div v-if="loadingOverview" class="p-6 text-center text-xs text-slate-400">
              <i class="fa-solid fa-circle-notch fa-spin mr-1"></i> 正在加载当前账号生效的分流清单...
            </div>
            <div v-else-if="overview" class="space-y-3 text-xs">
              <!-- 精选高级域名清单 -->
              <div class="p-3.5 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-800/50 space-y-2">
                <div class="flex items-center justify-between">
                  <span class="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <i class="fa-solid fa-star text-amber-500"></i>
                    <span>走「{{ overview.premium_group_name }}」的域名</span>
                  </span>
                  <span class="text-[10px] text-amber-700 dark:text-amber-400 font-mono">
                    我的 {{ overview.premium.user.length }} · 平台 {{ overview.premium.admin.length }} · 内置 {{ overview.premium.default.length }}
                  </span>
                </div>
                <div v-if="overview.premium.user.length" class="space-y-1">
                  <div class="text-[11px] font-semibold text-amber-800 dark:text-amber-300">我追加的：</div>
                  <div class="flex flex-wrap gap-1.5">
                    <span v-for="d in overview.premium.user" :key="'up-' + d" class="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 font-mono text-[11px]">{{ d }}</span>
                  </div>
                </div>
                <div v-if="overview.premium.admin.length" class="space-y-1">
                  <div class="text-[11px] font-semibold text-amber-800 dark:text-amber-300">平台全局追加：</div>
                  <div class="flex flex-wrap gap-1.5">
                    <span v-for="d in overview.premium.admin" :key="'ap-' + d" class="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-slate-700 dark:text-slate-300 font-mono text-[11px]">{{ d }}</span>
                  </div>
                </div>
                <div>
                  <button type="button" @click="showDefaultPremiumList = !showDefaultPremiumList" class="text-[11px] text-amber-700 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer">
                    <i class="fa-solid text-[10px]" :class="showDefaultPremiumList ? 'fa-chevron-down' : 'fa-chevron-right'"></i>
                    <span>系统内置 AI / 高风控域名（{{ overview.premium.default.length }} 个后缀）</span>
                  </button>
                  <div v-if="showDefaultPremiumList" class="mt-1.5 p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-amber-200/60 dark:border-amber-800/40 font-mono text-[10px] text-slate-600 dark:text-slate-300 leading-relaxed max-h-32 overflow-y-auto space-y-1">
                    <div>{{ overview.premium.default.join(', ') }}</div>
                    <div class="text-slate-400">精确/关键词/IP：{{ [...overview.premium.default_exact, ...overview.premium.default_keywords, ...overview.premium.default_ip_cidrs].join(', ') }}</div>
                  </div>
                </div>
              </div>

              <!-- 直连与主出站覆盖 -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div class="p-3 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-800/50 space-y-1.5">
                  <div class="font-bold text-emerald-900 dark:text-emerald-200">强制直连 (DIRECT)</div>
                  <div class="flex flex-wrap gap-1">
                    <span v-for="d in [...overview.direct.admin, ...overview.direct.user]" :key="'dir-' + d" class="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 font-mono text-[10px] text-emerald-800 dark:text-emerald-300">{{ d }}</span>
                    <span v-if="!overview.direct.admin.length && !overview.direct.user.length" class="text-[11px] text-slate-400">无额外域名（仅局域网与 CN 直连）</span>
                  </div>
                </div>
                <div class="p-3 rounded-xl bg-sky-50/50 dark:bg-sky-950/20 border border-sky-200/70 dark:border-sky-800/50 space-y-1.5">
                  <div class="font-bold text-sky-900 dark:text-sky-200">强制走 {{ overview.main_group_name }}</div>
                  <div class="flex flex-wrap gap-1">
                    <span v-for="d in [...overview.proxy.admin, ...overview.proxy.user]" :key="'prx-' + d" class="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 font-mono text-[10px] text-sky-800 dark:text-sky-300">{{ d }}</span>
                    <span v-if="!overview.proxy.admin.length && !overview.proxy.user.length" class="text-[11px] text-slate-400">未配置额外覆盖（其余海外流量默认走主出站）</span>
                  </div>
                </div>
              </div>

              <div v-if="overview.custom_rules.admin.length || overview.custom_rules.user.length" class="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-500 dark:text-slate-400">
                已注入自定义原生规则：我的 {{ overview.custom_rules.user.length }} 条 · 平台 {{ overview.custom_rules.admin.length }} 条（可在上方「域名分流速测」中直接验证命中）。
              </div>
            </div>
          </div>

          <!-- TAB 2: 双端口与订阅参数 -->
          <div v-else-if="activeTab === 'ports'" class="space-y-4">
            <!-- 订阅卡片展示名称 (Profile Title) -->
            <div>
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">客户端卡片订阅名称 (Profile Title)</label>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 mb-2">导入到 Clash Verge、Mihomo、Sing-box 客户端卡片顶部呈现的精致名称。</p>
              <input v-model="editSettings.subscription_title" type="text" placeholder="例如: sub-egress 出站聚合中枢"
                     class="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500">
            </div>

            <!-- Clash 原生双端口监听机制 (Dual-Port Listeners) -->
            <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-3">
              <div class="flex items-center justify-between">
                <div>
                  <span class="text-xs font-bold text-slate-800 dark:text-slate-200 block">Clash 双端口机制 (Dual-Port Listeners)</span>
                  <span class="text-[11px] text-slate-500 dark:text-slate-400 block">原生下发双端口，主端口走 PROXY，副端口绑定『终端-日本』供命令行高速直连。</span>
                </div>
                <span class="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 font-semibold">原生直下</span>
              </div>
              <div class="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label class="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">主混合端口 (Mixed Port)</label>
                  <input v-model="editSettings.clash_mixed_port" type="number" placeholder="7897"
                         class="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500">
                  <span class="text-[10px] text-slate-400 dark:text-slate-500">主流量/TUN (px-home 默认 7897)</span>
                </div>
                <div>
                  <label class="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">终端副端口 (Terminal Port)</label>
                  <input v-model="editSettings.clash_terminal_port" type="number" placeholder="7898"
                         class="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500">
                  <span class="text-[10px] text-slate-400 dark:text-slate-500">终端高速走日本 (px-7898 默认 7898)</span>
                </div>
              </div>
            </div>

            <!-- 默认导出内核 -->
          <div v-if="false">
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">默认订阅内核类型 (Default Target)</label>
              <select v-model="editSettings.default_target" class="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200">
                <option value="clash">Clash / Mihomo (YAML)</option>
                <option value="sing-box">Sing-box (JSON)</option>
                <option value="base64">Base64 / 通用 URI 列表</option>
              </select>
            </div>

            <!-- 客户端更新周期 -->
          <div v-if="false">
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">客户端更新间隔提示 (小时)</label>
              <input v-model="editSettings.update_interval" type="number" min="1" max="72"
                     class="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200">
            </div>
          </div>

          <!-- TAB 3: 安全令牌与权限 -->
          <div v-else-if="activeTab === 'security'" class="space-y-4" v-if="false">
            <!-- 订阅哈希安全令牌 -->
            <div>
              <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                订阅专属安全 Hash 令牌 (Subscription Token)
              </label>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 mb-2">保护下游订阅免遭公网探测，混淆在 URL 路径中。</p>
              <div class="flex items-center gap-2">
                <input v-model="editSettings.sub_hash_token" type="text" readonly
                       class="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500">
                <button @click="handleGenerate" title="随机生成新令牌" 
                        class="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition font-medium">
                  <i class="fa-solid fa-shuffle mr-1"></i> 随机
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- 底部操作按钮 -->
        <div class="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 shrink-0">
          <button @click="$emit('close')" class="px-4 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 transition">
            取消
          </button>
          <button @click="handleSave" :disabled="saving" class="px-4 py-2 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-500 text-white shadow-xs transition flex items-center gap-1.5 disabled:opacity-50">
            <i class="fa-solid fa-check" :class="{'fa-spin': saving}"></i>
            <span>{{ saving ? '保存中...' : '保存配置' }}</span>
          </button>
        </div>
      </div>
    </div>
  
</template>

<script>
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
</script>
