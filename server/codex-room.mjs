// @failureMode fail-closed
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { cancelProfileLogin, manageProfile } from './profiles.mjs'
import { codexAlias, registerCodexHomes } from './codex-homes.mjs'
import { pickWorkspace } from './workspace-native.mjs'
import { probeAccount } from './codex-rpc.mjs'

const fields = new Map([
  ['login', ['alias']],
  ['link', ['alias', 'client']],
  ['copy', ['alias', 'client']],
  ['probe', ['account']],
  ['probeAll', []],
  ['check', ['alias']],
  ['cancel', ['alias']],
  ['import', ['alias']],
  ['checkAll', []],
  ['save', ['team', 'brief']],
  ['meet', ['team', 'brief', 'topic']],
])

function roster(team, brief) {
  if (
    typeof brief !== 'boolean' ||
    !Array.isArray(team) ||
    ![2, 3].includes(team.length) ||
    !team.every((id) => typeof id === 'string' && /^codex(?:-[a-z0-9_\p{Script=Han}]{1,20})?$/u.test(id)) ||
    new Set(team).size !== team.length
  )
    throw Error('请选择两个或三个不同的 Codex 账号')
  return { team, brief }
}

export function validateRoomRequest(data, project, providers, demo) {
  const keys = fields.get(data?.action)
  if (
    !keys ||
    Object.keys(data).length !== keys.length + 2 ||
    !keys.every((k) => Object.hasOwn(data, k)) ||
    data.source !== project
  )
    throw Error('账号操作无效或当前工作区已切换')
  if (keys.includes('alias') && (typeof data.alias !== 'string' || !codexAlias.test(data.alias)))
    throw Error('账号别名无效')
  if (keys.includes('client') && (typeof data.client !== 'string' || !/^[0-9a-f]{64}$/.test(data.client)))
    throw Error('请在原窗口操作')
  if (keys.includes('account')) {
    const account = providers.get(data.account)
    if (!account || (account.id !== 'codex' && account.parent !== 'codex'))
      throw Error('请选择已有的 Codex 账号')
  }
  if (!keys.includes('team')) return
  roster(data.team, data.brief)
  for (const id of data.team) {
    const p = providers.get(id)
    if (!p || (id !== 'codex' && p.parent !== 'codex')) throw Error('请先添加相应的 Codex 账号')
    // After restart the actual login is rechecked by run() before any model dispatch.
    if (data.action === 'meet' && !demo && (!p.cmd || (p.parent && !['chatgpt', 'unknown'].includes(p.auth))))
      throw Error('参会账号尚未完成 ChatGPT 登录，请先检查账号')
  }
  if (
    data.action === 'meet' &&
    (typeof data.topic !== 'string' ||
      !data.topic.trim() ||
      data.topic.length > 32000 ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(data.topic))
  )
    throw Error('请填写有效议题，最多 32000 字符')
}

// No access tokens, task, script, write grant or project path is persisted.
function presetFile(project, create) {
  if (!/^[0-9a-f]{20}$/.test(project)) throw Error()
  let path = homedir()
  for (const part of ['.hiveflow', 'codex-teams']) {
    path = join(path, part)
    if (create) {
      try {
        mkdirSync(path, { mode: 0o700 })
      } catch (e) {
        if (e.code !== 'EEXIST') throw e
      }
    }
    const st = lstatSync(path)
    if (!st.isDirectory() || st.isSymbolicLink()) throw Error()
  }
  const file = join(path, project + '.json')
  const st = lstatSync(file, { throwIfNoEntry: false })
  if (st && (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > 4096)) throw Error()
  return file
}

export function readRoster(project) {
  try {
    const data = JSON.parse(readFileSync(presetFile(project, false), 'utf8'))
    return roster(data.team, data.brief)
  } catch {
    return null
  }
}
export function saveRoster(project, data) {
  const preset = roster(data.team, data.brief)
  try {
    const path = presetFile(project, true)
    const tmp = path + '.' + randomUUID()
    writeFileSync(tmp, JSON.stringify(preset), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, path)
    return preset
  } catch {
    throw Error('无法保存本项目的账号阵容，请检查本机存储目录')
  }
}

// Share only state changes and filtered account summaries. A login URL is
// scoped to one tab, one alias and one still-running authorization.
export function accountQueue(providers, changed, report, options = {}) {
  let current
  const health = new Map()
  function copy(alias, client) {
    if (
      !client ||
      current?.action !== 'link' ||
      current.alias !== alias ||
      current.client !== client ||
      !current.link ||
      current.link.expiresAt <= Date.now() ||
      current.cancelled ||
      providers.get('codex-' + alias.toLowerCase())?.auth !== 'login'
    )
      throw Error('链接已失效或不属于本窗口，请回到原窗口或重新生成')
    return current.link
  }
  function beginProbe(action, account) {
    const queue =
      action === 'probe'
        ? [providers.get(account)]
        : [...providers.values()].filter((p) => p.id === 'codex' || p.parent === 'codex')
    const item = (current = { action, controller: new AbortController(), cancelled: false })
    const signal = item.controller.signal
    item.done = (async () => {
      for (const provider of queue) {
        if (signal.aborted) break
        item.alias = provider.alias || 'codex'
        health.delete(provider.id)
        changed()
        let result
        try {
          result = await (options.probe || probeAccount)(provider, { signal })
        } catch {
          result = {
            state: 'unavailable',
            checkedAt: Date.now(),
            windows: [],
            credits: null,
            auth: null,
            plan: null,
          }
        }
        if (signal.aborted) break
        health.set(provider.id, result)
        if (provider.parent === 'codex') {
          if (result.state === 'signed-out') provider.auth = 'signed-out'
          else if (result.auth === 'chatgpt') provider.auth = 'chatgpt'
          else if (result.auth === 'apiKey') provider.auth = 'other'
        }
        changed()
      }
    })()
      .catch(() => report(Error('账号检测异常，请重试')))
      .finally(() => {
        current = null
        changed()
      })
    return { ok: true }
  }
  async function watch(alias, state) {
    let before
    while (state?.pending) {
      const auth = providers.get('codex-' + alias.toLowerCase())?.auth
      if (before !== auth) {
        before = auth
        // onUrl already published the active login and advanced the GUI
        // revision. A duplicate notification races the user's cancel/copy.
        if (auth !== 'login' || !current?.link) changed()
      }
      await sleep(160)
      state = await manageProfile(providers, { action: 'state' })
    }
  }
  const stop = () => {
    if (!current) return
    current.cancelled = true
    current.link = null
    current.controller?.abort()
    cancelProfileLogin(providers)
  }
  async function perform({ action, alias, client, account }, cwd) {
    if (action === 'copy') return copy(alias, client)
    if (action === 'cancel') {
      if (!current || current.alias !== alias) throw Error('该登录已结束，请刷新状态')
      stop()
      return { ok: true }
    }
    if (current) throw Error('请等待本次登录或检查完成')
    if (action === 'probe' || action === 'probeAll') return beginProbe(action, account)
    const batch = action === 'checkAll'
    const aliases = batch
      ? [...providers.values()].filter((p) => p.parent === 'codex').map((p) => p.alias)
      : [alias]
    if (!aliases.length) return { ok: true }
    const item = (current = { action, alias: aliases[0], client, cancelled: false })
    changed()
    let started = false
    try {
      if (action === 'import') {
        const path = await pickWorkspace(cwd)
        if (!path || item.cancelled) return { cancelled: true }
        registerCodexHomes(providers, [{ alias, path }])
      }
      const initial = batch || action === 'import' ? 'check' : action === 'link' ? 'login' : action
      const first = aliases.shift()
      const linkReady = action === 'link' ? Promise.withResolvers() : null
      const loginOptions = linkReady
        ? {
            ...options,
            onUrl(url, expiresAt) {
              if (item.cancelled || current !== item) return
              item.link = { url, expiresAt }
              changed()
              linkReady.resolve(true)
            },
            revokeUrl() {
              item.link = null
            },
          }
        : options
      // Await initial validation, not the user's browser round trip.
      let state
      try {
        state = await manageProfile(providers, { action: initial, alias: first }, loginOptions)
        health.delete('codex-' + first.toLowerCase())
      } catch (error) {
        if (!batch) throw error
        providers.get('codex-' + first.toLowerCase()).auth = 'failed'
      }
      started = true
      item.done = (async () => {
        await watch(first, state)
        for (const next of aliases) {
          if (item.cancelled) break
          item.alias = next
          health.delete('codex-' + next.toLowerCase())
          try {
            await watch(next, await manageProfile(providers, { action: 'check', alias: next }, options))
          } catch {
            providers.get('codex-' + next.toLowerCase()).auth = 'failed'
          }
        }
      })()
        .catch(report)
        .finally(() => {
          item.link = null
          linkReady?.resolve(false)
          current = null
          changed()
        })
      if (linkReady) {
        const ready = await linkReady.promise
        if (!ready) {
          const auth = providers.get('codex-' + first.toLowerCase())?.auth
          if (['chatgpt', 'other'].includes(auth)) throw Error('此别名已登录，请改用新别名')
          if (auth === 'busy') throw Error('登录回调端口忙，请结束其他登录后再试')
          throw Error('未能生成官方链接，请确认 Codex 版本或改用浏览器登录')
        }
        return copy(alias, client)
      }
      return { ok: true }
    } finally {
      if (!started) {
        current = null
        changed()
      }
    }
  }
  return {
    perform,
    stop,
    health(id) {
      return health.get(id)
    },
    get operation() {
      return current?.action || null
    },
    get done() {
      return current?.done || Promise.resolve()
    },
    get pending() {
      return current?.alias || null
    },
  }
}
