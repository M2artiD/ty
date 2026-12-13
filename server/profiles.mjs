// @failureMode fail-closed
// The web client supplies an alias, never a binary, path, credential or OAuth
// URL. Codex owns credential storage. Link mode only hands the validated
// temporary authorization URL to the initiating in-memory operation.
import { spawn } from 'node:child_process'
import { lstatSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { resetHistoryRoute, status } from './services.mjs'
import { checkProfilePath, cliEnvironment, terminate } from './cli.mjs'
import { codexAlias, defaultCodexHome, managedCodexAliases, withCodexRegistry } from './codex-homes.mjs'
import { startBrowserLogin } from './codex-rpc.mjs'

const sessions = new WeakMap()

function profileFor(providers, alias, home, create) {
  if (typeof alias !== 'string' || !codexAlias.test(alias))
    throw Error('别名限 1–20 位汉字、字母、数字和下划线，不能是系统保留名称')
  const codex = providers.get('codex')
  if (!codex?.cmd) throw Error('请先安装 Codex CLI 并重启服务')
  const id = 'codex-' + alias.toLowerCase()
  const existing = providers.get(id)
  if (existing) {
    if (existing.parent === 'codex' && existing.external) {
      if (create) throw Error('已登记的外部目录只支持检查，不能覆盖登录')
      if (existing.registryHome !== home) throw Error('该账号不属于当前用户目录')
      return existing
    }
    if (
      existing.parent !== 'codex' ||
      existing.profile !== join(home, '.hiveflow', 'profiles', 'codex', existing.alias)
    )
      throw Error('该别名已被占用，请换一个名称')
    checkProfilePath(existing)
    return existing
  }
  if (!create) throw Error('未找到该 Codex 账号')
  try {
    return withCodexRegistry(home, (entries) => {
      if (
        entries.some((row) => row.alias.toLowerCase() === alias.toLowerCase()) ||
        managedCodexAliases(home).has(id)
      )
        throw Error()
      let dir = home
      for (const name of ['.hiveflow', 'profiles', 'codex']) {
        dir = join(dir, name)
        try {
          mkdirSync(dir, { mode: 0o700 })
        } catch (e) {
          if (e.code !== 'EEXIST') throw e
        }
        const entry = lstatSync(dir)
        if (!entry.isDirectory() || entry.isSymbolicLink()) throw Error()
      }
      // Exclusive creation refuses a pre-existing unregistered home.
      const profile = join(dir, alias)
      if (defaultCodexHome(profile, home)) throw Error()
      mkdirSync(profile, { mode: 0o700 })
      const item = {
        ...codex,
        id,
        alias,
        profile,
        parent: 'codex',
        name: 'Codex · ' + alias,
        auth: 'unknown',
      }
      checkProfilePath(item)
      providers.set(id, item)
      return item
    })
  } catch {
    throw Error('无法新建账号目录，请检查别名是否重复或目录不可用')
  }
}

// Classify only the CLI's status messages. Do not retain the raw output:
// it may contain part of an API key or a sensitive browser redirect URL.
function invoke(operation, checking, timeout) {
  const { item, controller } = operation
  checkProfilePath(item)
  const [exe, ...args] = item.cmd
  return new Promise((resolve) => {
    const child = spawn(exe, [...args, 'login', ...(checking ? ['status'] : [])], {
      env: cliEnvironment(item),
      cwd: item.profile,
      windowsHide: true,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: checking ? ['ignore', 'pipe', 'pipe'] : 'ignore',
    })
    let text = ''
    if (checking) {
      const capture = (chunk) => {
        if (text.length < 4096) text += chunk.toString('utf8').slice(0, 4096)
      }
      child.stdout.on('data', capture)
      child.stderr.on('data', capture)
    }
    const timer = setTimeout(() => controller.abort('timeout'), timeout)
    const stop = () => terminate(child)
    controller.signal.addEventListener('abort', stop, { once: true })
    child.on('error', () => {}) // The close handler below classifies launch failures as well.
    child.once('close', (code) => {
      clearTimeout(timer)
      controller.signal.removeEventListener('abort', stop)
      if (controller.signal.aborted) return resolve(controller.signal.reason)
      if (!checking) return resolve(code === 0 ? 'finished' : 'failed')
      if (code === 0 && /Logged in using ChatGPT\b/i.test(text)) return resolve('chatgpt')
      if (code === 0 && /Logged in using\b/i.test(text)) return resolve('other')
      if (code === 1 && /\bNot logged in\b/i.test(text)) return resolve('signed-out')
      resolve('failed')
    })
  })
}

// A listener on the callback port can be another login. Never ask Codex
// to replace it or cancel processes belonging to another application.
function portAvailable(port) {
  return new Promise((resolve) => {
    const probe = createServer((socket) => socket.destroy())
    probe.once('error', () => resolve(false))
    probe.listen({ port, host: '127.0.0.1', exclusive: true }, () => probe.close(() => resolve(true)))
  })
}

async function perform(
  op,
  {
    probeMs = 30000,
    loginMs = 300000,
    callbackPort = 1455,
    onUrl,
    revokeUrl,
    startLogin = startBrowserLogin,
  },
) {
  const { item, controller, action } = op
  const prior = await invoke(op, true, probeMs)
  if (controller.signal.aborted) return controller.signal.reason
  if (action === 'check' || prior !== 'signed-out') return prior
  if (!(await portAvailable(callbackPort))) return 'busy'
  if (controller.signal.aborted) return controller.signal.reason
  item.auth = 'login'
  resetHistoryRoute(item)
  let code
  if (onUrl) {
    const expiresAt = Date.now() + loginMs
    const timer = setTimeout(() => controller.abort('timeout'), loginMs)
    const startup = setTimeout(() => controller.abort('timeout'), Math.min(loginMs, 20000))
    try {
      const completed = await startLogin(item, {
        signal: controller.signal,
        onUrl: (url) => {
          clearTimeout(startup)
          if (!controller.signal.aborted) onUrl(url, expiresAt)
        },
      })
      code = completed ? 'finished' : 'failed'
    } finally {
      clearTimeout(startup)
      clearTimeout(timer)
      revokeUrl()
    }
  } else code = await invoke(op, false, loginMs)
  if (controller.signal.aborted) return controller.signal.reason
  item.auth = 'checking'
  const result = await invoke(op, true, probeMs)
  if (code !== 'finished' && result === 'signed-out') return 'failed'
  return result
}

export function cancelProfileLogin(providers) {
  sessions.get(providers)?.controller.abort('cancelled')
}

// Callers return immediately and poll state. A slow CLI cannot cause the
// client request to time out and start a second browser login.
export async function manageProfile(providers, data, options = {}) {
  if (!data || typeof data !== 'object' || Object.keys(data).some((k) => !['action', 'alias'].includes(k)))
    throw Error('无效的账号请求')
  const { action, alias } = data
  const current = sessions.get(providers)
  const state = () => ({ providers: status(providers), pending: sessions.get(providers)?.item.alias || null })
  if (action === 'state') return state()
  if (action === 'cancel') {
    if (!current || current.item.alias !== alias) throw Error('该登录已结束，请刷新状态')
    cancelProfileLogin(providers)
    return state()
  }
  if (!['login', 'check'].includes(action)) throw Error('不支持的账号操作')
  if (current) throw Error('已有账号正在检查或登录，请等待完成或取消')
  const item = profileFor(providers, alias, options.home || homedir(), action === 'login')
  if (action === 'login' && ['chatgpt', 'other'].includes(item.auth))
    throw Error('该别名已登录，不会覆盖已有账号。请使用新的别名。')
  const op = { item, controller: new AbortController(), action }
  item.auth = 'checking'
  sessions.set(providers, op)
  perform(op, options)
    .catch(() => 'failed')
    .then((result) => {
      item.auth = op.controller.signal.aborted ? op.controller.signal.reason : result
      sessions.delete(providers)
    })
  return state()
}
