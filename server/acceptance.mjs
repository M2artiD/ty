// @failureMode fail-closed
// Opt-in npm verification shares this scope check with one-shot repairs. Pin
// the local directory and manifest, not the entire test suite. This is neither
// a sandbox for project scripts nor proof that the tests cover the task.
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

const remote = /^[\\/]{2}/
const maxSize = 1024n * 1024n
const identity = (stat) => [stat.dev, stat.ino, stat.birthtimeNs].join(':')
const canonical = (path) => process.platform === 'win32' ? path.toLowerCase() : path

// A null snapshot is always a refusal, never permission to take a new baseline.
// Use a bounded descriptor read, and compare the descriptor and path identities.
export function captureScope(cwd) {
  try {
    if (!isAbsolute(cwd) || remote.test(cwd)) return null
    const dir = realpathSync.native(cwd)
    if (remote.test(dir) || canonical(dir) !== canonical(resolve(cwd))) return null
    const before = lstatSync(dir, { bigint: true })
    if (!before.isDirectory() || !before.ino) return null
    const file = join(dir, 'package.json')
    const manifest = lstatSync(file, { bigint: true })
    if (!manifest.isFile() || manifest.nlink !== 1n || !manifest.ino || manifest.size < 1n ||
        manifest.size > maxSize || realpathSync.native(file) !== file) return null
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    let bytes
    try {
      const entry = fstatSync(fd, { bigint: true })
      if (!entry.isFile() || identity(entry) !== identity(manifest) || entry.size !== manifest.size) return null
      bytes = Buffer.alloc(Number(entry.size))
      let pos = 0
      while (pos < bytes.length) {
        const n = readSync(fd, bytes, pos, bytes.length - pos, pos)
        if (!n) return null
        pos += n
      }
      const after = fstatSync(fd, { bigint: true })
      if (after.mtimeNs !== entry.mtimeNs || after.size !== entry.size || after.nlink !== 1n) return null
    } finally {
      closeSync(fd)
    }
    if (identity(lstatSync(dir, { bigint: true })) !== identity(before) ||
        identity(lstatSync(file, { bigint: true })) !== identity(manifest)) return null
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    const command = data?.scripts?.test
    if (typeof command !== 'string' || !command.trim() || command.includes('\0')) return null
    return createHash('sha256').update(JSON.stringify([dir, identity(before), identity(manifest)])).update(bytes).digest('hex')
  } catch {
    return null
  }
}

// Only these verifier-owned summaries may survive the repair boundary. No
// dynamic error detail, child output or extra callback field is forwarded.
export const verificationIssues = Object.freeze({
  timeout: '验证超时，未取得结果',
  cleanup: '验证中断，未确认所有子进程已结束，请检查本机进程',
  abnormal: 'npm test 异常退出，未取得可判定的结果',
  unavailable: '缺少可信的验证工具或无法执行验证，未取得结果',
  scope: '验证期间项目或测试定义变化，结果无法确认',
  missing: '当前目录缺少可用的 package.json 测试脚本',
  cancelled: '已取消验证',
  invalidTimeout: '验证时限无效',
  unauthorized: '仅在明确授权的写入任务成功结束后验证',
})
const knownIssues = new Set(Object.values(verificationIssues))

const unknown = (message) => ({ kind: 'tests', state: 'unverified', code: null, message })

// Project output, exception messages, paths and arbitrary callback properties
// must never escape this report. Even a passing check is only an exit status.
function receipt(result) {
  if (result?.kind === 'tests') {
    const { state, code } = result
    if (state === 'unverified' && code === null) {
      const message = result.message
      if (knownIssues.has(message)) return unknown(message)
    }
    if (state === 'passed' && code === 0)
      return { kind: 'tests', state, code, message: 'npm test 退出码为 0，未评估测试覆盖范围' }
    // Shell timeout, command-not-found and signal-like statuses are ambiguous.
    if (state === 'failed' && Number.isSafeInteger(code) && code > 0 && code < 124)
      return { kind: 'tests', state, code, message: 'npm test 返回非零退出码，原因请在可信终端中核对' }
  }
  return unknown('未取得可确认的 npm test 结果')
}

export async function verifyWithRepair(options) {
  const { cwd, signal, verify, repair, eligible } = options
  const scope = Object.hasOwn(options, 'scope') ? options.scope : captureScope(cwd)
  const matches = () => typeof scope === 'string' && scope === captureScope(cwd)
  let attempts = 0, usage
  let initial = unknown('未运行首次检查')
  const finish = (state, result) => ({
    ...result, repair: { state, attempts, initial, ...(usage && { usage }) },
  })
  function stopped(result) {
    // Preserve the actionable cleanup warning even if cancellation or scope
    // drift also stops this run. The repair state still records why we stopped.
    const cleanup = result?.message === verificationIssues.cleanup ? result : null
    if (signal?.aborted) return finish('cancelled', cleanup ?? unknown('验收已取消，不再自动执行'))
    if (!matches()) return finish('scope-changed', cleanup ?? unknown('项目目录或测试配置不可确认，已停止自动执行'))
    return null
  }
  async function check() {
    try { return receipt(await verify()) } catch { return unknown('未能完成 npm test') }
  }
  let stop = stopped()
  if (stop) return stop
  initial = await check()
  stop = stopped(initial)
  if (stop) return stop
  if (initial.state === 'passed') return finish('not-needed', initial)
  if (initial.state !== 'failed' || typeof repair !== 'function' || typeof eligible !== 'function')
    return finish('skipped', initial)
  let allowed = false
  try { allowed = (await eligible()) === true } catch { /* unconfirmed budget */ }
  stop = stopped()
  if (stop) return stop
  if (!allowed) return finish('skipped', initial)
  attempts = 1
  try {
    const report = await repair()
    const total = report?.total
    if (total !== null && (!Number.isSafeInteger(total) || total < 0)) throw Error()
    usage = { total }
  } catch {
    return stopped() || finish('failed', unknown('一次修复未确认完成，未重新执行测试'))
  }
  stop = stopped()
  if (stop) return stop
  const result = await check()
  return stopped(result) || finish('rechecked', result)
}
