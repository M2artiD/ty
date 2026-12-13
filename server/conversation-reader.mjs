// @failureMode fail-closed
// Read-only local history. No path or native thread ID comes from the browser.
// Only the visible text of a matching project can leave this module.
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { opendir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, normalize, parse, resolve, sep } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { sanitizeBridgeText } from './bridge-privacy.mjs'
import { resolveWorkspace } from './workspace-native.mjs'

const windows = process.platform === 'win32'
const sources = ['codex', 'claude']
const digest = (parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)
const MiB = 1024 * 1024
const maxHead = MiB / 2
const maxTail = 8 * MiB
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\.jsonl$/i
const local = (s) =>
  typeof s === 'string' &&
  s.length <= 4096 &&
  isAbsolute(s) &&
  !/^[\\/]{2}|[\x00-\x1f\x7f]/.test(s) &&
  (!windows || (/^[a-z]:[\\/]/i.test(s) && !/[:"<>|?*]|[. ](?:[\\/]|$)/.test(s.slice(2))))
const stat = (path) => lstatSync(path, { bigint: true })
const sameFile = (a, b) =>
  a.dev === b.dev &&
  a.ino === b.ino &&
  a.nlink === 1n &&
  b.nlink === 1n &&
  b.isFile() &&
  a.size === b.size &&
  a.ctimeNs === b.ctimeNs

// Reject junctions and symlinks at every component, including profile roots.
// Resolve paths from trusted native configuration only, not from a log's cwd.
function directory(path) {
  if (!local(path)) throw Error()
  const full = resolve(path)
  let at = parse(full).root
  for (const name of full.slice(at.length).split(sep)) {
    at = join(at, name)
    if (!stat(at).isDirectory()) throw Error()
  }
  const real = realpathSync.native(full)
  if (real !== full && !(windows && real.toLowerCase() === full.toLowerCase())) throw Error()
  return real
}

function projectMatch(path, cwd) {
  if (!local(path) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path)) return false
  const normalized = normalize(path)
  if (resolve(normalized) === cwd) return true
  if (!windows || resolve(normalized).toLowerCase() !== cwd.toLowerCase()) return false
  try {
    return realpathSync.native(normalized) === cwd
  } catch {
    return false
  }
}

function roots(source, home, providers, explicitHome) {
  const dirs = new Map()
  const drives = new Set([parse(home).root.toUpperCase()])
  function add(raw, named = false, registered) {
    if (!local(raw) || dirs.size >= 32) return
    try {
      const drive = parse(raw).root.toUpperCase()
      if (windows && !drives.has(drive)) {
        resolveWorkspace(drive, drive)
        drives.add(drive)
      }
      const path = directory(raw)
      if (registered) {
        const data = stat(path)
        if (registered.registryHome !== home || registered.directoryId !== data.dev + ':' + data.ino) return
      }
      if (!dirs.has(path))
        dirs.set(path, {
          source,
          path,
          label: (source === 'codex' ? 'Codex' : 'Claude Code') + (named ? ' · 独立配置' : ''),
        })
    } catch {}
  }
  add(join(home, '.' + source))
  if (!explicitHome) add(process.env[source === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'])
  const managed = join(home, '.hiveflow', 'profiles', source)
  for (const p of providers?.values?.() || []) {
    if (dirs.size >= 32) break
    if (p.parent !== source || !p.profile) continue
    if (p.external && source === 'codex') add(p.profile, true, p)
    else if (
      typeof p.alias === 'string' &&
      /^[a-z0-9_\p{Script=Han}]{1,20}$/iu.test(p.alias) &&
      p.profile === join(managed, p.alias)
    )
      add(p.profile, true)
  }
  return [...dirs.values()]
}

function budget() {
  const deadline = Date.now() + 6000
  return {
    entries: 12000,
    files: 600,
    bytes: 48 * MiB,
    truncated: false,
    available() {
      if (this.entries > 0 && this.files > 0 && this.bytes > 0 && Date.now() < deadline) return true
      this.truncated = true
      return false
    },
  }
}

async function names(path, pattern, folder, scan) {
  const results = []
  if (!scan.available()) return results
  try {
    if (directory(path) !== path) return results
    const dir = await opendir(path)
    for await (const e of dir) {
      if (!scan.available()) break
      scan.entries--
      if ((folder ? e.isDirectory() : e.isFile()) && pattern.test(e.name)) results.push(e.name)
    }
  } catch {}
  return results.sort().reverse()
}

async function* recordings(root, cwd, scan) {
  if (root.source === 'claude') {
    const path = join(root.path, 'projects')
    // Different releases encode punctuation and non-Latin paths differently.
    // Folder keys can collide. Every message must still carry this exact cwd.
    const keys = [cwd.replace(/[^a-z0-9]/gi, '-'), cwd.replace(/[^\p{L}\p{N}]/gu, '-')]
    const folders = await names(path, /^[^\\/:\x00-\x1f]{1,255}$/u, true, scan)
    const likely = folders.filter((name) =>
      keys.some(
        (k) =>
          name === k ||
          (windows && name.toLowerCase() === k.toLowerCase()) ||
          (k.length > 200 && name.startsWith(k.slice(0, 200) + '-')),
      ),
    )
    for (const folder of likely) {
      const project = join(path, folder)
      for (const name of await names(project, uuid, false, scan)) yield join(project, name)
    }
    return
  }
  const start = join(root.path, 'sessions')
  async function* visit(path, depth) {
    const pattern = [/^\d{4}$/, /^(?:0[1-9]|1[0-2])$/, /^(?:0[1-9]|[12]\d|3[01])$/][depth]
    if (!pattern) {
      for (const file of await names(path, /^rollout-[a-z0-9_-]{1,180}\.jsonl$/i, false, scan))
        yield join(path, file)
      return
    }
    for (const part of await names(path, pattern, true, scan)) {
      if (!scan.available()) return
      yield* visit(join(path, part), depth + 1)
    }
  }
  yield* visit(start, 0)
}

function checkedRead(path, expected, read) {
  if (directory(dirname(path)) !== dirname(path) || realpathSync.native(path) !== path) throw Error()
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  function verify() {
    if (
      !sameFile(expected, fstatSync(fd, { bigint: true })) ||
      !sameFile(expected, stat(path)) ||
      realpathSync.native(path) !== path
    )
      throw Error()
  }
  try {
    verify()
    const result = read((offset, count) => {
      const buffer = Buffer.alloc(count)
      let n = 0
      while (n < count) {
        const size = readSync(fd, buffer, n, count - n, offset + n)
        if (!size) throw Error()
        n += size
      }
      return buffer
    })
    verify()
    return result
  } finally {
    closeSync(fd)
  }
}

function parseLine(bytes) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return null
  }
}

// Strict allowlisting matters more than reconstructing every version of a
// native transcript. Never stringify arbitrary input, reasoning or tool blocks.
function visibleText(content, role, kinds) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  if (kinds !== undefined && (!Array.isArray(kinds) || kinds.length !== content.length)) return ''
  return content
    .flatMap((block, index) => {
      if (kinds && role === 'user' && kinds[index] !== 'user.text') return []
      if (
        !block ||
        !['text', role === 'user' ? 'input_text' : 'output_text'].includes(block.type) ||
        typeof block.text !== 'string'
      )
        return []
      return [block.text]
    })
    .join('\n')
}
const hidden =
  /(?:^|\n)\s*(?:#\s*(?:AGENTS\.md instructions|Files mentioned by the user)|<(?:system[-_]?reminder|system|developer|environment_context|user_instructions|instructions|permissions|app-context|skills_instructions|skill|skill_context|local-command-[\w-]+|command-(?:message|name|args)|task-notification|teammate-message|user_message|turn_aborted|subagent_notification|environment_details|tool_result|agent_role|collaboration_mode|context_summary|image|file_attachment|ide_(?:selection|opened_file))\b|This session is being continued from a previous conversation|You are a newly spawned child agent)/i
const hiddenRole = (r) =>
  r.isMeta ||
  r.isSidechain ||
  r.isCompactSummary ||
  r.isSynthetic ||
  r.isApiErrorMessage ||
  r.toolUseResult !== undefined ||
  r.isVisible === false ||
  r.hidden ||
  r.synthetic

function collector(source, cwd, detail) {
  const messages = []
  let title = '',
    truncated = false,
    owner = false,
    chars = 0,
    previous = null
  function append(role, raw, time) {
    if (typeof raw !== 'string' || !raw.trim()) return
    if (role === 'user' && /^\s*# Files mentioned by the user:/i.test(raw)) {
      const match = /\n## My request:\s*([\s\S]+)/i.exec(raw)
      if (!match) return
      raw = match[1]
    }
    if (hidden.test(raw)) return
    const text = sanitizeBridgeText(raw, 6000)
    if (!text || (previous?.role === role && previous.text === text)) return
    if (raw.length > 6000) truncated = true
    const at = typeof time === 'string' ? Date.parse(time) : NaN
    previous = { role, text, at: Number.isFinite(at) ? at : 0 }
    if (role === 'user' && !title) title = sanitizeBridgeText(text.split('\n')[0], 90)
    if (!detail) return
    messages.push(previous)
    chars += text.length
    while (messages.length > 100 || chars > 48000) {
      chars -= messages.shift().text.length
      truncated = true
    }
  }
  function accept(r) {
    if (!r || hiddenRole(r)) return
    if (source === 'claude') {
      if (!['user', 'assistant'].includes(r.type)) return
      if (!projectMatch(r.cwd, cwd)) throw Error()
      owner = true
      if (!r.message || r.message.role !== r.type || hiddenRole(r.message)) return
      if (
        r.type === 'user' &&
        Array.isArray(r.message.content) &&
        r.message.content.some((b) => b?.type === 'tool_result')
      )
        return
      return append(r.type, visibleText(r.message.content, r.type), r.timestamp)
    }
    const p = r.payload
    if (!p || hiddenRole(p)) return
    if (r.type === 'session_meta' || r.type === 'turn_context') {
      if (
        r.type === 'session_meta' &&
        (!projectMatch(p.cwd, cwd) || p.source?.subagent || p.source?.sub_agent)
      )
        throw Error()
      if (p.cwd !== undefined && !projectMatch(p.cwd, cwd)) throw Error()
      if (r.type === 'session_meta') owner = true
      return
    }
    if (!owner) return
    if (r.type === 'response_item' && p.type === 'message') {
      const role = p.role
      if (
        !['user', 'assistant'].includes(role) ||
        (p.phase && p.phase !== 'final_answer') ||
        (p.status && p.status !== 'completed')
      )
        return
      const kinds = p.internal_chat_message_metadata_passthrough?.content_item_kinds
      return append(role, visibleText(p.content, role, kinds), r.timestamp)
    }
    if (r.type !== 'event_msg') return
    if (p.type === 'task_started') {
      previous = null
      return
    }
    if (p.type === 'user_message') append('user', p.message, r.timestamp)
    if (p.type === 'agent_message' && (!p.phase || p.phase === 'final_answer'))
      append('assistant', p.message, r.timestamp)
  }
  function consume(bytes, offset, end) {
    let at = offset ? bytes.indexOf(10) + 1 : 0
    if (offset && !at) {
      truncated = true
      return
    }
    while (at < bytes.length) {
      const newline = bytes.indexOf(10, at)
      if (newline < 0 && !end) break
      const next = newline < 0 ? bytes.length : newline
      if (next > at) {
        const record = next - at > maxHead ? null : parseLine(bytes.subarray(at, next))
        if (record) accept(record)
        else truncated = true
      }
      if (!detail && title) break
      at = next + 1
    }
  }
  return {
    consume,
    result: () => ({ owner, title, messages, truncated }),
  }
}

function readLog(source, cwd, expected, detail, scan, read) {
  const size = Number(expected.size)
  const dialogue = collector(source, cwd, detail)
  const headSize = Math.min(size, maxHead)
  let head = read(0, Math.min(size, 32768))
  scan.bytes -= head.length
  if (source === 'codex') {
    if (head.indexOf(10) < 0 && head.length < headSize) {
      scan.bytes -= headSize - head.length
      head = Buffer.concat([head, read(head.length, headSize - head.length)])
    }
    const eol = head.indexOf(10)
    const first = parseLine(eol < 0 ? head : head.subarray(0, eol))
    if (first?.type !== 'session_meta' || !projectMatch(first.payload?.cwd, cwd)) return null
  }
  if (head.length < headSize) {
    scan.bytes -= headSize - head.length
    head = Buffer.concat([head, read(head.length, headSize - head.length)])
  }
  dialogue.consume(head, 0, size === headSize)
  const partial = dialogue.result()
  if (!partial.owner) return null
  if ((detail || !partial.title) && size > headSize) {
    const offset = Math.max(0, size - (detail ? maxTail : maxHead))
    const tail = read(offset, size - offset)
    scan.bytes -= tail.length
    const recent = collector(source, cwd, detail)
    if (source === 'codex') recent.consume(head.subarray(0, head.indexOf(10)), 0, true)
    recent.consume(tail, offset, true)
    const result = recent.result()
    return { ...result, title: partial.title || result.title, truncated: result.truncated || offset > 0 }
  }
  return partial
}

async function conversations(cwd, opts, id) {
  const { source = 'all', limit = 50, providers } = opts
  if (![...sources, 'all'].includes(source) || !Number.isInteger(limit) || limit < 1 || limit > 100)
    throw Error('对话来源或数量无效')
  let home, project
  try {
    project = directory(cwd)
    home = directory(opts.home ?? homedir())
  } catch {
    throw Error('工作区或本机用户目录不可用')
  }
  const scan = budget()
  const items = []
  const groups = sources
    .filter((s) => source === 'all' || s === source)
    .flatMap((s) => roots(s, home, providers, opts.home !== undefined))
  const iterators = groups.map((root) => ({ root, stream: recordings(root, project, scan) }))
  // Round-robin directories so one busy vendor cannot exhaust the other.
  while (iterators.length && scan.available()) {
    const { root, stream } = iterators.shift()
    const result = await stream.next()
    if (result.done) continue
    iterators.push({ root, stream })
    const path = result.value
    scan.files--
    if (scan.files % 12 === 0) await setImmediate()
    try {
      const expected = stat(path)
      if (
        !expected.isFile() ||
        expected.nlink !== 1n ||
        !expected.size ||
        expected.size > BigInt(Number.MAX_SAFE_INTEGER)
      )
        continue
      const key = digest([project, root.source, path, String(expected.dev), String(expected.ino)])
      if (id && id !== key) continue
      const contents = checkedRead(path, expected, (read) =>
        readLog(root.source, project, expected, !!id, scan, read),
      )
      if (!contents?.owner || !(contents.title || contents.messages.length)) continue
      const item = {
        id: key,
        source: root.source,
        label: root.label,
        title: contents.title || '本地对话',
        updatedAt: Number(expected.mtimeMs),
      }
      if (id) return { ...item, messages: contents.messages, truncated: contents.truncated }
      items.push(item)
    } catch {
      // A concurrently appended or removed session may be retried by refreshing.
    }
  }
  if (id) throw Error('对话不存在、已变化，或不属于当前工作区，请刷新')
  items.sort((a, b) => b.updatedAt - a.updatedAt)
  return { items: items.slice(0, limit), truncated: scan.truncated || items.length > limit }
}
export const listConversations = (cwd, options = {}) => conversations(cwd, options)
export const readConversation = (cwd, id, options = {}) => {
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id))
    return Promise.reject(Error('请使用有效的对话编号'))
  return conversations(cwd, options, id)
}
