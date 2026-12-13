// @failureMode fail-closed
import { fork } from 'node:child_process'
import { existsSync } from 'node:fs'
import { openGuiWindow } from './gui-state.mjs'

// Bare ty and the desktop shortcut give the terminal back after the listener
// is ready. Explicit --gui/--app keep the original two-way terminal session.
export function launchDesktop(args = [], open = openGuiWindow) {
  if (!existsSync(new URL('../dist/gui.html', import.meta.url)))
    throw Error('缺少图形界面，请在 ty 目录运行 npm run build')
  if (args.some((arg) => !['--new-window', '--demo', '--auto-skills', '--record-handoff'].includes(arg)))
    throw Error('独立窗口支持 --new-window、--demo、--auto-skills 和 --record-handoff，其他参数请配合 --app 使用')
  return new Promise((resolve, reject) => {
    const worker = fork(new URL('./desktop-worker.mjs', import.meta.url), args, {
      execArgv: [],
      cwd: process.cwd(),
      detached: true,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    const timer = setTimeout(() => fail('控制台启动超时，请运行 ty --app 查看详情'), 45000)
    let done = false
    function finish() {
      done = true
      clearTimeout(timer)
      if (worker.connected) worker.disconnect()
      worker.unref()
    }
    function fail(message) {
      if (done) return
      finish()
      if (worker.pid && worker.exitCode === null) worker.kill()
      reject(Error(message))
    }
    worker.once('error', () => fail('无法创建独立窗口进程'))
    worker.once('exit', () => fail('控制台未启动，请运行 ty --app 查看详情'))
    worker.once('message', (message) => {
      if (done) return
      if (message?.error === 'discovery')
        return fail('无法确认原窗口状态，请稍后重试或用 ty --new-window 打开独立会话')
      const url = message?.url
      if (typeof url !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(url))
        return fail('本机服务未能就绪，请运行 ty --app 查看详情')
      finish()
      process.stderr.write(message.reconnected === true
        ? '找到本项目原会话，沿用原地址，未重新提交任务。\n'
        : '已启动独立新会话。可用 ty tasks 查看本项目任务记录。\n')
      try {
        open(url, true)
      } catch {
        process.stderr.write('请在浏览器访问下方本机地址\n')
      }
      resolve(url)
    })
  })
}

// Auto-close applies only to detached windows. Wait through page refreshes,
// keep a running task alive, and give users time to reconnect to its result.
export function desktopLease({ first = 90000, reconnect = 30000, afterTask = 180000 } = {}) {
  let deadline
  function expire(now, connected, busy) {
    if (deadline === undefined) deadline = now + first
    // Closing the last page and completing a task can fall in the same
    // timer interval. Only a connected, idle window consumes result grace.
    if (busy) deadline = now + afterTask
    else if (connected) deadline = now + reconnect
    return !connected && !busy && now >= deadline
  }
  // Discovery does not mean that a browser actually opened or received
  // the result. It may extend a deadline, never shorten an existing one.
  expire.wake = (now) => { deadline = Math.max(deadline ?? now + first, now + reconnect) }
  return expire
}
