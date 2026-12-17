/** 隐藏时暂停下一轮。跨日重建用同一信号释放计时器和可见性监听。 */
export function waitForPoll(signal: AbortSignal, ms = 0): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve()
    let timer: ReturnType<typeof setTimeout> | undefined
    function finish() {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    function check() {
      if (!document.hidden) finish()
    }
    signal.addEventListener('abort', finish)
    document.addEventListener('visibilitychange', check)
    if (ms) timer = setTimeout(check, ms)
    else check()
  })
}
