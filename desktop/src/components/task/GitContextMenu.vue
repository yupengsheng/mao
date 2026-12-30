<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="menuRef"
      class="git-context-menu"
      :style="{ left: adjustedX + 'px', top: adjustedY + 'px' }"
      @click="hide"
    >
      <div class="context-menu-item" @click="$emit('copy-absolute')">
        <el-icon><DocumentCopy /></el-icon>
        <span>复制绝对路径</span>
      </div>
      <div class="context-menu-item" @click="$emit('copy-relative')">
        <el-icon><DocumentCopy /></el-icon>
        <span>复制相对路径</span>
      </div>
      <div v-if="showOpenInFinder" class="context-menu-divider"></div>
      <div v-if="showOpenInFinder" class="context-menu-item" @click="$emit('open-in-finder')">
        <el-icon><FolderOpened /></el-icon>
        <span>在 Finder 中打开</span>
      </div>
      <div class="context-menu-divider"></div>
      <div class="context-menu-item" @click="$emit('add-to-chat')">
        <el-icon><ChatDotRound /></el-icon>
        <span>添加到聊天</span>
      </div>
      <div v-if="showAddToSideChat" class="context-menu-item" role="menuitem" tabindex="-1" @click="$emit('add-to-side-chat')">
        <el-icon><ChatLineRound /></el-icon>
        <span>添加到边路聊天</span>
      </div>
      <template v-if="stageAction">
        <div class="context-menu-divider"></div>
        <div class="context-menu-item context-menu-stage" role="menuitem" tabindex="-1" @click="$emit('stage')">
          <el-icon>
            <Plus v-if="stageAction === 'stage'" />
            <Minus v-else />
          </el-icon>
          <span>{{ stageMenuLabel }}</span>
        </div>
      </template>
      <div v-if="showDownloadActions" class="context-menu-divider"></div>
      <div v-if="showDownloadActions" class="context-menu-item" @click="$emit('download-file')">
        <el-icon><Download /></el-icon>
        <span>下载此文件</span>
      </div>
      <template v-if="showDiscard">
        <div class="context-menu-divider"></div>
        <div class="context-menu-item danger" role="menuitem" tabindex="-1" @click="$emit('discard')">
          <el-icon><GitDiscardIcon /></el-icon>
          <span>{{ discardLabel || '撤销此改动' }}</span>
        </div>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onUnmounted, computed } from 'vue'
import { DocumentCopy, FolderOpened, ChatDotRound, ChatLineRound, Download, Minus, Plus } from '@element-plus/icons-vue'
import GitDiscardIcon from '../git/GitDiscardIcon.vue'

const props = defineProps<{
  visible: boolean
  x: number
  y: number
  showOpenInFinder?: boolean
  showDownloadActions?: boolean
  /** 聊天文件变更面板：在「添加到聊天」下增加「添加到边路聊天」 */
  showAddToSideChat?: boolean
  /** 中央 Git 管理器「变更」视图：末尾加撤销项（侧边栏不传；文件变更面板另加边路项） */
  showDiscard?: boolean
  /** 文件「撤销此改动」/ 目录「撤销此目录的改动」 */
  discardLabel?: string
  /** 变更视图暂存区模型：'stage' = 暂存此改动 / 'unstage' = 取消暂存此改动；缺省不渲染 */
  stageAction?: 'stage' | 'unstage' | null
  /** 文件「暂存此改动」/ 目录「暂存此目录的更改」（缺省按 stageAction 给文件文案） */
  stageLabel?: string
}>()

const emit = defineEmits<{
  discard: []
  stage: []
  'copy-absolute': []
  'copy-relative': []
  'open-in-finder': []
  'add-to-chat': []
  'add-to-side-chat': []
  'download-file': []
  hide: []
}>()

const stageMenuLabel = computed(() =>
  props.stageLabel || (props.stageAction === 'unstage' ? '取消暂存此改动' : '暂存此改动'),
)

const menuRef = ref<HTMLDivElement>()
const adjustedX = ref(props.x)
const adjustedY = ref(props.y)

watch(() => [props.visible, props.x, props.y] as const, async ([vis, px, py]) => {
  if (!vis) return
  // Reset to raw position first so the menu renders at original spot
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

function hide() {
  emit('hide')
}

function onGlobalClick() {
  emit('hide')
}

onMounted(() => document.addEventListener('click', onGlobalClick))
onUnmounted(() => document.removeEventListener('click', onGlobalClick))
</script>

<style>
.git-context-menu {
  position: fixed;
  z-index: 9999;
  min-width: 180px;
  padding: 4px 0;
  background: var(--aw-surface, #fff);
  border: 1px solid var(--aw-divider-soft, #e0e0e0);
  border-radius: var(--aw-radius-sm);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
}

.context-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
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

.context-menu-divider {
  height: 1px;
  margin: 4px 0;
  background: var(--aw-divider-soft, #e0e0e0);
}

[data-theme="dark"] .git-context-menu {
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

[data-theme="dark"] .context-menu-divider {
  background: var(--aw-hairline, #3a3a3a);
}
</style>