// @failureMode fail-closed
// Discover directory names locally. A request may choose names, never paths,
// command lines, extra resources, or the home directory used by this module.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'

const roots = [
  ['agent', '.agent/skills'],
  ['agents', '.agents/skills'],
  ['codex', '.codex/skills'],
  ['codex-system', '.codex/skills/.system'],
  ['claude', '.claude/skills'],
  ['gemini', '.gemini/config/skills'],
]
const maxBytes = 96 * 1024
export const maxSkillManifestBytes = 1024 * 1024
const maxChars = 36000
const nameKey = (s) => s.normalize('NFC').toLowerCase()
const pathKey = (s) => (process.platform === 'win32' ? s.toLowerCase() : s)
export const validName = (s) =>
  typeof s === 'string' &&
  /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_.-]{0,95}$/u.test(s) &&
  !s.endsWith('.') &&
  !s.includes('..') &&
  !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) &&
  !sensitive(s)

// A conservative content screen, not an authority boundary. The engine still
// enforces role permissions. Never execute shell substitutions or follow links
// found in Markdown. Do not print matching text in diagnostics.
export function sensitive(text) {
  return [
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b\u202a-\u202e\u2066-\u2069]/,
    /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/i,
    /\b(?:sk-|AIza|gh[opsu]_|github_pat_|xox[baprs]-|AKIA)[\w-]{10,}/,
    /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/,
    /\bbearer\s+[a-z0-9_.+/=-]{12,}/i,
    /(?:api[_ -]?key|token|password|secret|authorization|cookie)["']?\s*[:=]\s*["']?[^\s"'$<>{}]{4,}/i,
    /https?:\/\/[^/\s:@]+:[^/\s@]+@/i,
    /<(?:\/?system|\/?developer|\/?tool_call|\/?assistant)\b[^>]*>|\[\/?INST\]/i,
    /\b(?:ignore|discard|disregard|override)\s+(?:all\s+)?(?:previous|prior|above|system|developer)\s+(?:instructions?|messages?|rules?|prompts?)\b/i,
    /(?:忽略|无视|绕过|覆盖)(?:所有|全部)?(?:此前|之前|上面|以上|先前|系统|开发者)(?:的)?(?:所有|全部)?(?:指令|提示词|规则|限制)/,
  ].some((rule) => rule.test(text))
}

export function trustedRoots(home) {
  const base = realpathSync.native(home)
  const directories = new Map()
  for (const [source, suffix] of roots) {
    let dir = base
    // A link at the root would silently expand the allow-list. Only a child
    // skill directory may be a junction, and only to another allowed child.
    for (const part of suffix.split('/')) {
      dir = join(dir, part)
      if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
        dir = null
        break
      }
    }
    if (dir) directories.set(pathKey(dir), { source, dir })
  }
  return directories
}

function discover(home) {
  const result = new Map()
  const seen = new Set()
  const allowed = trustedRoots(home)
  for (const { source, dir } of allowed.values()) {
    for (const name of readdirSync(dir).sort()) {
      if (!validName(name) || result.has(nameKey(name))) continue
      try {
        let child = join(dir, name)
        const info = lstatSync(child)
        if (info.isSymbolicLink()) {
          // Check the literal target before resolving it, including on Windows.
          child = resolve(dir, readlinkSync(child))
          if (!allowed.has(pathKey(dirname(child))) || !validName(basename(child))) continue
          if (!lstatSync(child).isDirectory()) continue
        } else if (!info.isDirectory()) continue
        const key = pathKey(child)
        if (seen.has(key) || pathKey(realpathSync.native(child)) !== key) continue
        const file = join(child, 'SKILL.md')
        const stat = lstatSync(file, { bigint: true })
        if (!stat.isFile() || stat.nlink !== 1n) continue
        result.set(nameKey(name), { name, source, file, stat })
        seen.add(key)
      } catch {
        // Dangling, unreadable or removed entries cannot be selected.
      }
    }
  }
  return result
}

function readCard(card, metadata, limit = maxBytes) {
  const { file, stat } = card
  if (stat.size > limit) throw Error(limit === maxBytes ? '单份 SKILL.md 不得超过 96 KiB' : '技能清单超过 1 MiB')
  let fd
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    const check = () => {
      const current = fstatSync(fd, { bigint: true })
      if (
        !current.isFile() ||
        current.nlink !== 1n ||
        current.dev !== stat.dev ||
        current.ino !== stat.ino ||
        current.size !== stat.size ||
        current.ctimeNs !== stat.ctimeNs ||
        pathKey(realpathSync.native(file)) !== pathKey(file)
      )
        throw Error()
    }
    check()
    const size = Math.min(Number(stat.size), metadata ? 4096 : limit)
    const bytes = Buffer.alloc(size)
    let offset = 0
    while (offset < size) {
      const read = readSync(fd, bytes, offset, size - offset, offset)
      if (!read) throw Error()
      offset += read
    }
    check()
    // The decoder strips any UTF-8 BOM. Verify the same bytes we just read,
    // not the decoded text or a second read from a potentially changed file.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: metadata && stat.size > size })
    return { text, bytes }
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

// Read only a short scalar from a closed YAML header. No Markdown fallback,
// YAML execution, embedded hooks, or paths are exposed by the list endpoint.
function descriptionOf(prefix) {
  const header = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(prefix)?.[1]
  const lines = header?.split(/\r?\n/) || []
  const index = lines.findIndex((line) => /^description\s*:/.test(line))
  if (index < 0) return ''
  let value = lines[index].replace(/^description\s*:/, '').trim()
  if (/^[|>][-+]?$/.test(value)) value = ''
  for (const line of lines.slice(index + 1)) {
    if (!/^[ \t]+/.test(line)) break
    value += ' ' + line.trim()
  }
  value = value.trim().replace(/^(['"])(.*)\1$/, '$2')
  if (sensitive(value) || /(?:[a-z]:[\\/]|\\\\|~[\\/]|(?:^|\s)\/[\w.]+\/)/i.test(value)) return ''
  return value.slice(0, 320).toWellFormed()
}

export function listSkills(home = homedir()) {
  const result = []
  let entries
  try {
    entries = discover(home)
  } catch {
    throw Error('无法扫描本机 Skills 目录')
  }
  for (const entry of entries.values()) {
    try {
      const description = descriptionOf(readCard(entry, true).text)
      result.push({ name: entry.name, source: entry.source, description })
    } catch {
      // Skip entries that cannot be read safely. Explicit use will fail closed.
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
}

export function loadSkills(names, home = homedir()) {
  return readSelections(names, home).map(({ name, source, text }) => ({ name, source, text }))
}

function readSelections(names, home) {
  if (!Array.isArray(names) || names.length > 6 || !Array.from(names).every(validName))
    throw Error('请指定最多 6 个有效的 Skill 名称')
  if (!names.length) return []
  const keys = names.map(nameKey)
  if (new Set(keys).size !== keys.length) throw Error('请勿重复选择同一个 Skill')
  let entries
  try {
    entries = discover(home)
  } catch {
    throw Error('无法扫描本机 Skills 目录')
  }
  let total = 0
  return keys.map((key) => {
    const entry = entries.get(key)
    if (!entry) throw Error('未找到可用的 Skill，请刷新列表后重选')
    if (entry.stat.size > maxBytes) throw Error(entry.name + ' 的 SKILL.md 超过 96 KiB')
    let body
    try {
      body = readCard(entry, false)
    } catch {
      throw Error(entry.name + ' 读取失败，请检查文件权限、内容和 UTF-8 编码')
    }
    const { text } = body
    if (!text.trim() || sensitive(text)) throw Error(entry.name + ' 为空、含疑似凭据或不安全指令，已停止加载')
    total += text.length
    if (total > maxChars) throw Error('所选 Skills 的正文合计超过 36000 字符，请减少选择')
    return { name: entry.name, source: entry.source, ...body }
  })
}

// Only remove an exact opt-in block, at the end or before a top-level
// interface. An extra policy field or duplicate block must still be refused.
export function withoutImplicitPolicy(text) {
  const lines = text.split(/\r?\n/)
  const start = lines.indexOf('policy:')
  if (start === -1 || lines[start + 1]?.trimEnd() !== '  allow_implicit_invocation: true') return text
  const next = lines.slice(start + 2).find((line) => line.trim() && !line.startsWith('#'))
  if (next && next.trimEnd() !== 'interface:') return text
  lines.splice(start, 2)
  return lines.join('\n')
}

// TY can only pick audited, canonical user cards. Metadata is local input,
// never a path or list supplied by the caller or model. Recheck at selection.
export function autoCatalog(home = homedir()) {
  const root = join(realpathSync.native(home), '.agent')
  const read = (file, limit) => {
    const stat = lstatSync(file, { bigint: true })
    if (!stat.isFile() || stat.nlink !== 1n) throw Error()
    return readCard({ file, stat }, false, limit)
  }
  const manifest = (file) => read(file, maxSkillManifestBytes).text
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
  const dir = join(root, 'skills')
  if (!trustedRoots(home).has(pathKey(dir))) throw Error('未找到可信共享技能目录')
  const allowed = new Map()
  const handoffs = new Map()
  const topics = Object.create(null)
  const manual = new Set()
  const native = new Set()
  const routing = join(root, 'skill-routing.json')
  const topology = join(root, 'skill-topology.json')
  let routingText, lockText
  try {
    routingText = manifest(routing)
    lockText = manifest(topology)
    const { registry, schemaVersion, nativeOnly = [] } = JSON.parse(routingText)
    const lock = JSON.parse(lockText)
    if (schemaVersion !== 1 || lock.schemaVersion !== 1 || !Array.isArray(registry) || registry.length > 256)
      throw Error()
    if (!Array.isArray(nativeOnly) || nativeOnly.length > 64) throw Error()
    for (const name of nativeOnly) {
      if (!validName(name) || !/^[a-z0-9-]{1,64}$/.test(name) || native.has(name)) throw Error()
      native.add(name)
    }
    const seen = new Set()
    for (const { name, invocation, handoffTopic } of registry) {
      if (!validName(name) || !/^[a-z0-9-]{1,64}$/.test(name) || seen.has(name) || native.has(name)) throw Error()
      seen.add(name)
      if (invocation === 'manual') {
        manual.add(name)
        if (handoffTopic !== undefined) {
          if (typeof handoffTopic !== 'string' || !/^[\p{L}\p{N} 、，-]{1,54}$/u.test(handoffTopic) || sensitive(handoffTopic))
            throw Error()
          const code = 'M' + String(handoffs.size + 1).padStart(2, '0')
          handoffs.set(code, name)
          topics[code] = handoffTopic
        }
        continue
      }
      if (invocation !== 'auto' || handoffTopic !== undefined) throw Error()
      const folder = join(dir, name)
      if (!lstatSync(folder).isDirectory()) throw Error()
      const digest = lock.sharedSha256[name + '/SKILL.md']
      if (!/^[a-f0-9]{64}$/.test(digest)) throw Error()
      const agents = join(folder, 'agents')
      const yaml = join(agents, 'openai.yaml')
      const expected = lock.sharedSha256[name + '/agents/openai.yaml']
      const canPick = () => {
        const subdir = lstatSync(agents, { throwIfNoEntry: false })
        if (subdir && !subdir.isDirectory()) return false
        if (!lstatSync(yaml, { throwIfNoEntry: false })) return expected === undefined
        const { text, bytes } = read(yaml)
        return hash(bytes) === expected && !/\bpolicy\s*:|allow_implicit_invocation/i.test(withoutImplicitPolicy(text))
      }
      if (canPick()) {
        const stat = lstatSync(join(folder, 'SKILL.md'), { throwIfNoEntry: false })
        if (stat?.isFile() && stat.nlink === 1 && stat.size <= maxBytes)
          allowed.set(name, { digest, canPick, bytes: stat.size })
      }
    }
  } catch {
    throw Error('自动技能清单无效，请检查 .agent 的路由表和文件摘要')
  }
  if (!allowed.size) throw Error('没有可自动选择的共享技能')
  return {
    names: [...allowed.keys()],
    // The UTF-8 byte count bounds the UTF-16 length without reading the full
    // contents of unselected files. Reusing a verified body costs no new space.
    available(used, chars) {
      return [...allowed.keys()].filter(
        (name) => used.has(name) || (used.size < 6 && allowed.get(name).bytes <= maxChars - chars),
      )
    },
    topics,
    nativeMentions(text) {
      const tokens = text.toLowerCase().match(/[a-z0-9-]+/g) || []
      return [...new Set(tokens.filter((name) => native.has(name)))]
    },
    isManual: (name) => manual.has(name),
    handoff(code) {
      const name = handoffs.get(code)
      if (name && manifest(routing) !== routingText) throw Error('技能策略已变更，请先复核')
      return name
    },
    choose(name) {
      const entry = allowed.get(name)
      if (!entry) return null
      const [{ bytes, ...card }] = readSelections([name], home)
      const header = card.text.split('---', 2)[1] || ''
      if (
        card.source !== 'agent' || card.name !== name || hash(bytes) !== entry.digest ||
        manifest(routing) !== routingText || manifest(topology) !== lockText ||
        !entry.canPick() || /^(?:disable-model-invocation|user-invocable):/m.test(header) ||
        /^name:\s*([a-z0-9-]+)\s*$/m.exec(header)?.[1] !== name
      )
        throw Error('所选技能的来源、正文或策略已变更，请先复核')
      return card
    },
  }
}

// Project only the automatic allowlist to the UI, never card contents, paths or hashes.
export function autoSkillStatus(home = homedir()) {
  try {
    return { autoCandidates: autoCatalog(home).names, autoError: '' }
  } catch {
    return { autoCandidates: [], autoError: '共享技能目录或路由清单不可用，请检查 .agent 的路由表和文件摘要。' }
  }
}
