<template>
  <nav class="top-nav">
    <div class="nav-left" :class="{ 'is-mac': reserveTrafficLightInset }">
      <div class="nav-left-actions">
        <!-- 移动端：历史会话是覆盖式抽屉，入口用汉堡菜单（ChatGPT / Claude 同款位置）。
             桌面端仍保留原来的左右面板切换按钮。 -->
        <button
          v-if="mobile && isTaskWorkspaceRoute"
          type="button"
          class="theme-toggle mobile-history-toggle"
          :class="{ active: drawerOpen }"
          :aria-label="drawerOpen ? '关闭历史会话' : '打开历史会话'"
          :title="drawerOpen ? '关闭历史会话' : '打开历史会话'"
          :aria-expanded="drawerOpen"
          @click="toggleLeft"
        >
          <svg v-if="!drawerOpen" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="17" x2="20" y2="17" />
          </svg>
          <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
          </svg>
        </button>
        <el-tooltip content="我的工作区" :show-after="100" placement="bottom" :disabled="isMobileDevice()">
          <div class="theme-toggle" role="button" aria-label="我的工作区" @click="openMyWorkspaces">
            <el-icon :size="16"><FolderOpened /></el-icon>
          </div>
        </el-tooltip>
        <button
          v-if="isSettingsRoute || route.name === 'ExecutionRecords'"
          type="button"
          class="nav-back-btn"
          aria-label="返回工作台"
          @click="goBackFromSettings"
        >
          <el-icon :size="14"><ArrowLeft /></el-icon>
          <span>返回工作台</span>
        </button>
        <el-tooltip v-if="!isSettingsRoute && !mobile" content="左侧面板" :show-after="100" placement="bottom" :disabled="isMobileDevice()">
          <div class="theme-toggle" role="button" aria-label="左侧面板" @click="toggleLeft">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="3" x2="9" y2="21" />
            </svg>
          </div>
        </el-tooltip>
      </div>
    </div>
    <!--
      中间区：浏览器访问时给「下载客户端」入口，靠右贴住右侧图标组。
      清单读不到（没有该平台的安装包 / 404 / 超时）时整个按钮不渲染，
      不给用户一个下不了的链接；Electron 客户端与移动端也不渲染。
    -->
    <div v-if="clientDownload" class="nav-center">
      <el-dropdown
        v-if="clientDownload.options.length > 1"
        trigger="click"
        placement="bottom-end"
        popper-class="client-download-popper"
        @command="openClientDownload"
      >
        <div class="client-download-btn" role="button" aria-label="下载客户端">
          <el-icon :size="14"><Download /></el-icon>
          <span>下载客户端</span>
          <svg
            class="client-download-caret"
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </div>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item
              v-for="option in clientDownload.options"
              :key="option.key"
              :command="option.url"
            >
              <span>{{ option.label }}</span>
              <span v-if="option.key === clientDownload.preferred" class="client-download-hint">推荐</span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <div
        v-else
        class="client-download-btn"
        role="button"
        :aria-label="`下载客户端（${clientDownload.options[0].label}）`"
        @click="openClientDownload(clientDownload.options[0].url)"
      >
        <el-icon :size="14"><Download /></el-icon>
        <span>下载客户端</span>
      </div>
    </div>
    <div class="nav-right">
      <el-tooltip v-if="!isSettingsRoute" content="右侧面板" :show-after="100" placement="bottom" :disabled="isMobileDevice()">
        <div class="theme-toggle" role="button" aria-label="右侧面板" @click="toggleRight">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="15" y1="3" x2="15" y2="21" />
          </svg>
        </div>
      </el-tooltip>
      <CommandPalette ref="commandPaletteRef" :host="commandHost" />
      <SessionSearchPopover ref="searchPopoverRef" />
      <UsageBell />
      <el-tooltip v-if="authStore.user" content="执行记录" :show-after="100" placement="bottom" :disabled="isMobileDevice()">
        <button type="button" class="theme-toggle records-toggle" aria-label="执行记录"
          :class="{ active: route.name === 'ExecutionRecords' }" @click="router.push('/execution-records')">
          <el-icon :size="16"><Clock /></el-icon>
        </button>
      </el-tooltip>
      <el-tooltip v-if="!isSettingsRoute" content="我的指令" :show-after="100" placement="bottom" :disabled="isMobileDevice()">
        <div
          class="theme-toggle commands-toggle"
          role="button"
          aria-label="我的指令"
          :class="{ active: commandsDrawerVisible }"
          @click="commandsDrawerVisible = true"
        >
          <el-icon :size="16"><Reading /></el-icon>
        </div>
      </el-tooltip>
      <el-tooltip :content="terminalAvailability.tooltip" :show-after="100" placement="bottom" :disabled="isMobileDevice()">
        <div
          class="theme-toggle terminal-toggle"
          role="button"
          :aria-label="terminalAvailability.tooltip"
          :class="{ active: terminalOpen, disabled: !terminalAvailability.enabled }"
          @click="toggleTerminal"
        >
          <!--
            终端图形是横向矩形，原为 18×14，在 24 格 viewBox 里比同排方形图标矮一截，
            图形本身放大到 20×17 补上高度差。盒子保持与邻居一致的 16px ——
            17px 会让墨迹涨到 15.2×13.1，明显大于同排图标。
          -->
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="2" y="3.5" width="20" height="17" rx="2" /><polyline points="6.5 12 9 9.8 6.5 7.6" /><line x1="11.5" y1="13.2" x2="16" y2="13.2" />
          </svg>
        </div>
      </el-tooltip>
      <el-tooltip :content="updateTooltip" :show-after="100" placement="bottom" :disabled="isMobileDevice()">
        <div
          class="theme-toggle refresh-btn"
          role="button"
          :aria-label="updateTooltip"
          :class="{ 'has-update': showUpdateIndicator }"
          @click="handleUpdateClick"
        >
          <el-icon :size="16"><Refresh /></el-icon>
          <span v-if="showUpdateIndicator" class="update-dot" />
        </div>
      </el-tooltip>
      <template v-if="authStore.user">
        <el-tooltip v-if="!isSettingsRoute" content="设置" :show-after="100" placement="bottom" :disabled="isMobileDevice()">
          <div
            class="theme-toggle settings-toggle"
            role="button"
            aria-label="设置"
            @click="router.push('/settings/profile')"
          >
            <el-icon :size="16"><Setting /></el-icon>
          </div>
        </el-tooltip>
        <el-tooltip :content="themeTooltip" :show-after="100" placement="bottom" :disabled="isMobileDevice()">
          <div
            class="theme-toggle theme-mode-toggle"
            role="button"
            :aria-label="themeTooltip"
            @click="toggleTheme"
          >
            <el-icon :size="16">
              <Sunrise v-if="theme === 'auto'" />
              <Moon v-else-if="theme === 'light'" />
              <Sunny v-else />
            </el-icon>
          </div>
        </el-tooltip>
        <el-dropdown @command="handleCommand" trigger="click">
          <div class="nav-user" role="button" aria-label="用户菜单">
            <el-avatar :size="24" :src="userAvatarUrl">
              <el-icon v-if="!userAvatarUrl"><User /></el-icon>
            </el-avatar>
          </div>
          <template #dropdown>
            <el-dropdown-menu class="nav-dropdown">
              <el-dropdown-item command="commands">
                <el-icon><Reading /></el-icon>
                我的指令
              </el-dropdown-item>
              <el-dropdown-item command="inbox">
                <el-icon><ChatLineSquare /></el-icon>
                站内收件箱
              </el-dropdown-item>
              <el-dropdown-item command="settings">
                <el-icon><Setting /></el-icon>
                设置
              </el-dropdown-item>
              <el-dropdown-item command="profile">
                <el-icon><User /></el-icon>
                个人信息
              </el-dropdown-item>
              <el-dropdown-item command="logout">
                <el-icon><SwitchButton /></el-icon>
                退出登录
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </template>
    </div>
    <CommandManagerDrawer v-model="commandsDrawerVisible" />
    <InboxDrawer v-model="inboxDrawerVisible" />
    <ShortcutHelpDialog ref="shortcutHelpRef" />
  </nav>
</template><script setup lang="ts">
import { ArrowLeft, ChatLineSquare, Clock, Download, FolderOpened, Moon, Reading, Refresh, Setting, Sunrise, Sunny, SwitchButton, User } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../../stores/auth'
import { useSessionStore } from '../../stores/session'
import { useTerminal } from '../../composables/useTerminal'
import { usePanelLayout, isMobileDevice } from '../../composables/usePanelLayout'
import { useVersionCheck } from '../../composables/useVersionCheck'
import { readScreenFillingWindow, reserveMacTrafficLightInset as shouldReserveMacTrafficLightInset } from '../../utils/macTrafficLightInset'
import { clientKind, isElectronClient } from '../../utils/platform'
import { resolveAvatarUrl } from '../../utils/avatar'
import { loadClientDownload, type ClientDownloadInfo } from '../../utils/client-download'
import { goBackToWorkbench } from '../../utils/workbench-nav'
import { useTheme } from '../../utils/theme'
import { openWorkspaceOverviewTabFor, useCenterTabs } from '../../composables/useCenterTabs'
import SessionSearchPopover from '../search/SessionSearchPopover.vue'
import UsageBell from '../usage/UsageBell.vue'
import CommandManagerDrawer from '../command/CommandManagerDrawer.vue'
import InboxDrawer from '../inbox/InboxDrawer.vue'
import CommandPalette from '../palette/CommandPalette.vue'
import ShortcutHelpDialog from '../palette/ShortcutHelpDialog.vue'
import type { CommandHostActions } from '../../composables/useCommandRegistry'

// macOS Electron 窗口态（hiddenInset）红绿灯盖住内容区左上角，需要预留；
// Web 浏览器或全屏态左上角无红绿灯，按钮贴左（与非 macOS / 移动端一致）。
// 原生全屏不走 Fullscreen API，用内容区是否铺满整屏判断。
const isMacPlatform = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '')
const isElectron = isElectronClient()
const screenFilling = ref(readScreenFillingWindow())
const reserveTrafficLightInset = computed(() =>
  shouldReserveMacTrafficLightInset(isMacPlatform, screenFilling.value, isElectron)
)

function syncScreenFilling() {
  screenFilling.value = readScreenFillingWindow()
}

const searchPopoverRef = ref()
const commandPaletteRef = ref()
const shortcutHelpRef = ref()
const commandsDrawerVisible = ref(false)
const inboxDrawerVisible = ref(false)

/** 命令面板宿主动作：面板负责展示与过滤，TopNav 复用既有入口函数、中心 Tab 与事件通道。 */
const commandHost: CommandHostActions = {
  openSearch: () => searchPopoverRef.value?.toggle(),
  toggleTerminal,
  canUseTerminal: () => terminalAvailability.value.enabled,
  toggleLeft: () => toggleLeft(),
  toggleRight: () => toggleRight(),
  openInbox: () => {
    inboxDrawerVisible.value = true
  },
  openCommands: () => {
    commandsDrawerVisible.value = true
  },
  logout: () => {
    void handleCommand('logout')
  },
  openShortcutHelp: () => shortcutHelpRef.value?.open(),
  openWorkspaceFiles: () => paletteCenterTabs.openFileManagerTab(),
  openRunTrace: () => paletteCenterTabs.openTraceTab(),
  openUsage: () => {
    window.dispatchEvent(new CustomEvent('open_usage_drawer'))
  }
}

const sessionStore = useSessionStore()
const authStore = useAuthStore()
/** 相对 /uploads/ 路径按 API 服务解析（与后台、工作区头像同口径） */
const userAvatarUrl = computed(() => resolveAvatarUrl(authStore.user?.avatarUrl))
const { theme, toggleTheme } = useTheme()
const themeTooltip = computed(() => {
  if (theme.value === 'auto') return '跟随系统（点击切换浅色）'
  if (theme.value === 'light') return '浅色（点击切换深色）'
  return '深色（点击跟随系统）'
})
// useCenterTabs 内部会注册 watch，必须放在 setup 顶层创建并随 TopNav 生命周期存活。
const paletteCenterTabs = useCenterTabs(computed(() => sessionStore.activeSessionId))
const { isOpen: terminalOpen, togglePanel } = useTerminal()
const { toggleLeft, toggleRight, leftCollapsed } = usePanelLayout()

const mobile = ref(isMobileDevice())
const drawerOpen = computed(() => mobile.value && !leftCollapsed.value)

function syncMobileViewport() {
  mobile.value = isMobileDevice()
}

/** 终端按钮可用性矩阵：CLOUD 走云端终端（需 terminal:use），LOCAL 仅 Electron 可用。 */
const terminalAvailability = computed<{ enabled: boolean; tooltip: string }>(() => {
  const session = sessionStore.activeSession
  if (!session) return { enabled: false, tooltip: '请先打开一个任务' }
  if (session.executionMode === 'CLOUD') {
    if (!authStore.hasPermission('terminal:use')) return { enabled: false, tooltip: '没有终端使用权限' }
    if (!session.workspace) return { enabled: false, tooltip: '任务工作区不可用' }
    return { enabled: true, tooltip: '终端 (Ctrl+`)' }
  }
  // LOCAL：Web 与安卓 Capacitor 都没有 electronAPI，无法开本机终端
  if (!isElectronClient()) return { enabled: false, tooltip: '本地任务的终端仅在桌面客户端可用' }
  return { enabled: true, tooltip: '终端 (Ctrl+`)' }
})

function toggleTerminal() {
  if (!terminalAvailability.value.enabled) return
  const session = sessionStore.activeSession
  let cwd: string | undefined
  if (session?.executionMode === 'LOCAL' && session.workspace) {
    cwd = session.workspace
  }
  togglePanel(cwd)
}

const router = useRouter()
const route = useRoute()
const {
  hasUpdate,
  appUpdateStatus,
  appUpdateAvailable,
  appUpdateDownloaded,
  appUpdateVersion,
  appUpdateProgress,
  appUpdateError,
  reloadApp,
  startPolling,
  stopPolling,
  startAppUpdater,
  stopAppUpdater,
  checkAppUpdate,
  installAppUpdate,
  isAndroidForcedUpdate,
  isAndroidCapacitor
} = useVersionCheck()

const isSettingsRoute = computed(() => route.path.startsWith('/settings'))
/** 浏览器访问时的客户端下载入口；null = 不渲染按钮。 */
const clientDownload = ref<ClientDownloadInfo | null>(null)

function openClientDownload(url: string) {
  window.open(url, '_blank', 'noopener')
}

const isTaskWorkspaceRoute = computed(() => route.name === 'Home' || route.name === 'Task')
const showUpdateIndicator = computed(() => hasUpdate.value || appUpdateAvailable.value)
const updateTooltip = computed(() => {
  if (appUpdateDownloaded.value) {
    return appUpdateVersion.value ? `客户端 ${appUpdateVersion.value} 已下载，点击安装` : '客户端更新已下载，点击安装'
  }
  if (appUpdateStatus.value === 'downloading') {
    const percent = appUpdateProgress.value == null ? '' : ` ${Math.round(appUpdateProgress.value)}%`
    return `正在下载客户端更新${percent}`
  }
  if (appUpdateStatus.value === 'available') {
    return appUpdateVersion.value ? `发现客户端 ${appUpdateVersion.value}，正在下载` : '发现客户端更新，正在下载'
  }
  if (hasUpdate.value) return '发现页面新版本，点击刷新'
  if (appUpdateStatus.value === 'checking') return '正在检查客户端更新'
  if (appUpdateStatus.value === 'error') return appUpdateError.value || '检查客户端更新失败'
  return '刷新页面'
})

function goBackFromSettings() {
  const active = sessionStore.activeSession
  goBackToWorkbench(router, active?.id ?? sessionStore.sessions[0]?.id)
}

function openMyWorkspaces() {
  const onWorkbench = route.name === 'Home' || route.name === 'Task'
  if (onWorkbench) {
    openWorkspaceOverviewTabFor()
    return
  }
  const sessionId = sessionStore.activeSession?.id ?? sessionStore.sessions[0]?.id
  openWorkspaceOverviewTabFor(sessionId ? String(sessionId) : undefined)
  goBackToWorkbench(router, sessionId)
}

onMounted(() => {
  startPolling()
  startAppUpdater()
  if (clientKind() === 'browser') {
    void loadClientDownload().then((info) => {
      clientDownload.value = info
    })
  }
  document.addEventListener('keydown', handleSearchShortcut)
  syncScreenFilling()
  window.addEventListener('resize', syncScreenFilling)
  window.addEventListener('resize', syncMobileViewport, { passive: true })
})

onUnmounted(() => {
  stopPolling()
  stopAppUpdater()
  document.removeEventListener('keydown', handleSearchShortcut)
  window.removeEventListener('resize', syncScreenFilling)
  window.removeEventListener('resize', syncMobileViewport)
})

/** Ctrl/Cmd+K：搜索浮窗；Ctrl/Cmd+`：终端；Ctrl/Cmd+Shift+P：命令面板；`?`：快捷键速查表（常驻注册）。 */
function handleSearchShortcut(e: KeyboardEvent) {
  if (e.repeat) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    searchPopoverRef.value?.toggle()
  }
  if ((e.ctrlKey || e.metaKey) && e.key === '`') {
    e.preventDefault()
    toggleTerminal()
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
    e.preventDefault()
    commandPaletteRef.value?.toggle()
  }
  if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target)) {
    e.preventDefault()
    shortcutHelpRef.value?.open()
  }
}

/** 文本输入焦点守卫：`?` 速查表快捷键不得在输入框 / 编辑器聚焦时触发。 */
function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
}

let installPromptVisible = false

watch(appUpdateDownloaded, (downloaded) => {
  if (downloaded && !isAndroidCapacitor()) {
    void confirmInstallUpdate()
  }
})

let androidUpdatePromptVisible = false

watch(appUpdateAvailable, (available) => {
  if (available && isAndroidCapacitor() && appUpdateStatus.value === 'available') {
    void confirmAndroidUpdate()
  }
})

async function confirmAndroidUpdate() {
  if (androidUpdatePromptVisible) return
  androidUpdatePromptVisible = true
  const forced = isAndroidForcedUpdate()
  let repromptForced = false
  try {
    await ElMessageBox.confirm(
      appUpdateVersion.value ? `发现安卓客户端 ${appUpdateVersion.value}，是否立即更新？` : '发现安卓客户端新版本，是否立即更新？',
      forced ? '必须更新' : '发现新版本',
      {
        confirmButtonText: '立即更新',
        cancelButtonText: forced ? undefined : '稍后',
        distinguishCancelAndClose: !forced,
        showCancelButton: !forced,
        // 点弹窗外不关闭：避免误触把「立即更新」提示吞掉（关闭等同于「稍后」，不再永久忽略该版本）
        closeOnClickModal: false,
        closeOnPressEscape: !forced,
        showClose: !forced,
        customClass: 'app-update-message-box',
        type: forced ? 'warning' : 'success'
      }
    )
    const result = await installAppUpdate()
    if (result?.error && result.error !== 'need-permission') {
      ElMessage.error(result.error)
    } else if (result?.error === 'need-permission') {
      ElMessage.warning('请开启“允许安装未知来源应用”后返回 Mao 再次点击更新')
    }
    if (forced && !result?.success) {
      repromptForced = true
    }
  } catch {
    // 「稍后」或关闭弹窗都只做会话内稍后：保留红点与可用状态，
    // 下次启动或点顶栏刷新图标可再次弹出，不再永久忽略该版本。
    if (forced) {
      repromptForced = true
    }
  } finally {
    androidUpdatePromptVisible = false
    if (repromptForced) {
      void confirmAndroidUpdate()
    }
  }
}

async function confirmInstallUpdate() {
  if (installPromptVisible) return
  installPromptVisible = true
  try {
    await ElMessageBox.confirm(
      '客户端新版本已下载完成，重启 Mao 后将自动完成安装。',
      '客户端更新已就绪',
      {
        confirmButtonText: '重启安装',
        cancelButtonText: '稍后',
        customClass: 'app-update-message-box',
        type: 'success'
      }
    )
    const result = await installAppUpdate()
    if (result?.error) {
      ElMessage.error(result.error)
    }
  } catch {
    // 用户选择稍后安装
  } finally {
    installPromptVisible = false
  }
}

async function handleUpdateClick() {
  if (appUpdateDownloaded.value) {
    void confirmInstallUpdate()
    return
  }
  if (appUpdateStatus.value === 'downloading') {
    ElMessage.info(updateTooltip.value)
    return
  }
  if (appUpdateAvailable.value) {
    if (isAndroidCapacitor()) {
      await checkAppUpdate()
      if (appUpdateAvailable.value) {
        void confirmAndroidUpdate()
      }
    } else {
      ElMessage.info('客户端更新正在下载，请稍候')
    }
    return
  }
  if (hasUpdate.value) {
    reloadApp()
    return
  }
  await checkAppUpdate()
  // 检查发现客户端更新时保留当前页，让下载/安装流程继续；否则再刷新页面
  // appUpdateAvailable 在 update-available 时已为 true，覆盖 downloading 态
  if (appUpdateAvailable.value || appUpdateDownloaded.value) {
    return
  }
  reloadApp()
}

async function handleCommand(command: string) {
  if (command === 'commands') {
    commandsDrawerVisible.value = true
  } else if (command === 'inbox') {
    inboxDrawerVisible.value = true
  } else if (command === 'settings') {
    router.push('/settings/profile')
  } else if (command === 'profile') {
    router.push('/settings/profile')
  } else if (command === 'logout') {
    await authStore.logout()
  }
}
</script>

<style scoped>
.top-nav {
  display: flex !important;
  align-items: center;
  justify-content: space-between;
  height: var(--aw-nav-height);
  min-height: var(--aw-nav-height);
  padding: 0 16px;
  background: var(--aw-nav-bg);
  border-bottom: 1px solid var(--aw-divider-soft);
  flex-shrink: 0;
  visibility: visible !important;
  opacity: 1 !important;
  -webkit-app-region: drag;
}

.nav-left {
  display: flex;
  align-items: center;
  gap: 24px;
  -webkit-app-region: no-drag;
}

/* 仅 macOS Electron 窗口态为红绿灯预留；Web 浏览器与全屏态去掉 is-mac，按钮贴左 */
.nav-left.is-mac {
  padding-left: 78px;
}

.nav-logo {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  flex-shrink: 0;
}

.logo-icon {
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--aw-primary);
  border-radius: var(--aw-radius-xs);
  color: var(--aw-on-primary);
}

.logo-text {
  font-family: var(--aw-font-display);
  font-size: var(--aw-text-fine);
  font-weight: 400;
  color: var(--aw-nav-text);
  letter-spacing: -0.12px;
}

.nav-left-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  -webkit-app-region: no-drag;
  margin-right: 5px;
}

/* 汉堡按钮只服务移动端抽屉；桌面端由 v-if 兜底，这里再防一次大屏误显 */
@media (min-width: 769px) {
  .mobile-history-toggle {
    display: none;
  }
}

.nav-back-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px 0 6px;
  border: none;
  border-radius: var(--aw-radius-xs);
  background: transparent;
  color: var(--aw-nav-text-muted);
  font-size: var(--aw-text-fine);
  font-weight: 500;
  line-height: 1;
  letter-spacing: var(--aw-tracking-body);
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  position: relative;
  transition: color 0.15s, background 0.15s;
}

@media (pointer: coarse) {
  .nav-back-btn::before {
    content: '';
    position: absolute;
    inset: 50% 0 auto;
    height: 44px;
    transform: translateY(-50%);
  }
}

.nav-back-btn:hover {
  color: var(--aw-nav-text);
  background: rgba(0, 0, 0, 0.06);
}

[data-theme="dark"] .nav-back-btn:hover {
  background: rgba(255, 255, 255, 0.08);
}

.nav-back-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--aw-primary-ring);
}

.nav-links {
  display: flex;
  align-items: center;
  gap: 4px;
}

.nav-link {
  font-size: var(--aw-text-fine);
  font-weight: 400;
  color: var(--aw-nav-text-muted);
  letter-spacing: -0.12px;
  padding: 4px 10px;
  border-radius: var(--aw-radius-xs);
  text-decoration: none;
  transition: color 0.15s, background 0.15s;
  line-height: 1.4;
}

.nav-link:hover {
  color: var(--aw-nav-text);
  text-decoration: none;
  background: rgba(0, 0, 0, 0.06);
}

[data-theme="dark"] .nav-link:hover {
  background: rgba(255, 255, 255, 0.08);
}

.nav-link.active {
  color: var(--aw-nav-text);
}

.nav-right {
  display: flex;
  align-items: center;
  gap: 5px;
  -webkit-app-region: no-drag;
}

/*
 * 顶栏中间区：只在浏览器访问且清单可读时出现。
 * flex: 1 吃掉两端之间的空白并让内容靠右，窗口变窄时先压缩这里，不影响右侧图标组。
 */
.nav-center {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
  padding-right: 10px;
  -webkit-app-region: no-drag;
}

.client-download-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--aw-divider-soft);
  border-radius: var(--aw-radius-xs);
  color: var(--aw-nav-text-muted);
  font-size: var(--aw-text-fine);
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.15s, background 0.15s, border-color 0.15s;
}

.client-download-btn:hover {
  color: var(--aw-nav-text);
  border-color: var(--aw-divider);
  background: rgba(0, 0, 0, 0.04);
}

[data-theme="dark"] .client-download-btn:hover {
  background: rgba(255, 255, 255, 0.06);
}

/* 下拉里标出与当前机器匹配的那个包（识别不到架构时不会出现） */
.client-download-hint {
  margin-left: 8px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 11px;
  opacity: 0.7;
  background: rgba(0, 0, 0, 0.06);
}

[data-theme="dark"] .client-download-hint {
  background: rgba(255, 255, 255, 0.1);
}

.nav-user {
  display: flex;
  align-items: center;
  cursor: pointer;
  padding: 4px;
  border-radius: var(--aw-radius-xs);
  transition: background 0.15s;
  color: var(--aw-nav-text-muted);
}

.nav-user:hover {
  background: rgba(0, 0, 0, 0.06);
}

[data-theme="dark"] .nav-user:hover {
  background: rgba(255, 255, 255, 0.08);
}

.nav-user :deep(.el-avatar) {
  background: var(--aw-surface-chip);
  color: var(--aw-ink);
}


.nav-dropdown :deep(.el-dropdown-menu__item) {
  font-size: var(--aw-text-caption);
  padding: 4px 12px;
}

.theme-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: var(--aw-radius-xs);
  cursor: pointer;
  color: var(--aw-nav-text-muted);
  transition: color 0.15s, background 0.15s;
  position: relative;
}

@media (pointer: coarse) {
  .theme-toggle::before {
    content: '';
    position: absolute;
    inset: 50% auto auto 50%;
    width: 44px;
    height: 44px;
    transform: translate(-50%, -50%);
  }
}

.theme-toggle:hover {
  color: var(--aw-nav-text);
  background: rgba(0, 0, 0, 0.06);
}

.commands-toggle {
  text-decoration: none;
  color: var(--aw-nav-text-muted);
}

.records-toggle {
  border: 0;
  background: transparent;
}

.settings-toggle {
  text-decoration: none;
  color: var(--aw-nav-text-muted);
}

.theme-toggle.active {
  color: var(--aw-primary);
  background: var(--aw-primary-lighter);
}

[data-theme="dark"] .theme-toggle:hover {
  background: rgba(255, 255, 255, 0.08);
}

.terminal-toggle.disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.terminal-toggle.disabled:hover {
  color: var(--aw-nav-text-muted);
  background: transparent;
}

.refresh-btn {
  position: relative;
}

.refresh-btn.has-update {
  color: var(--aw-warning, #e6a23c);
  animation: pulse-update 2s ease-in-out infinite;
}


.update-dot {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--aw-warning, #e6a23c);
}

@keyframes pulse-update {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

:global(.app-update-message-box) {
  width: 420px;
  max-width: calc(100vw - 48px);
  padding: 18px 20px 16px;
  border-radius: 8px;
}

:global(.app-update-message-box .el-message-box__header) {
  padding: 0 28px 12px 0;
}

:global(.app-update-message-box .el-message-box__title) {
  font-size: 18px;
  line-height: 1.35;
  font-weight: 600;
  letter-spacing: 0;
}

:global(.app-update-message-box .el-message-box__headerbtn) {
  top: 14px;
  right: 14px;
  width: var(--aw-btn-height);
  height: var(--aw-btn-height);
  font-size: 16px;
}

:global(.app-update-message-box .el-message-box__content) {
  padding: 4px 0 16px;
  min-height: 0;
}

:global(.app-update-message-box .el-message-box__status) {
  font-size: 22px !important;
}

:global(.app-update-message-box .el-message-box__message p) {
  margin: 0;
  font-size: 14px;
  line-height: 1.65;
  letter-spacing: 0;
}

:global(.app-update-message-box .el-message-box__btns) {
  padding: 0;
  gap: 8px;
}

:global(.app-update-message-box .el-message-box__btns .el-button) {
  min-width: 76px;
  height: 34px;
  padding: 0 16px;
  font-size: 14px;
  font-weight: 500;
  border-radius: 8px;
}
</style>
