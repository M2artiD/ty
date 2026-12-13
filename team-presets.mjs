// @failureMode fail-closed
import { graph, modes, roles } from './workflow.mjs'

const maxTeams = 30
const roleIds = Object.keys(roles)
const keyOf = (name) => name.normalize('NFKC').trim().toLowerCase()
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const reserved = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b\u202a-\u202e\u2066-\u2069]/
const credentials = [
  /(?:sk-|AIza|gh[opsu]_|github_pat_|xox[baprs]-|AKIA)[\w-]{10,}/i,
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/i,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{5,}/,
  /\b(?:bearer|basic)\s+[\w.+/=-]{6,}/i,
  /(?:api[_ -]?key|token|password|secret|authorization|cookie|密码|密钥)["']?\s*[:=：]\s*\S/i,
  /https?:\/\/[^\s/]+@/i,
]
function field(value, max, pattern) {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    reserved.test(value) ||
    (pattern && !pattern.test(value))
  )
    throw Error('请检查预设名称、成员、模型或技能格式。')
  if (credentials.some((r) => r.test(value))) throw Error('配置中可能含有凭据，请移除后再保存。')
  return value
}
function skills(list = []) {
  if (!Array.isArray(list) || list.length > 6) throw Error('最多选择 6 个不同的技能。')
  return [
    ...new Set(
      list.map((n) => {
        if (typeof n !== 'string' || n.includes('..') || n.endsWith('.')) throw Error('技能名称无效。')
        return field(n, 96, /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_.-]*$/u)
      }),
    ),
  ]
}
export const rolePrompt = (value) => field(value ?? '', 2000)
export function member(n) {
  if (!record(n)) throw Error('成员配置不完整。')
  if (n.autoSkills !== undefined && typeof n.autoSkills !== 'boolean') throw Error('成员自动选技能设置无效。')
  return {
    ...(n.autoSkills !== undefined && { autoSkills: n.autoSkills }),
    provider: field(n.provider, 80, /^[a-z0-9][a-zA-Z0-9_\p{Script=Han}-]*$/u),
    model: field(n.model ?? '', 150, /^(?:[a-z0-9][a-z0-9_./:@+-]*)?$/i),
    task: rolePrompt(n.task),
    skills: skills(n.skills),
  }
}
// Project a fresh allowlist both on save and on read. Session objects may
// contain tasks, transcripts, grants, draft text, and provider internals.
function plan(source) {
  if (
    !record(source) ||
    !Object.hasOwn(modes, source.mode) ||
    typeof source.mode !== 'string' ||
    !record(source.config) ||
    !record(source.limits ?? {}) ||
    ['brief', 'review', 'extra', 'autoSkills'].some(
      (k) => source[k] !== undefined && typeof source[k] !== 'boolean',
    )
  )
    throw Error('预设配置格式无效。')
  const { mode, extra = false, review = false } = source
  const brief = mode === 'meeting' && source.brief === true
  if (brief && review) throw Error('轻量会议不能同时开启议程确认。')
  const config = Object.fromEntries(roleIds.map((id) => [id, member(source.config[id])]))
  const shared = skills(source.skills)
  const ids = graph(mode, extra, brief).flat()
  if (new Set([...shared, ...ids.flatMap((id) => config[id].skills)]).size > 6)
    throw Error('本轮技能总数超过 6 个。')
  const limits = {}
  for (const [key, max] of Object.entries({ maxCalls: 100, tokenBudget: 1_000_000_000, timeout: 3600 })) {
    const value = source.limits?.[key]
    if (value === undefined) continue
    if (!Number.isSafeInteger(value) || value < 1 || value > max) throw Error('请检查运行限制。')
    limits[key] = value
  }
  return {
    mode,
    extra,
    review,
    brief,
    config,
    skills: shared,
    autoSkills: source.autoSkills === true,
    limits,
  }
}
export function createPreset(name, session) {
  const label = field(name, 40, /^[^\r\n]+$/).trim()
  if (!label) throw Error('请先填写预设名称。')
  return { name: label, ...plan(session) }
}
export function selectable(provider) {
  return provider?.ready === true && !(provider.id === 'agy' && provider.strictH1)
}
export function missingAccounts(preset, providers) {
  return [...new Set(roleIds.map((k) => preset.config[k].provider))].filter(
    (id) => !providers.some((p) => p.id === id && selectable(p)),
  )
}
export function applyPreset(preset, providers) {
  const next = plan(preset)
  if (missingAccounts(next, providers).length) throw Error('原账号缺失或未就绪，请先到账号管理中核对。')
  return next
}
export function setAllAccounts(session, id, providers) {
  if (!providers.some((p) => p.id === id && selectable(p))) throw Error('请选择可用账号。')
  const config = Object.fromEntries(
    roleIds.map((role) => {
      const before = member(session.config[role])
      return [role, { ...before, provider: id, model: before.provider === id ? before.model : '' }]
    }),
  )
  return { config }
}

export function presetStore(storage, projectId) {
  if (typeof projectId !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(projectId)) throw Error('项目编号无效。')
  const key = 'ty:teams:1:' + projectId
  function list() {
    const raw = storage.getItem(key)
    if (raw === null) return []
    try {
      const rows = JSON.parse(raw)
      if (!Array.isArray(rows) || rows.length > maxTeams) throw Error()
      const items = rows.map((item) => createPreset(item.name, item))
      if (new Set(items.map((t) => keyOf(t.name))).size !== items.length) throw Error()
      return items
    } catch {
      throw Error('本项目的预设无法读取，原记录已保留。')
    }
  }
  function write(items) {
    try {
      storage.setItem(key, JSON.stringify(items))
    } catch {
      throw Error('无法保存预设，请检查浏览器本地存储空间。')
    }
    return items
  }
  function latest(entry) {
    const items = list()
    const index = items.findIndex((t) => t.name === entry.name)
    if (index < 0 || JSON.stringify(items[index]) !== JSON.stringify(entry))
      throw Error('预设已变化，请重新打开窗口后再试。')
    return { items, index }
  }
  return {
    list,
    importWorkflows(text) {
      const incoming = parseWorkflows(text)
      const existing = list()
      if (existing.length + incoming.length > maxTeams)
        throw Error('导入后超过本项目 30 个预设的上限，原记录已保留。')
      const used = new Set(existing.map((item) => keyOf(item.name)))
      if (incoming.some((item) => used.has(keyOf(item.name))))
        throw Error('本项目已存在同名预设，未导入任何工作流。')
      return write([...incoming, ...existing])
    },
    add(name, session) {
      const next = createPreset(name, session)
      const items = list()
      if (items.some((t) => keyOf(t.name) === keyOf(next.name)))
        throw Error('已存在同名预设，请使用其他名称。')
      if (items.length >= maxTeams) throw Error('每个项目最多保存 30 个预设。')
      return write([next, ...items])
    },
    apply(entry, providers) {
      const { items, index } = latest(entry)
      return applyPreset(items[index], providers)
    },
    remove(entry) {
      const { items, index } = latest(entry)
      items.splice(index, 1)
      return write(items)
    },
  }
}

// Exchange only the same declarative fields that an interactive preset can set.
// No execution, provider lookup, activation, grants or per-project IDs on import.
const maxWorkflowBytes = 1024 * 1024
const bundleFormat = 'ty-workflows'
const invalidBundle = () => Error('工作流文件格式无效，请检查版本、名称和配置。')

function boundedText(text) {
  if (typeof text !== 'string' || text.length > maxWorkflowBytes ||
      new TextEncoder().encode(text).byteLength > maxWorkflowBytes)
    throw Error('工作流文件必须是 1 MiB 以内的 JSON 文本。')
  return text
}
function allowKeys(value, fields) {
  if (!record(value) || Object.keys(value).some((key) => !fields.includes(key))) throw invalidBundle()
}
function normalizedWorkflows(rows, strict) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > maxTeams)
    throw Error('每次请选择 1 到 30 个工作流。')
  const names = new Set()
  return Array.from(rows, (row) => {
    if (!record(row)) throw invalidBundle()
    if (strict) {
      allowKeys(row, ['name', 'mode', 'extra', 'review', 'brief', 'config', 'skills', 'autoSkills', 'limits'])
      allowKeys(row.config, roleIds)
      for (const id of roleIds)
        allowKeys(row.config[id], ['autoSkills', 'provider', 'model', 'task', 'skills'])
      if (row.limits !== undefined) allowKeys(row.limits, ['maxCalls', 'tokenBudget', 'timeout'])
    }
    const preset = createPreset(row.name, row)
    const name = keyOf(preset.name)
    if (names.has(name)) throw Error('文件中存在同名工作流，未导入任何预设。')
    names.add(name)
    return preset
  })
}

export function exportWorkflows(presets) {
  const workflows = normalizedWorkflows(presets, false)
  return boundedText(JSON.stringify({ format: bundleFormat, version: 1, workflows }, null, 2) + '\n')
}

export function parseWorkflows(text) {
  boundedText(text)
  let bundle
  try {
    bundle = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw invalidBundle()
  }
  allowKeys(bundle, ['format', 'version', 'workflows'])
  if (bundle.format !== bundleFormat || bundle.version !== 1) throw invalidBundle()
  return normalizedWorkflows(bundle.workflows, true)
}
