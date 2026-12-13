// @failureMode fail-closed
// An explicit local directory reference, never a copy of the credentials.
// Recheck filesystem identity and the auth file's metadata before each CLI launch.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join, parse, resolve, sep } from 'node:path'
import { resolveWorkspace } from './workspace-native.mjs'

export const codexAlias = /^(?!(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z0-9_\p{Script=Han}]{1,20}$/iu
const win = process.platform === 'win32'
const maxBytes = 512 * 1024
const info = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false })
const idFor = (alias) => 'codex-' + alias.toLowerCase()
const key = (path) => (win ? resolve(path).toLowerCase() : resolve(path))
const identity = (entry) => entry.dev + ':' + entry.ino

function absolute(path) {
  return (
    typeof path === 'string' &&
    path.length <= 4096 &&
    path.isWellFormed() &&
    isAbsolute(path) &&
    !/^[\\/]{2}|[\x00-\x1f\x7f-\x9f]/.test(path) &&
    (!win || (/^[a-z]:[\\/]/i.test(path) && !/[<>:"|?*]|[. ](?:[\\/]|$)/.test(path.slice(2))))
  )
}

export function defaultCodexHome(path, home = homedir()) {
  const target = key(path)
  return [home, join(home, '.codex'), process.env.CODEX_HOME].some((dir) => {
    if (!dir || /^[\\/]{2}/.test(dir)) return false
    if (target === key(dir)) return true
    try {
      return target === key(realpathSync.native(dir))
    } catch {
      return false
    }
  })
}

export function managedCodexAliases(home) {
  let path = join(home, '.hiveflow')
  for (const component of ['profiles', 'codex']) {
    path = join(path, component)
    const entry = info(path)
    if (!entry) return new Set()
    if (!entry.isDirectory()) throw Error('账号目录不可用，不能使用链接')
  }
  return new Set(readdirSync(path).map((alias) => idFor(alias)))
}

function inspect(path, home, drives = new Set()) {
  if (!absolute(path)) throw Error('请选择已登录的本机 Codex 目录，需使用绝对路径')
  const root = parse(path).root
  // Check the drive type before accessing a Windows mapped folder.
  if (win && !drives.has(root)) {
    resolveWorkspace(root, root)
    drives.add(root)
  }
  let current = root,
    entry
  for (const part of resolve(path).slice(root.length).split(sep)) {
    current = join(current, part)
    entry = info(current)
    if (!entry?.isDirectory() || entry.isSymbolicLink()) throw Error('账号目录不存在或含有链接')
  }
  const canonical = realpathSync.native(current)
  const managed = key(join(home, '.hiveflow', 'profiles'))
  if (
    key(canonical) !== key(current) ||
    canonical === root ||
    defaultCodexHome(canonical, home) ||
    key(canonical) === managed ||
    key(canonical).startsWith(managed + sep)
  )
    throw Error('不能登记默认、已托管或重定向的 Codex 目录')
  const auth = info(join(canonical, 'auth.json'))
  if (!auth?.isFile() || auth.nlink !== 1n || auth.size === 0n)
    throw Error('目录缺少独立的 Codex 登录文件，请先在该目录完成官方登录')
  return { path: canonical, directoryId: identity(entry) }
}

function registry(home, create) {
  const folder = join(home, '.hiveflow')
  if (!info(folder)) {
    if (!create) return null
    try {
      mkdirSync(folder, { mode: 0o700 })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  if (!info(folder)?.isDirectory()) throw Error('账号登记目录不可用，不能使用链接')
  return join(folder, 'codex-homes.json')
}

function read(file) {
  const before = file && info(file)
  if (!before) return []
  if (!before.isFile() || before.nlink !== 1n || before.size > maxBytes)
    throw Error('账号登记表不是有效的本机文件')
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    const after = fstatSync(fd, { bigint: true })
    if (
      !after.isFile() ||
      identity(before) !== identity(after) ||
      before.size !== after.size ||
      after.nlink !== 1n
    )
      throw Error()
    const data = JSON.parse(readFileSync(fd, 'utf8'))
    if (
      !data ||
      Object.keys(data).sort().join() !== 'entries,version' ||
      data.version !== 1 ||
      !Array.isArray(data.entries) ||
      data.entries.length > 256
    )
      throw Error()
    const names = new Set(),
      paths = new Set(),
      ids = new Set()
    for (const entry of data.entries) {
      if (
        !entry ||
        Object.keys(entry).sort().join() !== 'alias,directoryId,path' ||
        typeof entry.alias !== 'string' ||
        !codexAlias.test(entry.alias) ||
        !absolute(entry.path) ||
        typeof entry.directoryId !== 'string' ||
        !/^\d+:\d+$/.test(entry.directoryId) ||
        names.has(idFor(entry.alias)) ||
        paths.has(key(entry.path)) ||
        ids.has(entry.directoryId)
      )
        throw Error()
      names.add(idFor(entry.alias))
      paths.add(key(entry.path))
      ids.add(entry.directoryId)
    }
    return data.entries
  } catch {
    throw Error('账号登记表无效，已保留原文件')
  } finally {
    closeSync(fd)
  }
}

// New aliases are reserved across all local ty processes, including the
// official-login flow. Only clean up the lock created by this invocation.
export function withCodexRegistry(home, callback) {
  const file = registry(home, true)
  const lock = file + '.lock'
  try {
    writeFileSync(lock, '', { flag: 'wx', mode: 0o600 })
  } catch {
    throw Error('其他窗口正在登记账号或登记表不可写，请稍后重试')
  }
  const owned = info(lock)
  try {
    return callback(read(file), file)
  } finally {
    if (owned?.isFile() && registry(home, false) === file) {
      const now = info(lock)
      if (now?.isFile() && identity(owned) === identity(now)) unlinkSync(lock)
    }
  }
}

function account(codex, entry, home) {
  const { alias, path, directoryId } = entry
  return {
    ...codex,
    parent: 'codex',
    id: idFor(alias),
    name: 'Codex · ' + alias,
    alias,
    profile: path,
    auth: 'unknown',
    external: true,
    directoryId,
    registryHome: home,
  }
}

export function discoverCodexHomes(providers, home = homedir()) {
  const codex = providers.get('codex')
  if (!codex?.cmd) return
  let entries
  try {
    entries = read(registry(home, false))
  } catch {
    throw Error('无法读取 Codex 账号登记表，请检查用户目录下的 .hiveflow/codex-homes.json')
  }
  if (entries.some(({ alias }) => providers.has(idFor(alias)))) throw Error('存在重复的 Codex 账号别名')
  // Never touch an external directory just to display an unverified alias.
  for (const entry of entries) providers.set(idFor(entry.alias), account(codex, entry, home))
}

export function checkExternalCodexHome(provider) {
  try {
    const { alias, profile, registryHome: home, directoryId } = provider
    if (provider.id !== idFor(alias) || !home) throw Error()
    const entry = read(registry(home, false)).find((row) => row.alias === alias)
    if (
      !entry ||
      entry.path !== profile ||
      entry.directoryId !== directoryId ||
      inspect(profile, home).directoryId !== directoryId
    )
      throw Error()
  } catch {
    throw Error('已登记的 Codex 目录不可用或已变化，不会回退到默认账号')
  }
}

export function registerCodexHomes(providers, entries, { home = homedir() } = {}) {
  const codex = providers.get('codex')
  if (!codex?.cmd) throw Error('请先安装 Codex CLI 并重启服务')
  if (!Array.isArray(entries) || !entries.length || entries.length > 64)
    throw Error('请一次登记 1–64 个已登录的 Codex 目录')
  const drives = new Set()
  try {
    return withCodexRegistry(home, (saved, file) => {
      if (saved.length + entries.length > 256) throw Error('本机最多登记 256 个外部 Codex 目录')
      const pending = []
      const managed = managedCodexAliases(home)
      for (const entry of entries) {
        if (
          !entry ||
          Object.keys(entry).sort().join() !== 'alias,path' ||
          typeof entry.alias !== 'string' ||
          !codexAlias.test(entry.alias)
        )
          throw Error('请提供合法的账号别名和目录，别名限 1–20 位汉字、字母、数字和下划线')
        const { alias } = entry
        const id = idFor(alias)
        const rows = [...saved, ...pending]
        if (providers.has(id) || managed.has(id) || rows.some((row) => idFor(row.alias) === id))
          throw Error('Codex 账号别名重复，本次未登记')
        const value = inspect(entry.path, home, drives)
        if (rows.some((row) => key(row.path) === key(value.path) || row.directoryId === value.directoryId))
          throw Error('Codex 目录重复，本次未登记')
        pending.push({ alias, ...value })
      }
      const data = JSON.stringify({ version: 1, entries: [...saved, ...pending] })
      if (Buffer.byteLength(data) > maxBytes) throw Error('账号登记表过大')
      const tmp = file + '.' + randomUUID() + '.pending'
      writeFileSync(tmp, data, { flag: 'wx', mode: 0o600, flush: true })
      if (registry(home, false) !== file || JSON.stringify(read(file)) !== JSON.stringify(saved))
        throw Error('账号登记表已变化，请重新登记')
      renameSync(tmp, file)
      for (const entry of pending) providers.set(idFor(entry.alias), account(codex, entry, home))
      return pending.map(({ alias }) => idFor(alias))
    })
  } catch (error) {
    if (error.code) throw Error('无法登记本机 Codex 目录，请检查目录和权限')
    throw error
  }
}
