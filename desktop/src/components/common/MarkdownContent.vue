<template>
  <!-- 必须保持单根。父组件 scoped 排版（MessageBubble 的 .assistant-text / .markdown-body、
       文件预览、网页工具卡、技能详情）只打在子组件唯一根元素上；一旦再拆成与查看器平级的
       两个根，data-v 标记挂不上，字号会掉回 body 的 17px，表格回到浏览器默认的居中加粗。
       查看器放在根内且 teleported：不占第二个根，fixed 层也不会被裁剪，点击不冒泡回正文。 -->
  <div :class="bodyClass" @click="onBodyClick">
    <!-- 首屏 html 仍空时，长回复的高亮要等一两秒，步骤摘要已经在上面，空白会被看成没有回复。
         已有旧帧时也保留提示，避免新内容完成前用户误以为旧文就是最终结果。
         短内容在阈值内渲完，计时器被清掉，不会闪一下。流式输出不走这里（已有流式指示）。 -->
    <div v-if="showRenderPending" class="md-render-pending" role="status" aria-live="polite">
      <span class="md-render-spinner" aria-hidden="true"></span>
      <span>正在渲染…</span>
    </div>
    <div ref="root" v-html="html"></div>
    <!-- teleported 必须显式：默认 false 原地渲染，fixed 定位会被 overflow/transform 祖先裁剪
         （ToolCallCard el-image preview-teleported 同口径）；hide-on-click-modal 显式开
         （element-plus 默认 false），全屏查看器点遮罩即退出是方案验收口径 -->
    <el-image-viewer
      v-if="previewUrl"
      :url-list="previewList"
      teleported
      hide-on-click-modal
      @close="closePreview"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { renderMarkdown } from '../../composables/useMarkdown'
import { insertMermaidDiagrams } from '../../utils/mermaid-renderer'
import { enhanceCodeBlocks, ensureCodeBlockDelegation } from '../../utils/codeBlockCollapse'
import { markZoomableImages, pickZoomImage } from '../../utils/markdownZoom'
import { useTheme } from '../../utils/theme'

const props = withDefaults(defineProps<{
  content: string
  bodyClass?: string
  /** 引用标记映射（回复引用溯源）：registry 序号 n → 展示序号 k。缺省时 [^n^] 按纯文本剥掉 */
  citeMap?: Record<number, number>
  /** 流式进行中：跳过 Mermaid 图渲染（占位保持代码块形态），流结束后渲染一次（技术方案 C2/C6） */
  streaming?: boolean
  /** 消息宿主专用：渲染完成后增强代码块（>30 行折叠 / 换行开关）。
   *  缺省 false——trace / 文件预览 / 技能页等其它宿主渲染产物保持不变 */
  codeBlockEnhance?: boolean
  /** 文件预览专用：把开头的 YAML front matter 剥离并渲染为元信息属性区。
   *  缺省 false——对话正文里的 `---` 可能只是分隔线，不能全局剥离 */
  frontmatterCard?: boolean
}>(), {
  bodyClass: 'markdown-body',
  codeBlockEnhance: false,
  frontmatterCard: false,
})

const { isDark } = useTheme()
const html = ref('')
const root = ref<HTMLElement | null>(null)
/** 慢渲染提示延迟：短内容通常一次微任务就渲完，立刻出转圈会闪一下 */
const RENDER_PENDING_DELAY_MS = 200
const showRenderPending = ref(false)
let pendingTimer: ReturnType<typeof setTimeout> | null = null
let isUnmounted = false
// 渲染代际序号：流式高频触发 + 异步 renderMarkdown（Monaco 高亮较慢），
// 慢的旧帧后到会覆盖新内容导致文本闪回，用代际丢弃过期渲染结果
let renderGen = 0

function clearPendingTimer() {
  if (pendingTimer != null) {
    clearTimeout(pendingTimer)
    pendingTimer = null
  }
}

function hideRenderPending() {
  showRenderPending.value = false
  clearPendingTimer()
}

onBeforeUnmount(() => {
  isUnmounted = true
  renderGen++
  hideRenderPending()
})

// 正文图片点击放大：url 在打开瞬间定格，v-html 重建不影响已开的 viewer
const previewUrl = ref('')
const previewList = computed(() => [previewUrl.value])

function onBodyClick(e: MouseEvent) {
  const img = pickZoomImage(e.target)
  if (!img) return
  previewUrl.value = img.currentSrc || img.src
}

function closePreview() {
  previewUrl.value = ''
}

watch(
  [() => props.content, isDark, () => props.citeMap, () => props.streaming, () => props.frontmatterCard],
  async ([content, , citeMap, streaming]) => {
    const gen = ++renderGen
    // 已有上一帧 html 时继续显示旧内容，但仍提示新帧在渲染，避免长回复期间出现旧文无提示。
    if (content && !streaming) {
      clearPendingTimer()
      if (!showRenderPending.value) {
        pendingTimer = setTimeout(() => {
          pendingTimer = null
          if (!isUnmounted && gen === renderGen) showRenderPending.value = true
        }, RENDER_PENDING_DELAY_MS)
      }
    } else {
      // 空内容和流式帧都不应留下上一轮的提示或定时器。
      hideRenderPending()
    }

    let next: string
    try {
      next = content
        ? await renderMarkdown(content, isDark.value, citeMap, { frontmatterCard: props.frontmatterCard })
        : ''
    } catch (error) {
      // 不把异常伪装成 HTML：记录错误并结束当前提示，避免 async watch 产生未处理拒绝。
      if (gen === renderGen && !isUnmounted) {
        hideRenderPending()
        console.error('[markdown] render failed:', error)
      }
      return
    }
    if (gen !== renderGen || isUnmounted) return
    html.value = next
    hideRenderPending()
    // renderMarkdown 为异步渲染（含代码块高亮），渲染完成后内容高度才最终确定。
    // 派发事件供外层（如会话恢复后的自动滚动）在高度变化后重新测量/滚动到底部。
    nextTick(() => {
      if (gen !== renderGen || isUnmounted) return
      window.dispatchEvent(new CustomEvent('mao:markdown-rendered'))
      // v-html 重建后占位需重新渲染；流式期间跳过，streaming 翻转（含 false→渲染完成）
      // 必触发本回调补渲染（C6：流结束时 content 可能不再变化，仅靠 content watch 会漏）。
      // 过期占位由 mermaid-renderer 的 isConnected/源码校验丢弃（C4）。
      if (!streaming && root.value) {
        insertMermaidDiagrams(root.value)
        // 正文可放大图片标记（点击层只认 md-img-zoom 类，utils/markdownZoom）；
        // 流式中跳过（半张图不预览），streaming 翻转必触发本回调补标记（C6 同源）
        markZoomableImages(root.value)
        // 消息宿主代码块增强（折叠 / 换行）：与 Mermaid 同位挂 !streaming 分支，
        // 过期帧在代际守卫处已 return，不会走到这里
        if (props.codeBlockEnhance) {
          enhanceCodeBlocks(root.value)
          ensureCodeBlockDelegation()
        }
      }
    })
  },
  { immediate: true },
)
</script>

<style scoped>
.md-render-pending {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  line-height: 1.5;
  color: var(--aw-ink-muted-48);
  font-size: var(--aw-text-caption);
}

.md-render-spinner {
  width: 14px;
  height: 14px;
  border: 2px solid var(--aw-hairline);
  border-top-color: var(--aw-primary);
  border-radius: 50%;
  animation: md-render-spin 0.8s linear infinite;
  flex-shrink: 0;
}

@keyframes md-render-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .md-render-spinner {
    animation: none;
  }
}
</style>
