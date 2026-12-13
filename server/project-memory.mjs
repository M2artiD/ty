// @failureMode fail-closed
// Explicit human-edited Markdown. Never read this from prompts, snapshots or task history.
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync,
  renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { sanitizeBridgeText } from './bridge-privacy.mjs'

const maxChars = 12000
const hash = value => createHash('sha256').update(value).digest('hex')
const stat = path => lstatSync(path, { bigint: true, throwIfNoEntry: false })
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino
const windows = process.platform === 'win32'
class MemoryError extends Error {}

function validate(text) {
  if (typeof text !== 'string' || !text.isWellFormed() || text.length > maxChars)
    throw new MemoryError('项目记忆最多 12,000 个字符，请检查格式。')
  if (sanitizeBridgeText(text, maxChars) !== text.trim() ||
      /[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(text))
    throw new MemoryError('内容可能包含凭据、个人信息或隐藏字符，请移除后再试。')
  return text
}

function storage(cwd, home, create, teams) {
  if (![home, cwd].every(p => isAbsolute(p) && !/^[\\/]{2}/.test(p))) throw Error()
  const root = realpathSync.native(cwd)
  const base = realpathSync.native(home)
  if (base !== resolve(home) || !stat(root)?.isDirectory() || /^[\\/]{2}/.test(root)) throw Error()
  const project = hash(windows ? root.toLowerCase() : root)
  const dir = join(base, '.hiveflow', teams ? 'project-teams' : 'project-memory')
  for (const part of [relative(root, dir), relative(dir, root)]) {
    if (!isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)) throw Error()
  }
  for (const p of [join(base, '.hiveflow'), dir]) {
    if (!stat(p)) {
      if (!create) return { project }
      try { mkdirSync(p, { mode: 0o700 }) } catch (e) { if (e.code !== 'EEXIST') throw e }
    }
    const entry = stat(p)
    if (!entry?.isDirectory() || entry.isSymbolicLink() || realpathSync.native(p) !== p) throw Error()
    if (!windows && (entry.uid !== BigInt(process.getuid()) || entry.mode & (p === dir ? 0o077n : 0o022n)))
      throw Error()
  }
  const original = stat(dir)
  const check = () => {
    if (!same(original, stat(dir)) || realpathSync.native(dir) !== dir) throw Error()
  }
  return { project, check, file: join(dir, project + (teams ? '.json' : '.md')) }
}

function read({ file, check }, teams) {
  if (!file) return ''
  check()
  const info = stat(file)
  if (!info) return ''
  if (!info.isFile() || info.nlink !== 1n || info.size > BigInt(teams ? 1024 * 1024 : maxChars * 4) ||
      (!windows && (info.uid !== BigInt(process.getuid()) || info.mode & 0o077n))) throw Error()
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    function verify() {
      check()
      const current = fstatSync(fd, { bigint: true })
      if (!same(current, info) || !same(current, stat(file)) || current.nlink !== 1n ||
          current.ctimeNs !== info.ctimeNs || current.size !== info.size || realpathSync.native(file) !== file)
        throw Error()
    }
    verify()
    const data = Buffer.alloc(Number(info.size))
    for (let i = 0; i < data.length;) {
      const n = readSync(fd, data, i, data.length - i, i)
      if (!n) throw Error()
      i += n
    }
    verify()
    return (teams ? validateTeamText : validate)(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data))
  } finally { closeSync(fd) }
}

function validateTeamText(text) {
  if (typeof text !== 'string' || !text.isWellFormed() || Buffer.byteLength(text) > 1024 * 1024)
    throw new MemoryError('团队预设必须为不超过 1 MiB 的 JSON。')
  try { JSON.parse(text) } catch { throw new MemoryError('团队预设 JSON 格式无效。') }
  return text
}

function access(cwd, home, teams, command) {
  try {
    const save = command != null
    if (save && (typeof command.version !== 'string' || !/^[a-f0-9]{64}$/.test(command.version)))
      throw new MemoryError(teams ? '团队预设版本无效。' : '项目记忆请求无效。')
    const next = save ? (teams ? validateTeamText : validate)(command.text) : ''
    const folder = storage(cwd, home, save, teams)
    const snapshot = text => ({ text, version: hash((teams ? 'teams:' : '') + folder.project + '\n' + text) })
    if (!save) return snapshot(read(folder, teams))
    const lock = folder.file + '.lock'
    const tmp = folder.file + '.' + randomUUID() + '.pending'
    folder.check()
    try { mkdirSync(lock, { mode: 0o700 }) } catch (e) {
      if (e.code === 'EEXIST') throw new MemoryError('另一个窗口正在保存，稍后请重试。')
      throw e
    }
    let pending = false
    try {
      const previous = read(folder, teams)
      if (snapshot(previous).version !== command.version)
        throw new MemoryError(teams ? '团队预设已被其他窗口修改，请重新读取。' : '项目记忆已被其他窗口修改。请先复制草稿，再重新读取。')
      if (previous !== next) {
        folder.check()
        writeFileSync(tmp, next, { flag: 'wx', mode: 0o600, flush: true })
        pending = true
        folder.check()
        if (read(folder, teams) !== previous) throw new MemoryError('内容已更改，请先复制草稿，再重新读取。')
        renameSync(tmp, folder.file)
        pending = false
      }
      return snapshot(next)
    } finally {
      folder.check()
      try { if (pending) unlinkSync(tmp) } finally { rmdirSync(lock) }
    }
  } catch (e) {
    if (e instanceof MemoryError) throw e
    if (teams) throw Error('团队预设不可用，请检查本机存储目录、文件格式及权限。')
    throw Error('项目记忆不可用，请检查本机存储目录、文件格式及权限。')
  }
}

// Never accept a file name or namespace from a request. The GUI has already
// authenticated and checked the active workspace. Only the two fixed APIs below
// select the storage type. Neither registers data for automatic prompt injection.
export function projectMemory(cwd, command, home = homedir()) {
  const save = command?.action === 'memory-save'
  if ((!save && command?.action !== 'memory') ||
      Object.keys(command).sort().join() !== (save ? 'action,text,version' : 'action'))
    throw new MemoryError('项目记忆请求无效。')
  return access(cwd, home, false, save ? command : null)
}

// Callers must project to the application's team allowlist on both read and save.
// The store only checks JSON framing, bytes and optimistic version conflicts.
export function projectTeamStorage(cwd, home = homedir()) {
  return {
    read: () => access(cwd, home, true, null),
    save: (text, version) => access(cwd, home, true, { text, version }),
  }
}
