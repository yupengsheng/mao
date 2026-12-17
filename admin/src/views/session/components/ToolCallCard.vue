<template>
  <div class="tool-call-card" :class="[`status-${toolCall.status}`]">
    <div class="tool-header" @click="toggleExpand">
      <div class="tool-info">
        <span class="tool-summary">{{ displaySummary }}</span>
      </div>
      <div class="tool-status">
        <el-icon v-if="toolCall.status === 'success'" class="status-icon success"><Select /></el-icon>
        <el-icon v-else-if="toolCall.status === 'error'" class="status-icon error"><CloseBold /></el-icon>
        <el-icon v-else-if="toolCall.status === 'running' || toolCall.status === 'pending'" class="status-icon running"><Loading /></el-icon>
        <el-icon v-if="hasExpandableBody" class="expand-icon" :class="{ expanded: isExpanded }"><ArrowDown /></el-icon>
      </div>
    </div>
    <div v-if="isExpanded && hasExpandableBody" class="tool-body">
      <div v-if="formattedInput" class="tool-result">
        <div class="result-label">输入</div>
        <div class="code-block-wrapper">
          <pre class="result-content"><code>{{ formattedInput }}</code></pre>
          <button class="copy-btn" title="复制" @click="copyText(formattedInput)">
            <el-icon :size="14"><CopyDocument /></el-icon>
          </button>
        </div>
      </div>
      <div v-if="toolCall.result || imagePreviewUrl" class="tool-result">
        <div class="result-label">输出</div>
        <el-image
          v-if="imagePreviewUrl"
          :src="imagePreviewUrl"
          :preview-src-list="[imagePreviewUrl]"
          :initial-index="0"
          fit="contain"
          class="image-preview"
          :preview-teleported="true"
          @click.stop
        />
        <div v-else-if="loadingImage" class="image-loading">图片加载中…</div>
        <div v-if="displayResultText" class="code-block-wrapper">
          <pre class="result-content"><code>{{ displayResultText }}</code></pre>
          <button class="copy-btn" title="复制" @click="copyText(displayResultText)">
            <el-icon :size="14"><CopyDocument /></el-icon>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { ElMessage } from 'element-plus'
import { Select, CloseBold, ArrowDown, CopyDocument, Loading } from '@element-plus/icons-vue'
import type { ToolCall } from '../types/chat'
import { toolCallLabel } from '../utils/toolDisplay'
import { api } from '../../../api'

const props = defineProps<{ toolCall: ToolCall }>()

const isExpanded = ref(false)

const displaySummary = computed(() => toolCallLabel(props.toolCall))

const formattedInput = computed(() => {
  const input = props.toolCall.input
  if (!input) return ''
  try {
    return JSON.stringify(input, null, 2)
  } catch {
    return ''
  }
})

/** 旧载荷（导出 / 旧响应）仍是内联 base64，直接渲染 */
const inlineImageUrl = computed(() => {
  if (props.toolCall.preview?.data_uri) {
    return props.toolCall.preview.data_uri
  }
  const r = props.toolCall.result || ''
  try {
    const obj = JSON.parse(r)
    if (obj?.media_type === 'image' && obj?.data_uri) {
      return obj.data_uri as string
    }
  } catch {
    // not json
  }
  return ''
})

/** compact 列表只带附件定位信息：展开卡片时才向附件端点取图 */
const hasRemoteImage = computed(() => {
  const preview = props.toolCall.preview
  return preview != null && preview.data_uri == null && preview.sessionId != null && preview.messageId != null
})

const loadingImage = ref(false)
const remoteImageUrl = ref('')
const imagePreviewUrl = computed(() => inlineImageUrl.value || remoteImageUrl.value)
const hasExpandableBody = computed(() => !!(formattedInput.value || props.toolCall.result || inlineImageUrl.value || hasRemoteImage.value))

async function loadRemoteImage(): Promise<void> {
  const preview = props.toolCall.preview
  if (preview == null || inlineImageUrl.value || remoteImageUrl.value || loadingImage.value) return
  if (preview.sessionId == null || preview.messageId == null) return
  loadingImage.value = true
  try {
    const res = await api.get(
      `/admin/sessions/${preview.sessionId}/messages/${preview.messageId}/attachments/${preview.attachmentIndex ?? 0}`,
      { responseType: 'blob', skipErrorToast: true }
    )
    const blob = (res as { data?: Blob }).data
    if (blob != null && typeof blob.type === 'string' && blob.type.startsWith('image/')) {
      remoteImageUrl.value = URL.createObjectURL(blob)
    }
  } catch {
    // 附件缺失（老会话 / 工作区已清理）时静默降级，卡片其它内容照常显示
  } finally {
    loadingImage.value = false
  }
}

watch(
  () => [isExpanded.value, props.toolCall.preview] as const,
  () => {
    if (isExpanded.value) void loadRemoteImage()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  if (remoteImageUrl.value) URL.revokeObjectURL(remoteImageUrl.value)
})

const displayResultText = computed(() => {
  if (imagePreviewUrl.value) {
    const r = props.toolCall.result || ''
    try {
      const obj = JSON.parse(r)
      if (obj?.content) return String(obj.content)
    } catch {
      // fall through
    }
    return truncatedResult.value
  }
  return truncatedResult.value
})

const truncatedResult = computed(() => {
  const r = props.toolCall.result || ''
  const max = 4000
  if (r.length <= max) return r
  return r.slice(0, max) + '\n…（输出已截断）'
})

function copyText(text: string) {
  navigator.clipboard.writeText(text)
    .then(() => {
      const raw = props.toolCall.result || ''
      if (raw.length > 4000) {
        ElMessage.success(`已复制截断内容（原文 ${raw.length} 字符）`)
      } else {
        ElMessage.success('已复制')
      }
    })
    .catch(() => {
      ElMessage.error('复制失败，请手动选择文本复制')
    })
}

function toggleExpand() {
  if (!hasExpandableBody.value) return
  isExpanded.value = !isExpanded.value
}
</script>

<style scoped>
.tool-call-card {
  padding: 2px 5px;
  overflow: hidden;
}

.tool-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 0;
  cursor: pointer;
  user-select: none;
  transition: background 0.15s;
}

.tool-header:hover {
  background: var(--el-fill-color-light);
}

.tool-info {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-right: 5px;
  min-width: 0;
  flex: 1;
}

.tool-summary {
  font-size: 13px;
  color: var(--el-text-color-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-status {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.status-icon.success { color: var(--el-color-success); }
.status-icon.error { color: var(--el-color-danger); }
.status-icon.running, .status-icon.pending { color: var(--el-color-primary); }
.status-icon.running { animation: tool-spin 1s linear infinite; }
@keyframes tool-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
.approval-badge, .truncated-badge { display: inline-flex; flex-shrink: 0; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 3px; cursor: default; }
.approval-badge.approved, .approval-badge.jev, .approval-badge.rule { background: var(--el-color-success-light-9); color: var(--el-color-success); }
.approval-badge.denied { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.truncated-badge { background: var(--el-color-warning-light-9); color: var(--el-color-warning); }
.expand-icon { color: var(--el-text-color-secondary); font-size: 12px; transform: rotate(-90deg); transition: transform 0.2s; }
.expand-icon.expanded { transform: rotate(0deg); }
.tool-body { padding: 5px 5px; }
.tool-path-row { display: block; max-width: 100%; margin-bottom: 6px; overflow: hidden; color: var(--el-text-color-secondary); font-family: 'SF Mono', Monaco, Consolas, monospace; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.code-block-wrapper { position: relative; margin-bottom: 8px; }
.code-block-wrapper:last-child { margin-bottom: 0; }
.copy-btn { position: absolute; top: 6px; right: 6px; display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 4px; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); cursor: pointer; opacity: 0; transition: opacity 0.15s, color 0.15s; }
.code-block-wrapper:hover .copy-btn, .copy-btn:focus-visible { opacity: 1; }
.copy-btn:hover { color: var(--el-text-color-primary); }
.result-label { margin-bottom: 4px; color: var(--el-text-color-secondary); font-size: 12px; letter-spacing: 0.5px; text-transform: uppercase; }
.result-content { max-height: 200px; margin: 0; padding: 8px 12px; overflow: auto; border-radius: 4px; background: var(--el-fill-color); }
.result-content code { padding: 0; background: none; color: var(--el-text-color-regular); font-family: 'SF Mono', Monaco, Consolas, monospace; font-size: 12px; white-space: pre; }
.diff-footer-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-top: 2px; }
.exit-badge { flex-shrink: 0; padding: 3px 6px; border-radius: 3px; font-family: monospace; font-size: 12px; line-height: 1; white-space: nowrap; }
.exit-badge.ok { background: var(--el-color-success-light-9); color: var(--el-color-success); }
.exit-badge.fail { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.edit-summary { color: var(--el-text-color-secondary); font-family: 'SF Mono', Monaco, Consolas, monospace; font-size: 12px; white-space: pre-wrap; word-break: break-all; }
.expand-result-btn { padding: 0; border: 0; background: none; color: var(--el-color-primary); font-size: 12px; cursor: pointer; }
.expand-result-btn:hover { text-decoration: underline; }
.result-expand-row { margin-top: 2px; }
.result-view-switch { display: inline-flex; gap: 4px; margin-bottom: 8px; }
.view-switch-btn { padding: 2px 10px; border: 1px solid var(--el-border-color); border-radius: 4px; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); font-size: 12px; cursor: pointer; }
.view-switch-btn.active { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.image-preview { display: block; max-width: 120px; max-height: 90px; margin-bottom: 8px; border: 1px solid var(--el-border-color-lighter); border-radius: 4px; cursor: zoom-in; }
.image-preview :deep(img) { max-width: 120px; max-height: 90px; object-fit: contain; }
.image-loading { margin-bottom: 8px; color: var(--el-text-color-secondary); font-size: 12px; }
</style>
