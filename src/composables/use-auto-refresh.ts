import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { useFundStore } from '@/modules/fund/fund-store'
import { useHoldingStore } from '@/modules/holding/holding-store'
import { useSettingsStore } from '@/modules/settings/settings-store'
import { beijingNow } from '@/shared/utils/date-format'
import { currentMinuteTick } from './use-clock-tick'
import dayjs from 'dayjs'

export function useAutoRefresh() {
  const funds = useFundStore()
  const holdings = useHoldingStore()
  const settings = useSettingsStore()
  const minute = currentMinuteTick()
  const label = ref('刷新')
  let timer: number | undefined
  let nextCheck = 0
  let due = Infinity
  let idle = '休市'
  let lastRecovery = 0

  function tick() {
    if (document.hidden || timer == null) return
    if (!settings.autoRefresh || !funds.fundCodes.length) {
      label.value = '刷新'
      return
    }
    if (funds.isLoading) return
    const now = Date.now()
    if (now >= nextCheck || now >= due || nextCheck - now > 60_000) {
      const plan = funds.refreshPlan(settings.refreshInterval)
      due = now + plan.delay
      // 整分钟重新检查开盘、午休及收盘边界，不产生额外网络请求。
      nextCheck = now + 60_000 - now % 60_000
      idle = plan.phase === 'lunch' ? '午休' : plan.phase === 'closed' ? '休市' : '刷新'
      if (plan.codes.length) {
        void funds.refreshAllValuations(false, plan.codes)
        return
      }
    }
    label.value = Number.isFinite(due) ? Math.ceil((due - now) / 1000) + 's' : idle
  }

  function reset() {
    nextCheck = 0
    tick()
  }
  function recover() {
    if (document.hidden || timer == null || !settings.autoRefresh) return
    funds.expireStaleRealtimeCache()
    funds.expireCrossDayValuations()
    reset()
    if (Date.now() - lastRecovery >= 60_000) {
      lastRecovery = Date.now()
      void holdings.recalibrateHoldingsFromNav().catch(() => {})
    }
  }
  function start() {
    if (timer != null) return
    timer = window.setInterval(tick, 1000)
    document.addEventListener('visibilitychange', recover)
    if (funds.lastBatch.finishedAt) recover()
  }
  function stop() {
    window.clearInterval(timer)
    timer = undefined
    document.removeEventListener('visibilitychange', recover)
  }
  watch(() => [settings.autoRefresh, settings.refreshInterval, funds.lastBatch.finishedAt, funds.fundCodes.join(',')], reset)
  onMounted(start)
  onActivated(start)
  onDeactivated(stop)
  onUnmounted(stop)

  const progressText = computed(() => funds.isLoading
    ? funds.progress.received + '/' + funds.progress.total : '')
  const lastRefresh = computed(() => {
    void minute.value
    const { finishedAt, received, total } = funds.lastBatch
    if (!finishedAt) return null
    const time = dayjs(finishedAt).utcOffset(8)
    const format = time.isSame(beijingNow(), 'day') ? 'HH:mm:ss' : 'MM-DD HH:mm'
    return {
      time: time.format(format),
      partial: received < total ? '获取 ' + received + '/' + total : '',
    }
  })
  return { label, progressText, lastRefresh }
}
