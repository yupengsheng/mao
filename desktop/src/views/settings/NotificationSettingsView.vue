<template>
  <div class="notification-settings-page">
    <header class="page-header">
      <div class="header-copy">
        <h1 class="page-title">消息通知</h1>
        <p class="page-desc">开启消息通知并配好渠道后，按下方场景开关推送；关闭总开关后全部不推送。</p>
      </div>
      <div class="header-actions">
        <el-switch
          v-model="form.enabled"
          :disabled="loading || saving"
          inline-prompt
          active-text="开"
          inactive-text="关"
          aria-label="任务完成通知"
        />
      </div>
    </header>

    <!-- 骨架加载态 -->
    <div v-if="loading" class="skeleton-list" aria-busy="true">
      <div class="skeleton-card">
        <div class="skeleton-line skeleton-line-sm" />
        <div class="skeleton-pill-row">
          <div class="skeleton-pill" />
          <div class="skeleton-pill" />
          <div class="skeleton-pill" />
        </div>
      </div>
      <div class="skeleton-card">
        <div class="skeleton-line skeleton-line-sm" />
        <div class="skeleton-line skeleton-line-lg" />
      </div>
    </div>

    <template v-else>
      <!-- 推送方式卡片 -->
      <div v-if="form.enabled" class="setting-card">
        <div class="setting-card-header">
          <span class="setting-card-title">推送方式</span>
        </div>
        <!-- pill tab 渠道选择器 -->
        <div class="channel-tabs" role="radiogroup" aria-label="推送渠道">
          <button
            v-for="opt in channelOptions"
            :key="opt.value"
            role="radio"
            :aria-checked="form.channel === opt.value"
            type="button"
            class="channel-tab"
            :class="{ 'is-active': form.channel === opt.value }"
            @click="selectChannel(opt.value as NotificationChannel)"
          >
            {{ opt.label }}
          </button>
        </div>

        <!-- Webhook 地址 -->
        <div v-if="form.channel && form.channel !== 'EMAIL'" class="webhook-row">
          <label class="field-label" for="notification-webhook">Webhook 地址</label>
          <el-input
            id="notification-webhook"
            v-model="form.webhookUrl"
            :type="showWebhook ? 'text' : 'password'"
            :placeholder="webhookPlaceholder"
            autocomplete="off"
            @input="webhookError = ''"
          >
            <template #suffix>
              <el-tooltip :content="showWebhook ? '隐藏地址' : '显示地址'" :show-after="300">
                <button class="input-icon-btn" type="button" @click="showWebhook = !showWebhook">
                  <el-icon><Hide v-if="showWebhook" /><View v-else /></el-icon>
                </button>
              </el-tooltip>
            </template>
          </el-input>
          <p v-if="webhookError" class="field-error">{{ webhookError }}</p>
          <p v-else-if="preference.webhookConfigured && !form.webhookUrl" class="configured-hint">
            <el-icon><CircleCheck /></el-icon>
            已配置 {{ preference.maskedWebhook }}
          </p>
        </div>

        <!-- 邮件渠道 -->
        <div v-else-if="form.channel === 'EMAIL'" class="webhook-row">
          <label class="field-label">收件邮箱</label>
          <p v-if="currentUserEmail" class="configured-hint">
            <el-icon><Message /></el-icon>
            将发送到：{{ currentUserEmail }}
          </p>
          <p v-else class="field-error">
            尚未填写邮箱，请先到
            <router-link to="/settings/profile" class="email-guide-link">个人资料</router-link>
            填写后再选择邮件通知。
          </p>
          <p class="field-desc email-channel-desc">
            通知邮件发送到个人资料中的邮箱；修改邮箱后自动生效，不会继续发往旧地址。
          </p>
        </div>

        <!-- 在线也推送 -->
        <div v-if="form.channel" class="online-push-row">
          <div class="online-push-info">
            <span class="online-push-label">客户端在线时也推送</span>
            <p class="field-desc">默认仅在桌面端离线时发送 Webhook 通知；开启后无论是否在线都会推送。</p>
          </div>
          <el-switch
            v-model="form.notifyWhenOnline"
            :disabled="saving"
            inline-prompt
            active-text="开"
            inactive-text="关"
            aria-label="客户端在线时也推送"
          />
        </div>
      </div>

      <!-- 操作按钮 -->
      <div class="page-actions">
        <button
          v-if="form.enabled"
          type="button"
          class="secondary-btn"
          :disabled="!canTest || testing || saving"
          @click="handleTest"
        >
          <el-icon><Connection /></el-icon>
          {{ testing ? '发送中…' : '发送测试通知' }}
        </button>
        <button
          type="button"
          class="primary-btn"
          :disabled="!canSave || saving || testing"
          @click="handleSave"
        >
          <el-icon><Check /></el-icon>
          {{ saving ? '保存中…' : '保存' }}
        </button>
      </div>
    </template>

    <!-- 站内收件箱 -->
    <section class="setting-card inbox-section">
      <div class="section-head">
        <div>
          <span class="setting-card-title">站内收件箱</span>
          <p class="field-desc">
            顶栏消息图标的未读徽标。关闭后对应事件不再写入收件箱，不影响上面的 IM / Webhook 推送。
          </p>
        </div>
        <el-switch
          v-if="isElectronClient()"
          v-model="inboxForm.systemNotifyEnabled"
          :loading="inboxSaving"
          inline-prompt
          active-text="开"
          inactive-text="关"
          aria-label="Electron 系统通知"
        />
      </div>

      <div class="inbox-kind-row">
        <span class="inbox-kind-label">系统通知</span>
        <span class="inbox-kind-hint">仅桌面客户端在窗口未聚焦时弹出；点击可直达关联任务</span>
      </div>

      <div class="inbox-kind-row">
        <span class="inbox-kind-label">任务完成通知</span>
        <el-switch
          v-model="inboxForm.taskCompletedEnabled"
          :loading="inboxSaving"
          inline-prompt
          active-text="开"
          inactive-text="关"
          aria-label="任务完成收件箱通知"
        />
      </div>
      <div class="inbox-kind-row">
        <span class="inbox-kind-label">提问待答通知</span>
        <el-switch
          v-model="inboxForm.questionPendingEnabled"
          :loading="inboxSaving"
          inline-prompt
          active-text="开"
          inactive-text="关"
          aria-label="提问待答收件箱通知"
        />
      </div>
      <div class="inbox-kind-row">
        <span class="inbox-kind-label">审批待办通知</span>
        <el-switch
          v-model="inboxForm.approvalPendingEnabled"
          :loading="inboxSaving"
          inline-prompt
          active-text="开"
          inactive-text="关"
          aria-label="审批待办收件箱通知"
        />
      </div>
      <div v-if="isElectronClient()" class="inbox-kind-row">
        <span class="inbox-kind-label">等待审批时闪烁任务栏</span>
        <el-switch
          v-model="approvalFlash"
          inline-prompt
          active-text="开"
          inactive-text="关"
          aria-label="等待审批时闪烁任务栏"
          @change="handleApprovalFlashChange"
        />
      </div>
      <p v-if="isElectronClient()" class="field-desc flash-hint">
        会话等待审批时任务栏图标持续闪烁，切回窗口即停；仅影响本机。
      </p>
      <div class="inbox-kind-row">
        <span class="inbox-kind-label">子代理完成通知</span>
        <el-switch
          v-model="inboxForm.subagentDoneEnabled"
          :loading="inboxSaving"
          inline-prompt
          active-text="开"
          inactive-text="关"
          aria-label="子代理完成收件箱通知"
        />
      </div>
      <div class="inbox-kind-row">
        <span class="inbox-kind-label">预算提醒通知</span>
        <el-switch
          v-model="inboxForm.budgetWarnEnabled"
          :loading="inboxSaving"
          inline-prompt
          active-text="开"
          inactive-text="关"
          aria-label="预算提醒收件箱通知"
        />
      </div>
      <div class="inbox-kind-row">
        <span class="inbox-kind-label">开放调用失败通知</span>
        <el-switch
          v-model="inboxForm.openApiCallFailedEnabled"
          :loading="inboxSaving"
          inline-prompt
          active-text="开"
          inactive-text="关"
          aria-label="开放调用失败收件箱通知"
        />
      </div>

      <div class="inbox-actions">
        <button
          class="secondary-btn"
          type="button"
          :disabled="inboxSaving || !inboxDirty"
          @click="handleSaveInboxPreference"
        >
          <el-icon><Check /></el-icon>
          {{ inboxSaving ? '保存中…' : '保存收件箱设置' }}
        </button>
      </div>
    </section>

    <!-- 每日运营摘要 -->
    <section class="setting-card digest-section">
      <div class="section-head">
        <div>
          <span class="setting-card-title">每日运营摘要</span>
          <p class="field-desc">
            每天在设定时间汇总昨天的任务成败、定时任务、哨兵触发、审批挂起与 Token
            成本，写入站内收件箱；配置了出站订阅时同步推送。
          </p>
        </div>
        <el-switch
          v-model="digestForm.enabled"
          :loading="digestSaving"
          :disabled="digestLoading"
          inline-prompt
          active-text="开"
          inactive-text="关"
          aria-label="每日运营摘要总开关"
          @change="handleDigestEnabledChange"
        />
      </div>

      <template v-if="digestForm.enabled">
        <div class="inbox-kind-row">
          <span class="inbox-kind-label">推送时间</span>
          <el-time-picker
            v-model="digestForm.pushTime"
            class="digest-time-picker"
            format="HH:mm"
            value-format="HH:mm"
            placeholder="09:30"
            :disabled="digestSaving || digestLoading"
            @change="handleDigestPushTimeChange"
          />
        </div>
        <div class="inbox-kind-row">
          <span class="inbox-kind-label">同时推送到出站订阅</span>
          <el-checkbox
            v-model="digestForm.outboundEnabled"
            :disabled="!hasOutboundSubscriptions || digestSaving || digestLoading"
            @change="handleDigestOutboundChange"
          />
        </div>
        <p v-if="!hasOutboundSubscriptions" class="field-desc digest-sub-hint">
          尚未配置出站订阅，摘要只会写入站内收件箱。请先在
          <router-link to="/settings/open-api" class="digest-link">开放接口</router-link>
          添加事件订阅后开启同步推送。
        </p>
        <p class="digest-status">{{ digestStatusText }}</p>
        <div class="inbox-actions">
          <button
            class="secondary-btn"
            type="button"
            :disabled="digestSending || digestLoading"
            @click="handleDigestSendNow"
          >
            <el-icon><Connection /></el-icon>
            {{ digestSending ? '发送中…' : '立即发送昨日摘要' }}
          </button>
        </div>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { Check, CircleCheck, Connection, Hide, Message, View } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import {
  getTaskNotificationPreference,
  saveTaskNotificationPreference,
  testTaskNotification,
  getInboxPreference as fetchInboxPreferenceApi,
  saveInboxPreference as saveInboxPreferenceApi,
  getDigestPreferences,
  saveDigestPreferences,
  sendDigestNow,
  listOutboundSubscriptions,
  type NotificationChannel,
  type TaskNotificationPreference,
  type InboxPreference,
  type YesterdayDigestStatus
} from '../../api'
import { isElectronClient } from '../../utils/platform'
import { isApprovalFlashEnabled, setApprovalFlashEnabled } from '../../utils/approvalFlashPreference'
import { useAuthStore } from '../../stores/auth'

const authStore = useAuthStore()

const channelOptions = [
  { label: '钉钉', value: 'DINGTALK' },
  { label: '飞书', value: 'FEISHU' },
  { label: '邮件', value: 'EMAIL' }
]

const loading = ref(true)
const saving = ref(false)
const testing = ref(false)
const showWebhook = ref(false)
const webhookError = ref('')
const savedChannel = ref<NotificationChannel | null>(null)
/** 已保存配置的快照：切走渠道后再切回时恢复「已配置」展示状态 */
const savedConfigured = ref(false)
const savedMaskedWebhook = ref<string | null>(null)
const preference = reactive<TaskNotificationPreference>({
  enabled: false,
  channel: null,
  webhookConfigured: false,
  maskedWebhook: null,
  notifyWhenOnline: false
})
const form = reactive<{
  enabled: boolean
  channel: NotificationChannel | null
  webhookUrl: string
  notifyWhenOnline: boolean
}>({
  enabled: false,
  channel: null,
  webhookUrl: '',
  notifyWhenOnline: false
})

const webhookPlaceholder = computed(() => {
  if (preference.webhookConfigured && form.channel === savedChannel.value) return '留空则保留已配置地址'
  return form.channel === 'DINGTALK'
    ? 'https://oapi.dingtalk.com/robot/send?access_token=...'
    : 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
})

/** 当前用户资料邮箱：邮件渠道的收件地址（后端保存时从用户表取，页面只做门禁与展示）。 */
const currentUserEmail = computed(() => (authStore.user?.email ?? '').trim())

const hasUsableWebhook = computed(() => {
  // EMAIL 分支旁路：可用性 = 资料邮箱非空，不要求 webhook 输入
  if (form.channel === 'EMAIL') return currentUserEmail.value.length > 0
  return form.webhookUrl.trim().length > 0
    || (preference.webhookConfigured && form.channel === savedChannel.value)
})

const canTest = computed(() => Boolean(form.channel && hasUsableWebhook.value))
const canSave = computed(() => !form.enabled || Boolean(form.channel && hasUsableWebhook.value))

// ─── 站内收件箱偏好（分区独立保存：不得并入受 canSave 门禁的整页保存） ───
const inboxSaving = ref(false)
const inboxSaved = reactive<InboxPreference>({
  taskCompletedEnabled: true,
  questionPendingEnabled: true,
  approvalPendingEnabled: true,
  subagentDoneEnabled: false,
  budgetWarnEnabled: true,
  openApiCallFailedEnabled: false,
  systemNotifyEnabled: true
})
const inboxForm = reactive<InboxPreference>({ ...inboxSaved })
const approvalFlash = ref(isApprovalFlashEnabled())

function handleApprovalFlashChange(value: string | number | boolean) {
  setApprovalFlashEnabled(Boolean(value))
}

const inboxDirty = computed(() => {
  return (Object.keys(inboxForm) as Array<keyof InboxPreference>).some(
    (key) => inboxForm[key] !== inboxSaved[key]
  )
})

async function loadInboxPreference() {
  try {
    const data = await fetchInboxPreferenceApi()
    Object.assign(inboxSaved, data)
    Object.assign(inboxForm, data)
  } catch {
    // 错误 toast 由 API 拦截器统一处理；保留默认值
  }
}

async function handleSaveInboxPreference() {
  if (!inboxDirty.value) return
  inboxSaving.value = true
  try {
    const saved = await saveInboxPreferenceApi({ ...inboxForm })
    Object.assign(inboxSaved, saved)
    Object.assign(inboxForm, saved)
    ElMessage.success('收件箱设置已保存')
  } catch {
    // 错误 toast 由 API 拦截器统一处理
  } finally {
    inboxSaving.value = false
  }
}

// 未保存的改动在离开页面前丢回去，避免下次进来看到脏表单
watch(
  () => inboxSaved,
  () => Object.assign(inboxForm, inboxSaved),
  { deep: true }
)

// ─── 每日运营摘要（分区独立：每个控件变更即 PATCH，无整卡保存按钮） ───
const digestLoading = ref(true)
const digestSaving = ref(false)
const digestSending = ref(false)
const hasOutboundSubscriptions = ref(false)
const digestSaved = reactive({
  enabled: true,
  pushTime: '09:30',
  outboundEnabled: true
})
const digestForm = reactive({ ...digestSaved })
const digestStatus = reactive<{ status: YesterdayDigestStatus; coveredDate: string }>({
  status: 'PENDING',
  coveredDate: ''
})

const digestStatusText = computed(() => {
  const short = digestStatus.coveredDate ? digestStatus.coveredDate.slice(5) : '--'
  switch (digestStatus.status) {
    case 'SENT':
      return `上一份摘要（${short}）：已发送`
    case 'QUIET':
      return `上一份摘要（${short}）：无事件未发送`
    default:
      return `上一份摘要（${short}）：待生成（今日 ${digestForm.pushTime} 推送）`
  }
})

async function loadDigestPreference() {
  digestLoading.value = true
  try {
    const pref = await getDigestPreferences()
    Object.assign(digestSaved, {
      enabled: pref.enabled,
      pushTime: pref.pushTime,
      outboundEnabled: pref.outboundEnabled
    })
    Object.assign(digestForm, digestSaved)
    digestStatus.status = pref.yesterdayStatus
    digestStatus.coveredDate = pref.yesterdayCoveredDate
  } catch {
    // 错误 toast 由 API 拦截器统一处理；保留默认值
  } finally {
    digestLoading.value = false
  }
  // 出站订阅列表单独加载：它只决定勾选框可用性，失败不应拖垮偏好加载
  try {
    const subscriptions = await listOutboundSubscriptions()
    hasOutboundSubscriptions.value = subscriptions.length > 0
  } catch {
    // 错误 toast 由 API 拦截器统一处理；按「无订阅」降级（勾选框禁用）
  }
}

async function patchDigest(patch: { enabled?: boolean; pushTime?: string; outboundEnabled?: boolean }) {
  digestSaving.value = true
  try {
    const saved = await saveDigestPreferences(patch)
    Object.assign(digestSaved, {
      enabled: saved.enabled,
      pushTime: saved.pushTime,
      outboundEnabled: saved.outboundEnabled
    })
    Object.assign(digestForm, digestSaved)
    ElMessage.success('摘要设置已保存')
  } catch {
    // 保存失败回滚到已保存值：el-switch / el-checkbox 的 v-model 已先行改动表单
    Object.assign(digestForm, digestSaved)
    // 错误 toast 由 API 拦截器统一处理
  } finally {
    digestSaving.value = false
  }
}

function handleDigestEnabledChange(value: string | number | boolean) {
  void patchDigest({ enabled: value === true })
}

async function handleDigestPushTimeChange(value: string | null) {
  // 清空选择器时 value 为 null：不视为合法输入，恢复上次保存值并提示
  if (typeof value !== 'string' || value === '') {
    digestForm.pushTime = digestSaved.pushTime
    ElMessage.warning('推送时间不能为空，已恢复上次保存的值')
    return
  }
  await patchDigest({ pushTime: value })
}

function handleDigestOutboundChange(value: string | number | boolean) {
  void patchDigest({ outboundEnabled: value === true })
}

async function handleDigestSendNow() {
  digestSending.value = true
  try {
    const result = await sendDigestNow()
    if (result.sent) {
      ElMessage.success(result.line ? `已写入收件箱：${result.line}` : '昨日摘要已写入收件箱')
    } else if (result.reason === 'QUIET') {
      ElMessage.info('昨日无事件，未生成摘要')
    } else {
      ElMessage.warning('总开关已关闭，未生成摘要')
    }
  } catch {
    // 错误 toast 由 API 拦截器统一处理
  } finally {
    digestSending.value = false
  }
}

function validateWebhook(): boolean {
  webhookError.value = ''
  // EMAIL 分支旁路：地址来自个人资料邮箱，无本地输入可校验
  if (form.channel === 'EMAIL') return true
  const value = form.webhookUrl.trim()
  if (!value) return hasUsableWebhook.value
  const valid = form.channel === 'DINGTALK'
    ? /^https:\/\/oapi\.dingtalk\.com\/robot\/send\?[^#]*access_token=[^&#]+(?:&[^#]*)?$/.test(value)
    : /^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[^/?#]+$/.test(value)
  if (!valid) webhookError.value = '地址与所选推送方式不匹配'
  return valid
}

function selectChannel(next: NotificationChannel) {
  form.channel = next
  form.webhookUrl = ''
  showWebhook.value = false
  webhookError.value = ''
  if (next !== savedChannel.value) {
    preference.webhookConfigured = false
    preference.maskedWebhook = null
  } else {
    // 切回已保存渠道：恢复快照，让「已配置地址」状态与占位提示回归
    preference.webhookConfigured = savedConfigured.value
    preference.maskedWebhook = savedMaskedWebhook.value
  }
}

async function loadPreference() {
  loading.value = true
  try {
    const data = await getTaskNotificationPreference()
    Object.assign(preference, data)
    form.enabled = data.enabled
    form.channel = data.channel
    form.webhookUrl = ''
    form.notifyWhenOnline = data.notifyWhenOnline
    savedChannel.value = data.channel
    savedConfigured.value = data.webhookConfigured
    savedMaskedWebhook.value = data.maskedWebhook
  } finally {
    loading.value = false
  }
}

async function handleTest() {
  if (!form.channel || !validateWebhook()) return
  testing.value = true
  try {
    await testTaskNotification({
      channel: form.channel,
      webhookUrl: form.webhookUrl.trim() || undefined
    })
    ElMessage.success('测试通知发送成功')
  } catch {
    // Error toast is handled by the shared API interceptor.
  } finally {
    testing.value = false
  }
}

async function handleSave() {
  if (form.enabled && !validateWebhook()) return
  saving.value = true
  try {
    const data = await saveTaskNotificationPreference({
      enabled: form.enabled,
      channel: form.channel,
      webhookUrl: form.webhookUrl.trim() || undefined,
      notifyWhenOnline: form.notifyWhenOnline
    })
    Object.assign(preference, data)
    savedChannel.value = data.channel
    savedConfigured.value = data.webhookConfigured
    savedMaskedWebhook.value = data.maskedWebhook
    form.channel = data.channel
    form.webhookUrl = ''
    form.notifyWhenOnline = data.notifyWhenOnline
    showWebhook.value = false
    ElMessage.success('通知设置已保存')
  } catch {
    // Error toast is handled by the shared API interceptor.
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  loadPreference()
  loadInboxPreference()
  loadDigestPreference()
})
</script>

<style scoped>
.notification-settings-page {
  width: min(680px, 100%);
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ── 页头 ── */
.page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 4px;
}

.header-copy { flex: 1; min-width: 0; }
.header-actions { flex-shrink: 0; padding-top: 2px; }

.page-title {
  margin: 0 0 6px;
  font-size: 20px;
  font-weight: 600;
  color: var(--aw-ink);
  line-height: 1.3;
  letter-spacing: 0;
}

.page-desc {
  margin: 0;
  font-size: 13px;
  color: var(--aw-ink-muted);
  line-height: 1.6;
}

/* ── 骨架加载态 ── */
.skeleton-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skeleton-card {
  padding: 16px;
  border: 1px solid var(--aw-divider-soft);
  border-radius: var(--aw-radius-md);
  background: var(--aw-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skeleton-line,
.skeleton-pill {
  background: var(--panel-hover);
  animation: notif-skeleton-pulse 1.5s ease-in-out infinite;
  border-radius: 4px;
}

.skeleton-line-sm { height: 12px; width: 100px; }
.skeleton-line-lg { height: 32px; width: 100%; border-radius: 6px; }

.skeleton-pill-row {
  display: flex;
  gap: 6px;
}

.skeleton-pill {
  height: 30px;
  width: 72px;
  border-radius: var(--aw-radius-pill);
}

@keyframes notif-skeleton-pulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .skeleton-line, .skeleton-pill { animation: none; }
}

/* ── 设置卡片 ── */
.setting-card {
  background: var(--aw-surface);
  border: 1px solid var(--aw-divider-soft);
  border-radius: var(--aw-radius-md);
  padding: 16px;
}

.setting-card-header {
  margin-bottom: 14px;
}

.setting-card-title {
  display: block;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--aw-ink);
}

/* ── 渠道选择 pill ── */
.channel-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  background: var(--panel-hover);
  border-radius: var(--aw-radius-pill);
  margin-bottom: 16px;
}

.channel-tab {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 14px;
  border: none;
  border-radius: var(--aw-radius-pill);
  background: transparent;
  color: var(--aw-ink-muted);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--aw-motion-fast) var(--aw-ease-standard),
    color var(--aw-motion-fast) var(--aw-ease-standard),
    box-shadow var(--aw-motion-fast) var(--aw-ease-standard);
}

.channel-tab:hover:not(.is-active) {
  color: var(--aw-ink);
  background: var(--panel-hover-strong);
}

.channel-tab.is-active {
  background: var(--aw-surface);
  color: var(--aw-ink);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
}

/* 与渠道绑定页同一套 pill：暗色下选中底必须比轨道更亮，否则看不出当前项 */
[data-theme="dark"] .channel-tabs {
  background: var(--panel-bg);
  box-shadow: inset 0 0 0 1px var(--aw-divider-soft);
}

[data-theme="dark"] .channel-tab.is-active {
  background: var(--aw-surface-hover);
  box-shadow: var(--aw-shadow-card);
}

/* ── Webhook 输入 ── */
.webhook-row {
  margin-bottom: 14px;
}

.webhook-row:last-child { margin-bottom: 0; }

.field-label {
  display: block;
  margin-bottom: 8px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--aw-ink-muted);
}

.webhook-row :deep(.el-input) {
  max-width: 540px;
}

.input-icon-btn {
  width: var(--aw-btn-height);
  height: var(--aw-btn-height);
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  color: var(--aw-ink-muted);
  cursor: pointer;
}

.input-icon-btn:hover { color: var(--aw-ink); }

.configured-hint,
.field-error {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.configured-hint { color: var(--aw-success); }
.field-error { color: var(--aw-danger); }

.email-guide-link { color: var(--aw-primary); text-decoration: none; }
.email-guide-link:hover { text-decoration: underline; }
.email-channel-desc { margin-top: 10px; }

.field-desc {
  margin: 0;
  font-size: 12px;
  color: var(--aw-ink-muted);
  line-height: 1.6;
}

/* ── 在线也推送 ── */
.online-push-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  padding-top: 14px;
  border-top: 1px solid var(--aw-divider-soft);
  margin-top: 14px;
}

.online-push-info { flex: 1; min-width: 0; }

.online-push-label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: var(--aw-ink);
  margin-bottom: 4px;
}

/* ── 操作按钮 ── */
.page-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.primary-btn,
.secondary-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border-radius: var(--aw-radius-sm);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background var(--aw-motion-fast) var(--aw-ease-standard),
    opacity var(--aw-motion-fast) var(--aw-ease-standard);
}

.primary-btn {
  border: none;
  background: var(--aw-primary);
  color: var(--aw-on-primary);
  box-shadow: 0 1px 2px rgba(var(--aw-accent-rgb), 0.22);
}

.primary-btn:hover:not(:disabled) { background: var(--aw-primary-focus); }

.secondary-btn {
  border: 1px solid var(--aw-hairline);
  background: var(--aw-surface);
  color: var(--aw-ink);
}

.secondary-btn:hover:not(:disabled) { background: var(--aw-surface-hover); }

.primary-btn:disabled,
.secondary-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* ── 分区（收件箱 / 摘要） ── */
.section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 4px;
}

.section-head .field-desc { margin-top: 4px; }

.inbox-kind-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 1px solid var(--aw-divider-soft);
}

.inbox-kind-label {
  font-size: 13px;
  color: var(--aw-ink);
}

.inbox-kind-hint {
  max-width: 280px;
  font-size: 11.5px;
  line-height: 1.5;
  text-align: right;
  color: var(--aw-ink-muted);
}

.flash-hint { margin-top: 8px; }

.inbox-actions {
  display: flex;
  justify-content: flex-end;
  padding-top: 14px;
}

.digest-time-picker {
  width: 120px;
}

.digest-sub-hint {
  margin-top: 10px;
}

.digest-link {
  color: var(--aw-primary);
  text-decoration: none;
}

.digest-link:hover {
  text-decoration: underline;
}

.digest-status {
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--aw-ink-muted);
}

@media (max-width: 640px) {
  .page-actions { flex-wrap: wrap; }
  .primary-btn, .secondary-btn { flex: 1 1 160px; }
}
</style>
