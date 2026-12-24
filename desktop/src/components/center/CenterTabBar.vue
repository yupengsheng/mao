<template>
  <div
    ref="barEl"
    class="center-tab-bar"
    :class="{ 'is-drag-over': barDragOver }"
    @dragover="onBarDragOver($event), onBarReorderDragover($event)"
    @dragleave="onBarDragLeave"
    @drop.prevent="onBarDrop($event), onBarReorderDrop($event)"
  >
    <div
      v-for="tab in tabs"
      :key="tab.id"
      class="tab-item"
      :class="{
        active: tab.id === activeTabId,
        'drop-before': reorderHint?.tabId === tab.id && reorderHint?.place === 'before',
        'drop-after': reorderHint?.tabId === tab.id && reorderHint?.place === 'after',
      }"
      :draggable="tab.type !== 'chat'"
      role="tab"
      :aria-selected="tab.id === activeTabId"
      :aria-label="tabAriaLabel(tab)"
      tabindex="0"
      @click="$emit('activate', tab.id)"
      @contextmenu.prevent="onContextMenu($event, tab)"
      @mousedown="onTabMousedown($event)"
      @auxclick="onTabAuxclick($event, tab.id)"
      @dragstart="onTabDragstart($event, tab)"
      @dragover="onTabDragover($event, tab)"
      @dragleave="onTabDragleave($event)"
      @dragend="onTabDragend"
      @drop="onTabDrop($event, tab)"
    >
      <span
        class="tab-icon-wrap"
        :title="pendingKindTitle(tab)"
        :aria-label="pendingKindTitle(tab)"
      >
        <AgentAvatar
          v-if="tab.type === 'chat' && agentIdentity.id"
          :name="agentIdentity.name"
          :avatar-url="agentIdentity.avatarUrl"
          :size="18"
          class="tab-icon tab-agent-avatar"
        />
        <el-icon v-else-if="tab.type === 'chat'" class="tab-icon"><ChatDotRound /></el-icon>
        <SideTaskIcon v-else-if="tab.type === 'side_task'" class="tab-icon tab-icon-side-task" />
        <SubagentIcon v-else-if="tab.type === 'subagent'" class="tab-icon tab-icon-subagent" />
        <el-icon v-else-if="tab.type === 'diff'" class="tab-icon"><DocumentCopy /></el-icon>
        <el-icon v-else-if="tab.type === 'trace'" class="tab-icon"><TrendCharts /></el-icon>
        <svg v-else-if="tab.type === 'browser_live'" class="tab-icon chrome-mark" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#EA4335" d="M12 12 2.47 6.5A11 11 0 0 1 21.53 6.5Z" />
          <path fill="#FBBC05" d="M12 12 21.53 6.5A11 11 0 0 1 12 23Z" />
          <path fill="#34A853" d="M12 12 12 23A11 11 0 0 1 2.47 6.5Z" />
          <circle cx="12" cy="12" r="6" fill="#fff" />
          <circle cx="12" cy="12" r="3.8" fill="#4285F4" />
        </svg>
        <el-icon v-else-if="tab.type === 'git'" class="tab-icon"><Share /></el-icon>
        <el-icon v-else-if="tab.type === 'workspace_overview'" class="tab-icon"><FolderOpened /></el-icon>
        <el-icon v-else class="tab-icon"><Document /></el-icon>
        <!-- 待审批（橙）/ 待回答（紫）角标：与左侧任务栏 status-pill 同色板，审批优先 -->
        <span
          v-if="pendingKindOf(tab)"
          class="tab-pending-dot"
          :class="pendingKindOf(tab)"
          aria-hidden="true"
        ></span>
      </span>
      <el-tooltip v-if="tab.filePath" :content="tab.filePath" placement="bottom" :show-after="300">
        <span class="tab-title">{{ tabLabel(tab) }}</span>
      </el-tooltip>
      <el-tooltip v-else-if="tab.forkFrom?.label" :content="`分叉自主会话 · ${tab.forkFrom.label}`" placement="bottom" :show-after="300">
        <span class="tab-title">{{ tabLabel(tab) }}</span>
      </el-tooltip>
      <span v-else class="tab-title">{{ tabLabel(tab) }}</span>
      <button
        v-if="tab.type !== 'chat'"
        class="tab-close"
        @click.stop="$emit('close', tab.id)"
      >
        <el-icon :size="12"><Close /></el-icon>
      </button>
    </div>

    <!-- Context menu -->
    <Teleport to="body">
      <div
        v-if="contextMenu.visible"
        ref="menuRef"
        class="tab-context-menu"
        :style="{ left: adjustedX + 'px', top: adjustedY + 'px' }"
        @click="contextMenu.visible = false"
      >
        <div class="context-menu-item" @click="$emit('close', contextMenu.tabId!)">
          关闭当前
        </div>
        <div class="context-menu-item" @click="$emit('close-all')">
          关闭所有文件
        </div>
        <div class="context-menu-item" @click="$emit('close-others', contextMenu.tabId!)">
          关闭其他文件
        </div>
        <div class="context-menu-item" @click="$emit('close-right', contextMenu.tabId!)">
          关闭右侧文件
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { ChatDotRound, Document, DocumentCopy, Close, Share, TrendCharts, FolderOpened } from '@element-plus/icons-vue'
import type { Tab } from '../../types/file-browser'
import { shouldDismissContextMenuForScroll } from '../../utils/contextMenuDismiss'
import { fileEntriesOf, hasWorkspaceDragPayload, parseWorkspaceDrag, type WorkspaceDragEntry } from '../../utils/workspaceDrag'
import { useAgentStore } from '../../stores/agent'
import { useSessionStore } from '../../stores/session'
import { tabPendingKind } from '../../utils/sessionPendingSignals'
import { resolveAgentIdentity } from '../../utils/agent-identity'
import AgentAvatar from '../agent/AgentAvatar.vue'
import SideTaskIcon from '../common/SideTaskIcon.vue'
import SubagentIcon from '../common/SubagentIcon.vue'

const props = defineProps<{
  tabs: Tab[]
  activeTabId: string
  /** 主会话 Tab 的 Agent 头像：有归属 Agent 时替代默认会话图标 */
  agentId?: string | null
  agentName?: string | null
  /** 当前主会话 id（新建态为空）：chat 页签的待审批 / 待回答角标按它判定 */
  sessionKey?: string
}>()

const agentStore = useAgentStore()
const sessionStore = useSessionStore()

/** 浏览器直播页签固定展示「浏览器」；已打开的旧页签内存里仍是「浏览器直播」，这里直接盖掉。 */
function tabLabel(tab: Tab): string {
  return tab.type === 'browser_live' ? '浏览器' : tab.title
}

// ===== 待处理角标（待审批橙 / 待回答紫）：判定与左侧任务栏同源（sessionPendingSignals）=====

/** 该页签的待处理信号种类；无会话归属或无信号返回 null（模板 v-if 与 class 双用）。 */
function pendingKindOf(tab: Tab): 'approval' | 'question' | null {
  return tabPendingKind(sessionStore, tab, props.sessionKey)
}

/** 角标的悬停提示与读屏文案（图标无可见文本，规范要求 aria 与行为一致）。 */
function pendingKindTitle(tab: Tab): string | undefined {
  const kind = pendingKindOf(tab)
  return kind === 'approval' ? '有待审批' : kind === 'question' ? '有待回答' : undefined
}

/** tabLabel 供 :aria-label 使用：有角标时把状态词拼进页签名（见 aria-label 绑定）。 */
function tabAriaLabel(tab: Tab): string {
  const kind = pendingKindOf(tab)
  const suffix = kind === 'approval' ? '（有待审批）' : kind === 'question' ? '（有待回答）' : ''
  return tabLabel(tab) + suffix
}

const agentIdentity = computed(() =>
  resolveAgentIdentity({
    agentId: props.agentId,
    fallbackName: props.agentName,
    activeAgent: agentStore.activeAgent,
    agents: agentStore.agents,
  }),
)

const emit = defineEmits<{
  activate: [tabId: string]
  close: [tabId: string]
  'close-all': []
  'close-others': [tabId: string]
  'close-right': [tabId: string]
  reorder: [dragId: string, targetId: string, place: 'before' | 'after']
  'workspace-file-drop': [entries: WorkspaceDragEntry[]]
}>()

const contextMenu = reactive({
  visible: false,
  x: 0,
  y: 0,
  tabId: null as string | null,
})

const barEl = ref<HTMLElement | null>(null)
const menuRef = ref<HTMLDivElement>()
const adjustedX = ref(0)
const adjustedY = ref(0)

// ===== 工作区文件拖入落点（目录由 fileEntriesOf 过滤；entries 携带源工作区根，供宿主路由）=====

const barDragOver = ref(false)

function onBarDragOver(e: DragEvent) {
  // dragover 处于 protected mode 读不到载荷数据，只能查 types；非工作区载荷不成为落点（保持默认禁止光标）
  if (!hasWorkspaceDragPayload(e.dataTransfer)) {
    barDragOver.value = false
    return
  }
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  barDragOver.value = true
}

function onBarDrop(e: DragEvent) {
  barDragOver.value = false
  const entries = fileEntriesOf(parseWorkspaceDrag(e.dataTransfer))
  if (entries.length > 0) emit('workspace-file-drop', entries)
}

const TAB_REORDER_MIME = 'application/x-mao-tab-reorder'
const draggingTabId = ref<string | null>(null)
const reorderHint = ref<{ tabId: string; place: 'before' | 'after' } | null>(null)

function onTabMousedown(e: MouseEvent) {
  if (e.button === 1) e.preventDefault()
}

function onTabAuxclick(e: MouseEvent, tabId: string) {
  if (e.button === 1 && tabId !== 'chat') emit('close', tabId)
}

function onTabDragstart(e: DragEvent, tab: Tab) {
  if (tab.type === 'chat') return
  const dt = e.dataTransfer
  if (!dt) return
  dt.setData(TAB_REORDER_MIME, tab.id)
  dt.effectAllowed = 'move'
  draggingTabId.value = tab.id
}

function onTabDragover(e: DragEvent, tab: Tab) {
  if (tab.type === 'chat') return
  const dt = e.dataTransfer
  if (!dt || !dt.types.includes(TAB_REORDER_MIME)) return
  e.preventDefault()
  dt.dropEffect = 'move'
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  reorderHint.value = {
    tabId: tab.id,
    place: e.clientX < rect.left + rect.width / 2 ? 'before' : 'after',
  }
}

function onTabDragleave(e: DragEvent) {
  const next = e.relatedTarget as Node | null
  const item = e.currentTarget as HTMLElement | null
  if (next && item?.contains(next)) return
  reorderHint.value = null
}

function onTabDragend() {
  draggingTabId.value = null
  reorderHint.value = null
}

function onTabDrop(e: DragEvent, tab: Tab) {
  if (tab.type === 'chat') return
  const dt = e.dataTransfer
  if (!dt || !dt.types.includes(TAB_REORDER_MIME)) return
  e.preventDefault()
  e.stopPropagation()
  const dragId = draggingTabId.value || dt.getData(TAB_REORDER_MIME)
  if (dragId) {
    const place = reorderHint.value?.tabId === tab.id ? reorderHint.value.place : 'after'
    emit('reorder', dragId, tab.id, place)
  }
  draggingTabId.value = null
  reorderHint.value = null
}

function lastNonChatTabId(): string | null {
  for (let i = props.tabs.length - 1; i >= 0; i--) {
    if (props.tabs[i].type !== 'chat') return props.tabs[i].id
  }
  return null
}

function onBarReorderDragover(e: DragEvent) {
  const dt = e.dataTransfer
  if (!dt || !dt.types.includes(TAB_REORDER_MIME)) return
  if ((e.target as HTMLElement | null)?.closest?.('.tab-item')) return
  const lastId = lastNonChatTabId()
  if (!lastId) return
  e.preventDefault()
  dt.dropEffect = 'move'
  reorderHint.value = { tabId: lastId, place: 'after' }
}

function onBarReorderDrop(e: DragEvent) {
  const dt = e.dataTransfer
  if (!dt || !dt.types.includes(TAB_REORDER_MIME)) return
  if ((e.target as HTMLElement | null)?.closest?.('.tab-item')) return
  const lastId = lastNonChatTabId()
  if (!lastId) return
  e.preventDefault()
  const dragId = draggingTabId.value || dt.getData(TAB_REORDER_MIME)
  if (dragId) emit('reorder', dragId, lastId, 'after')
  draggingTabId.value = null
  reorderHint.value = null
}

function onBarDragLeave(e: DragEvent) {
  // 页签覆盖整栏，进出子元素时 dragleave 也会冒泡触发；仅在真正离开栏根时取消高亮
  const next = e.relatedTarget as Node | null
  if (next && barEl.value?.contains(next)) return
  barDragOver.value = false
  draggingTabId.value = null
  reorderHint.value = null
}

function onWindowDragEnd() {
  barDragOver.value = false
  draggingTabId.value = null
  reorderHint.value = null
}

function onContextMenu(e: MouseEvent, tab: Tab) {
  if (tab.type === 'chat') return
  contextMenu.x = e.clientX
  contextMenu.y = e.clientY
  contextMenu.tabId = tab.id
  contextMenu.visible = true
}

watch(() => [contextMenu.visible, contextMenu.x, contextMenu.y] as const, async ([vis, px, py]) => {
  if (!vis) return
  adjustedX.value = px
  adjustedY.value = py
  await nextTick()
  const el = menuRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const margin = 4
  let nx = px
  let ny = py
  if (px + rect.width > window.innerWidth - margin) {
    nx = Math.max(margin, window.innerWidth - rect.width - margin)
  }
  if (py + rect.height > window.innerHeight - margin) {
    ny = Math.max(margin, window.innerHeight - rect.height - margin)
  }
  adjustedX.value = nx
  adjustedY.value = ny
})

function hideContextMenu() {
  contextMenu.visible = false
}

/** Tab 栏自身滚动时关闭。对话区随 Agent 执行贴底滚动不关。 */
function onWindowScroll(e: Event) {
  if (!shouldDismissContextMenuForScroll(e.target, barEl.value)) return
  hideContextMenu()
}

onMounted(() => {
  document.addEventListener('click', hideContextMenu)
  window.addEventListener('scroll', onWindowScroll, true)
  document.addEventListener('dragend', onWindowDragEnd)
})
onUnmounted(() => {
  document.removeEventListener('click', hideContextMenu)
  window.removeEventListener('scroll', onWindowScroll, true)
  document.removeEventListener('dragend', onWindowDragEnd)
})
</script>

<style scoped>
.center-tab-bar {
  display: flex;
  align-items: stretch;
  height: 36px;
  min-height: 36px;
  border-bottom: 1px solid var(--aw-divider-soft);
  background: var(--aw-canvas);
  overflow-x: auto;
  scrollbar-width: none;
}

.center-tab-bar::-webkit-scrollbar {
  display: none;
}

.center-tab-bar.is-drag-over {
  outline: 2px dashed var(--aw-primary, #409eff);
  outline-offset: -2px;
}

.tab-item {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 14px;
  font-size: var(--aw-text-caption);
  color: var(--aw-ink-muted-48);
  cursor: pointer;
  white-space: nowrap;
  border-right: 1px solid var(--aw-divider-soft);
  transition: color 0.15s, background 0.15s;
  user-select: none;
  position: relative;
}

.tab-item:hover {
  color: var(--aw-ink);
  background: var(--aw-canvas-parchment);
}

.tab-item.active {
  color: var(--aw-ink);
  background: var(--aw-surface);
}

.tab-item.active::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--aw-primary);
}

.tab-item.drop-before::before,
.tab-item.drop-after::after {
  content: '';
  position: absolute;
  top: 4px;
  bottom: 4px;
  width: 2px;
  background: var(--aw-primary, #409eff);
}

.tab-item.drop-before::before {
  left: -1px;
}

.tab-item.drop-after::after {
  left: auto;
  right: -1px;
  height: auto;
}

.tab-icon-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

/* 待审批（橙）/ 待回答（紫）角标：色板与左侧任务栏 status-pill.waiting/.question 一致；
   底色描边保证激活（白底）与非激活（暖灰底）页签上均可辨。 */
.tab-pending-dot {
  position: absolute;
  top: -3px;
  right: -4px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  pointer-events: none;
  box-shadow: 0 0 0 2px var(--panel-bg);
}

.tab-pending-dot.approval {
  background: var(--panel-amber);
}

.tab-pending-dot.question {
  background: var(--panel-violet);
}

.tab-item.active .tab-pending-dot {
  box-shadow: 0 0 0 2px var(--panel-surface);
}

@media (prefers-reduced-motion: no-preference) {
  .tab-pending-dot {
    animation: tab-pending-breath 1.6s ease-in-out infinite;
  }
}

@keyframes tab-pending-breath {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}

.tab-icon {
  font-size: 13px;
  flex-shrink: 0;
}

.tab-icon-side-task,
.tab-icon-subagent {
  font-size: 15px;
  opacity: 0.78;
  transition: opacity var(--aw-motion-fast) ease;
}

.tab-icon-side-task {
  color: var(--tab-side-task);
}

.tab-icon-subagent {
  color: var(--tab-subagent);
}

.tab-item:hover .tab-icon-side-task,
.tab-item.active .tab-icon-side-task,
.tab-item:hover .tab-icon-subagent,
.tab-item.active .tab-icon-subagent {
  opacity: 1;
}

.chrome-mark {
  width: 14px;
  height: 14px;
  display: block;
}

.tab-title {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tab-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: none;
  background: transparent;
  border-radius: var(--aw-radius-xs);
  color: var(--aw-ink-muted-48);
  cursor: pointer;
  flex-shrink: 0;
  opacity: 0;
  transition: opacity 0.15s, background 0.15s, color 0.15s;
}

.tab-item:hover .tab-close {
  opacity: 1;
}

/* Mobile / touch: no reliable hover — keep close button visible */
@media (max-width: 768px), (hover: none) {
  .tab-close {
    opacity: 1;
  }
}

.tab-close:hover {
  background: rgba(0, 0, 0, 0.08);
  color: var(--aw-ink);
}

/* Dark mode */
[data-theme="dark"] .center-tab-bar {
  background: var(--aw-canvas);
  border-bottom-color: var(--aw-hairline);
}

[data-theme="dark"] .tab-item {
  border-right-color: var(--aw-hairline);
}

[data-theme="dark"] .tab-item:hover {
  background: rgba(255, 255, 255, 0.06);
}

[data-theme="dark"] .tab-close:hover {
  background: rgba(255, 255, 255, 0.08);
}
</style>

<style>
/* Context menu (Teleported outside scoped boundary) */
.tab-context-menu {
  position: fixed;
  z-index: 9999;
  min-width: 160px;
  padding: 4px 0;
  background: #fff;
  background: var(--aw-surface, #fff);
  border: 1px solid var(--aw-divider-soft, #e0e0e0);
  border-radius: var(--aw-radius-sm);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
}

.context-menu-item {
  padding: 6px 16px;
  font-size: var(--aw-text-caption);
  color: var(--aw-ink, #1a1a1a);
  cursor: pointer;
  white-space: nowrap;
}

.context-menu-item:hover {
  background: var(--aw-canvas-parchment, #f5f5f5);
  color: var(--aw-primary, #0066cc);
}

[data-theme="dark"] .tab-context-menu {
  background: #2a2a2a;
  border-color: var(--aw-hairline, #3a3a3a);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
}

[data-theme="dark"] .context-menu-item {
  color: var(--aw-ink, #e0e0e0);
}

[data-theme="dark"] .context-menu-item:hover {
  background: rgba(255, 255, 255, 0.06);
}
</style>
