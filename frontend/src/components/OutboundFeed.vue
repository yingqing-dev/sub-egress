<template>
    <div class="space-y-4">
      <div class="flex items-center justify-between">
        <h2 class="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
          下游分发中心 (Outbound Feeds)
        </h2>
        <span class="px-2.5 py-1 text-xs rounded-full font-mono font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
          全量合流 · 二元选择
        </span>
      </div>

      <div class="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/80 shadow-xs space-y-5">
        
        <!-- 目标客户端选择标签页 -->
        <div>
          <label class="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
            目标客户端
          </label>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 bg-slate-100 dark:bg-slate-900/80 rounded-xl border border-slate-200 dark:border-slate-700/70">
            <button @click="setTarget('clash')"
                    :class="selectedTarget === 'clash' ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs font-bold' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white font-medium'"
                    class="py-2 px-2 text-xs rounded-lg transition-all flex items-center justify-center gap-1.5 whitespace-nowrap">
              <i class="fa-solid fa-bolt"></i> 通用 Clash
            </button>
            <button @click="setTarget('flclash')"
                    :class="selectedTarget === 'flclash' ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs font-bold' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white font-medium'"
                    class="py-2 px-2 text-xs rounded-lg transition-all flex items-center justify-center gap-1.5 whitespace-nowrap">
              <i class="fa-solid fa-paper-plane"></i> FlClash
            </button>
            <button @click="setTarget('stash')"
                    :class="selectedTarget === 'stash' ? 'bg-white dark:bg-slate-800 text-cyan-600 dark:text-cyan-400 shadow-xs font-bold' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white font-medium'"
                    class="py-2 px-2 text-xs rounded-lg transition-all flex items-center justify-center gap-1.5 whitespace-nowrap">
              <i class="fa-solid fa-mobile-screen-button"></i> Stash
            </button>
            <button @click="setTarget('sing-box')"
                    :class="selectedTarget === 'sing-box' ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-xs font-bold' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white font-medium'"
                    class="py-2 px-2 text-xs rounded-lg transition-all flex items-center justify-center gap-1.5 whitespace-nowrap">
              <i class="fa-solid fa-cube"></i> Sing-box
            </button>
          </div>
          <div class="flex items-center justify-between gap-2 flex-wrap mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">
            <span>通用 Clash（OpenClash / ClashBox / Clash Verge）· FlClash（Mac / Win / Linux / Android）· Stash（iOS）</span>
            <button type="button"
                    @click="setTarget(selectedTarget === 'base64' ? 'clash' : 'base64')"
                    :class="selectedTarget === 'base64' ? 'text-purple-600 dark:text-purple-400 font-semibold underline' : 'text-slate-400 hover:text-purple-500 dark:hover:text-purple-400'"
                    class="transition cursor-pointer whitespace-nowrap">
              {{ selectedTarget === 'base64' ? '已选 Base64 / URI（返回）' : 'Base64 / URI' }}
            </button>
          </div>
        </div>

        <!-- 自定义订阅卡片名称 (Profile Name) -->
        <div>
          <div class="flex items-center justify-between mb-1.5">
            <label class="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              客户端卡片名称 (Profile Name · 动态调节)
            </label>
            <span v-if="customName" @click="customName = ''; onNameChange()" class="cursor-pointer text-[11px] text-slate-400 hover:text-sky-500 flex items-center gap-1">
              <i class="fa-solid fa-arrow-rotate-left"></i> 恢复默认
            </span>
          </div>
          <div class="relative">
            <i class="fa-solid fa-tag absolute left-3 top-2.5 text-xs text-slate-400"></i>
            <input v-model="customName" @input="onNameChange" type="text" 
                   :placeholder="defaultPlaceholder"
                   class="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500 font-medium">
          </div>
          <p class="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
            导入 Clash Verge / Mihomo 时将直接以此纯文本命名卡片（无任何 .yaml 文件后缀）。
          </p>
        </div>

        <!-- 可选：内嵌 Tailscale 节点（默认关闭，显式 Opt-in） -->
        <div v-if="qrPayload.meta.supportsTailscale" class="p-3 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 space-y-2.5">
          <label class="flex items-center justify-between gap-3 cursor-pointer select-none">
            <span class="text-xs font-semibold text-slate-700 dark:text-slate-300">包含内嵌 Tailscale 节点</span>
            <input v-model="includeTailscale" type="checkbox"
                   class="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-sky-600 focus:ring-sky-500 cursor-pointer">
          </label>
          <p class="text-[11px] text-slate-400 dark:text-slate-500">
            默认关闭，仅无内置 Tailscale 的移动端（如 iOS Stash、鸿蒙 ClashBox）按需开启。
          </p>
          <div v-if="includeTailscale" class="space-y-1 pt-0.5">
            <label class="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Tailscale 设备名 (<code class="font-mono">ts_hostname</code>，可选)
            </label>
            <input v-model="tsHostname" type="text" placeholder="iphone-12-mini"
                   :class="tsHostnameValid ? 'border-slate-200 dark:border-slate-700 focus:ring-sky-500' : 'border-rose-400 dark:border-rose-500 focus:ring-rose-500'"
                   class="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1">
            <p v-if="tsHostnameError" class="text-[11px] text-rose-600 dark:text-rose-400">{{ tsHostnameError }}</p>
          </div>
        </div>

        <!-- 订阅链接展示区 -->
        <div class="space-y-2">
          <div class="flex items-center justify-between text-xs">
            <span class="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <i class="fa-solid fa-link text-sky-500"></i> 生成的专属订阅端点
            </span>
            <span class="font-mono text-slate-500 dark:text-slate-400">
              格式: <span class="font-bold uppercase text-sky-600 dark:text-sky-400">{{ formatExt }}</span>
            </span>
          </div>

          <!-- 完整的哈希订阅 URL 容器（默认脱敏隐藏令牌，可点击显示） -->
          <div class="p-3 bg-slate-50 dark:bg-slate-900/90 rounded-lg border border-slate-200 dark:border-slate-700/80 font-mono text-xs text-slate-800 dark:text-slate-200 break-all flex items-center justify-between gap-2 shadow-inner">
            <span class="overflow-x-auto py-1" :class="showSubscriptionUrl ? 'select-all' : 'select-none text-slate-500 dark:text-slate-400'">
              {{ showSubscriptionUrl ? activeSubscriptionUrl : maskedSubscriptionUrl }}
            </span>
            <button type="button"
                    @click="showSubscriptionUrl = !showSubscriptionUrl"
                    :title="showSubscriptionUrl ? '隐藏完整订阅链接' : '显示完整订阅链接'"
                    class="px-2 py-1 text-[11px] font-sans font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition shrink-0 inline-flex items-center gap-1 cursor-pointer">
              <i class="fa-solid" :class="showSubscriptionUrl ? 'fa-eye-slash' : 'fa-eye'"></i>
              <span>{{ showSubscriptionUrl ? '隐藏' : '显示' }}</span>
            </button>
          </div>

          <!-- 操作按钮组 (复制链接 / 悬浮扫码二维码 / 新标签页预览) -->
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 relative">
            <!-- 1. 复制链接 -->
            <button @click="copySubscriptionUrl" :disabled="!tsHostnameValid"
                    class="px-3 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white transition flex items-center justify-center gap-1.5 shadow-xs shadow-sky-600/20 disabled:opacity-50 disabled:cursor-not-allowed">
              <i class="fa-solid" :class="copied ? 'fa-check text-emerald-300' : 'fa-copy'"></i>
              <span>{{ copied ? '已成功复制!' : '复制订阅链接' }}</span>
            </button>

            <!-- 2. 二维码扫码 (点击切换，按当前格式动态生成) -->
            <div ref="qrWrapperRef" class="relative">
              <button type="button"
                      @click.stop="toggleQr"
                      :disabled="!tsHostnameValid"
                      :aria-expanded="showQr"
                      :class="showQr ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-400 text-sky-600 dark:text-sky-300' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'"
                      class="w-full px-3 py-2 text-xs font-semibold rounded-lg border transition flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-50 disabled:cursor-not-allowed">
                <i class="fa-solid fa-qrcode text-sky-500 text-sm"></i>
                <span>二维码扫码</span>
              </button>

              <!-- 二维码浮层卡片 -->
              <div v-show="showQr"
                   @click.stop
                   class="absolute top-full mt-2 left-1/2 -translate-x-1/2 w-76 p-4 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 z-30 transition-all">
                <div class="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-slate-100 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200">
                  <span class="flex items-center gap-1.5">
                    <i class="fa-solid fa-mobile-screen text-sky-500"></i>
                    扫码导入
                  </span>
                  <div class="flex items-center gap-1.5">
                    <span :class="qrPayload.meta.badgeClass"
                          class="px-2 py-0.5 text-[10px] font-semibold rounded-full border">
                      {{ qrPayload.meta.label }}
                    </span>
                    <button type="button" @click.stop="showQr = false" class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5">
                      <i class="fa-solid fa-xmark"></i>
                    </button>
                  </div>
                </div>

                <!-- 二维码内容模式切换（Clash / Sing-box 支持订阅链接与一键导入码） -->
                <div v-if="qrPayload.meta.supportsScheme"
                     class="grid grid-cols-2 gap-1 p-1 mb-3 bg-slate-100 dark:bg-slate-900/80 rounded-lg border border-slate-200 dark:border-slate-700/70">
                  <button type="button"
                          @click="setQrMode('url')"
                          :class="qrPayload.mode === 'url' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-semibold' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'"
                          class="py-1 text-[11px] rounded-md transition">
                    订阅链接
                  </button>
                  <button type="button"
                          @click="setQrMode('scheme')"
                          :class="qrPayload.mode === 'scheme' ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs font-semibold' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'"
                          class="py-1 text-[11px] rounded-md transition">
                    一键导入码
                  </button>
                </div>

                <!-- 二维码容器 (白色衬底保证高对比度扫码) -->
                <div class="p-3 bg-white rounded-xl border border-slate-200 shadow-inner flex items-center justify-center mx-auto w-[204px] h-[204px]">
                  <div ref="qrContainerRef" class="flex items-center justify-center"></div>
                </div>

                <div class="mt-3 text-center space-y-1.5">
                  <div class="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                    {{ qrPayload.meta.formatLabel }} · {{ qrPayload.payloadLabel }}
                  </div>
                  <p class="text-[11px] text-slate-500 dark:text-slate-400">
                    {{ qrPayload.hint }}
                  </p>
                  <div v-if="qrPayload.schemeUrl" class="pt-1 flex items-center justify-center">
                    <a :href="qrPayload.schemeUrl"
                       :class="qrPayload.meta.importButtonClass"
                       class="px-3 py-1 text-[11px] font-semibold rounded-md border transition">
                      {{ qrPayload.meta.importLabel }}
                    </a>
                  </div>
                </div>
              </div>
            </div>

            <!-- 3. 新标签页打开 -->
            <a :href="activeSubscriptionUrl" target="_blank" class="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition flex items-center justify-center gap-1.5 shadow-xs">
              <i class="fa-solid fa-arrow-up-right-from-square"></i>
              <span>新标签页预览</span>
            </a>
          </div>
        </div>

        <!-- 状态提示 -->
        <div class="p-3 rounded-lg bg-sky-50/70 dark:bg-sky-950/40 border border-sky-100 dark:border-sky-900/60 text-xs text-sky-900 dark:text-sky-300 flex items-center justify-between">
          <div class="flex items-center gap-2">
            <i class="fa-solid fa-shield-halved text-sky-600 dark:text-sky-400"></i>
            <span>安全令牌: <span class="font-mono font-bold">{{ settings.sub_hash_token ? settings.sub_hash_token.substring(0, 8) + '...' : '未启用' }}</span></span>
          </div>
          <div class="flex items-center gap-3">
            <button type="button" @click="resetSubscriptionToken" :disabled="resettingToken" class="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline disabled:opacity-50">
              {{ resettingToken ? '重置中…' : '重置订阅链接' }}
            </button>
            <button @click="$emit('openSettings')" class="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline">
              设置分流规则 →
            </button>
          </div>
        </div>
        <p v-if="tokenResetMessage" role="status" class="text-xs" :class="tokenResetError ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'">{{ tokenResetMessage }}</p>

        <!-- 域名分流速测 -->
        <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <i class="fa-solid fa-magnifying-glass-location text-sky-500"></i>
              <span>域名分流速测</span>
            </span>
            <button type="button" @click="$emit('openLookup')" class="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer">
              查看完整分流清单 →
            </button>
          </div>
          <div class="flex items-center gap-2">
            <input v-model="routeQuery" @keyup.enter="checkRoute" type="text"
                   placeholder="输入域名或网址测试去向，如 gemini.google.com / youtube.com"
                   class="flex-1 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500">
            <button type="button" @click="checkRoute" :disabled="checkingRoute || !routeQuery.trim()"
                    class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 text-white transition cursor-pointer disabled:opacity-50 shrink-0">
              {{ checkingRoute ? '检测中...' : '测一下' }}
            </button>
          </div>
          <div v-if="routeCheckError" class="text-[11px] text-rose-600 dark:text-rose-400">{{ routeCheckError }}</div>
          <div v-if="routeResult" class="p-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] space-y-1">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="font-mono font-semibold text-slate-700 dark:text-slate-200">{{ routeResult.normalized }}</span>
              <span :class="routeBadgeClass(routeResult.category)" class="px-2 py-0.5 rounded font-bold border">
                {{ routeResult.target_group }}
              </span>
            </div>
            <div class="text-slate-500 dark:text-slate-400">
              {{ routeResult.source }} · <code class="font-mono text-slate-700 dark:text-slate-300">{{ routeResult.matched_rule }}</code>
            </div>
            <div v-if="routeResult.effective_note" class="text-amber-700 dark:text-amber-300">
              {{ routeResult.effective_note }}
            </div>
          </div>
        </div>

        <!-- 规范说明 -->
        <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-2">
          <div class="font-bold text-slate-900 dark:text-slate-200 flex items-center gap-1.5">
            <i class="fa-solid fa-circle-check text-emerald-500"></i> 极简二元制单一节点选择原则：
          </div>
          <ul class="space-y-1.5 pl-4 list-disc text-slate-500 dark:text-slate-400">
            <li><strong class="text-slate-700 dark:text-slate-300">多组精准分流</strong>：主门 [7897] 主出站（日常外网默认便宜节点）、精选高级（AI/风控规则直达网页标记高级源）、副门 [7898] 副出站（终端纯普通单一出口），GLOBAL 默认锁定主出站防误烧。</li>
            <li><strong class="text-slate-700 dark:text-slate-300">供应商专区</strong>：按供应商前缀聚合专区，普通日常与精选高级彻底隔离。</li>
            <li><strong class="text-slate-700 dark:text-slate-300">地区智能组</strong>：港区、日区、台区、狮城等同国同区自动测速优选，绝不跨区乱跳。</li>
            <li><strong class="text-slate-700 dark:text-slate-300">物理节点池</strong>：精简命名，单机直点，由客户端自由固定指定。</li>
          </ul>
        </div>
      </div>
    </div>
  
</template>

<script>
import component from './outboundFeed.logic.js';
export default component;
</script>
