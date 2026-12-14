// @failureMode fail-closed
// Pure, shared compiler. Definitions are data: no code, paths, credentials,
// provider selection, tooling or write permissions can be imported from JSON.
export const advancedNames = Object.freeze({
  'swarm-plus': 'Swarm 2.0 · 动态蜂群',
  boost: 'Boost · 深度复核',
  'run-workflow': 'Workflow · 流程编排',
  teamwork: 'Teamwork · 长期协作',
})
export const isAdvanced = (mode) => typeof mode === 'string' && Object.hasOwn(advancedNames, mode)
export const commands = Object.keys(advancedNames).map((mode) => '/' + mode)
export const extraCommands = [...commands, '/swarm2']
export const advancedCommand = (text) =>
  extraCommands.includes(text.trim().split(/\s+/, 1)[0]) || /^\/swarm\s+--advanced(?:\s|$)/.test(text.trim())
export const isTaskLine = (line) =>
  !line.trim().startsWith('/') ||
  advancedCommand(line) ||
  /^\/(meeting|swarm|single|parallel)(?:\s|$)/.test(line.trim())
export const teamKey = (id) =>
  typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)
const object = (x) =>
  x && typeof x === 'object' && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype
function fields(x, keys, name) {
  if (!object(x) || Object.keys(x).some((k) => !keys.includes(k)))
    throw Error(name + '存在未知字段或格式不正确')
}
function number(v, min, max, label) {
  if (!Number.isSafeInteger(v) || v < min || v > max)
    throw Error(label + '应为 ' + min + ' 到 ' + max + ' 的整数')
  return v
}
function text(v, max, label) {
  if (
    typeof v !== 'string' ||
    !v.trim() ||
    !v.isWellFormed() ||
    v.length > max ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(v)
  )
    throw Error(label + '不能为空或超过 ' + max + ' 字符')
  return v.trim()
}
export const sampleFlow = () => ({
  version: 1,
  nodes: [
    { id: 'scope', role: 'plan', task: '梳理目标、边界和验收条件。' },
    { id: 'draft', role: 'build', needs: ['scope'], task: '形成可执行方案，说明依据。' },
    { id: 'risks', role: 'review', needs: ['scope'], task: '独立列出反例、风险与检查方法。' },
    {
      id: 'check',
      role: 'review',
      needs: ['draft', 'risks'],
      kind: 'gate',
      task: '评估方案是否覆盖主要风险。',
    },
    {
      id: 'improve',
      role: 'build',
      needs: ['draft', 'risks', 'check'],
      when: { node: 'check', verdict: 'revise' },
      task: '根据审查意见修订原方案，补齐证据和风险对策。',
      rounds: 2,
    },
    {
      id: 'final',
      role: 'final',
      needs: ['draft', 'risks', 'check', 'improve'],
      task: '优先采用通过复核的修订版，汇总为可交付成果。',
    },
  ],
})

function validateFlow(flow) {
  fields(flow, ['version', 'nodes'], '工作流')
  if (
    flow.version !== 1 ||
    !Array.isArray(flow.nodes) ||
    flow.nodes.length < 2 ||
    flow.nodes.length > 16 ||
    JSON.stringify(flow).length > 20000
  )
    throw Error('请选择版本 1 的工作流，包含 2–16 个节点，合计最多 20000 字符')
  const byId = new Map()
  for (const n of flow.nodes) {
    fields(n, ['id', 'task', 'role', 'needs', 'kind', 'when', 'rounds'], '节点')
    if (
      typeof n.id !== 'string' ||
      !/^[a-z][a-z0-9_-]{0,31}$/.test(n.id) ||
      Object.hasOwn(Object.prototype, n.id) ||
      byId.has(n.id)
    )
      throw Error('节点 ID 须唯一，使用小写字母开头的英文、数字、下划线或连字符')
    if (
      !['plan', 'build', 'review', 'extra', 'final'].includes(n.role) ||
      (n.id === 'final') !== (n.role === 'final')
    )
      throw Error(n.id + ' 的角色无效，只有 final 节点能使用 final 角色')
    const kind = n.kind === undefined ? 'text' : n.kind
    if (!['text', 'gate', 'json'].includes(kind)) throw Error(n.id + ' 仅支持 text、json 或 gate')
    const needs = n.needs === undefined ? [] : n.needs
    if (
      !Array.isArray(needs) ||
      new Set(needs).size !== needs.length ||
      needs.some((dep) => typeof dep !== 'string' || dep === n.id || dep === 'final')
    )
      throw Error(n.id + ' 的依赖无效')
    if (n.when !== undefined) {
      fields(n.when, ['node', 'verdict'], '分支条件')
      if (!needs.includes(n.when.node) || !['pass', 'revise'].includes(n.when.verdict))
        throw Error(n.id + ' 的分支条件必须引用直接依赖的判断节点')
    }
    if (n.rounds !== undefined && (kind === 'gate' || n.id === 'final'))
      throw Error('判断和交付节点不能启用复核循环')
    if (n.id === 'final' && (!needs.length || n.when || kind === 'gate'))
      throw Error('交付节点必须有依赖且无条件执行')
    const task = text(n.task, 1500, n.id + ' 的任务')
    if (
      /(?:-----BEGIN [^\n]*PRIVATE KEY|(?:sk-|gh[opsu]_|github_pat_|xox[baprs]-|AKIA)[\w-]{10,}|\b(?:bearer|basic)\s+[\w.+/=-]{8,}|(?:api[_ -]?key|password|secret|authorization|cookie|密钥|密码)["']?\s*[:=：]\s*\S)/i.test(
        task,
      )
    )
      throw Error(n.id + ' 的任务可能包含凭据，请移除后再使用')
    byId.set(n.id, {
      ...n,
      task,
      kind,
      needs,
      rounds: n.rounds === undefined ? 0 : number(n.rounds, 1, 4, '复核轮数'),
    })
  }
  if (!byId.has('final')) throw Error('必须包含唯一的 final 交付节点')
  for (const n of byId.values()) {
    if (n.needs.some((dep) => !byId.has(dep))) throw Error(n.id + ' 引用了不存在的依赖')
    if (n.when && byId.get(n.when.node).kind !== 'gate') throw Error('条件来源必须是 gate 判断节点')
  }
  const todo = new Set(byId.keys()),
    layers = []
  while (todo.size) {
    const wave = [...todo].map((id) => byId.get(id)).filter((n) => n.needs.every((dep) => !todo.has(dep)))
    if (!wave.length) throw Error('节点依赖形成环路。需要循环时请设置复核轮数')
    // Limit simultaneous model processes, even for broad user-supplied graphs.
    for (let i = 0; i < wave.length; i += 3) layers.push(wave.slice(i, i + 3))
    wave.forEach((n) => todo.delete(n.id))
  }
  const used = new Set()
  function visit(id) {
    if (used.has(id)) return
    used.add(id)
    byId.get(id).needs.forEach(visit)
  }
  visit('final')
  if (used.size !== byId.size) throw Error('有节点不能到达 final。请移除未使用的节点或设置依赖')
  return layers
}

const optionsByMode = {
  'swarm-plus': ['workers', 'tasks', 'exchange'],
  boost: ['rounds', 'focus'],
  'run-workflow': ['flow'],
  teamwork: ['workers', 'rounds', 'milestones', 'goals', 'pauseAfter', 'interval', 'resume', 'retry'],
}
export function parseAdvanced(line) {
  const value = line.trim().replace(/^\/swarm\s+--advanced(?=\s|$)/, '/swarm-plus')
  const command = value.split(/\s+/, 1)[0]
  const mode = command === '/swarm2' ? 'swarm-plus' : command.slice(1)
  if (!isAdvanced(mode)) return null
  let prompt = value.slice(command.length).trim()
  const options = {}
  if (prompt.startsWith('--config ')) {
    const body = prompt.slice(9)
    if (body.length > 60000) throw Error('高级任务过长')
    let parsed
    try {
      parsed = JSON.parse(body)
    } catch {
      throw Error('高级配置需要有效的 JSON')
    }
    fields(parsed, ['options', 'prompt'], '高级任务')
    if (typeof parsed.prompt !== 'string') throw Error('任务文字无效')
    fields(parsed.options, [...optionsByMode[mode], 'routes'], '高级选项')
    return { mode, options: parsed.options, prompt: parsed.prompt.trim() }
  }
  while (prompt.startsWith('--')) {
    if (/^--(?:\s|$)/.test(prompt)) {
      prompt = prompt.slice(2).trim()
      break
    }
    if (mode === 'swarm-plus' && /^--exchange(?:\s|$)/.test(prompt)) {
      options.exchange = true
      prompt = prompt.slice('--exchange'.length).trim()
      continue
    }
    if (mode === 'teamwork' && /^--retry-uncertain(?:\s|$)/.test(prompt)) {
      options.retry = true
      prompt = prompt.slice('--retry-uncertain'.length).trim()
      continue
    }
    const [, key, arg, rest] = /^--([a-z-]+)\s+(\S+)(?:\s+([\s\S]*))?$/.exec(prompt) || []
    const field = key === 'pause-after' ? 'pauseAfter' : key
    if (
      !optionsByMode[mode].includes(field) ||
      !arg ||
      ['goals', 'retry', 'exchange'].includes(field) ||
      Object.hasOwn(options, field)
    )
      throw Error('该高级指令的选项无效，输入 -- 后可直接填写任务')
    if (field === 'flow') {
      try {
        options.flow = JSON.parse(arg)
      } catch {
        throw Error('请使用单行 JSON，或在高级执行面板导入工作流')
      }
    } else options[field] = ['focus', 'resume'].includes(field) ? arg : /^\d+$/.test(arg) ? Number(arg) : NaN
    prompt = rest?.trim() || ''
  }
  return { mode, options, prompt }
}
export function advancedLine(mode, options, prompt) {
  if (!isAdvanced(mode)) throw Error('执行模式无效')
  return '/' + mode + ' --config ' + JSON.stringify({ options, prompt })
}

// Every possible call gets a unique slot. Model responses can fill or skip
// these slots, never introduce additional actors, edges, tools or permissions.
export function compileAdvanced(mode, raw = {}, extra = false) {
  if (!isAdvanced(mode)) throw Error('未知高级模式')
  fields(raw, [...optionsByMode[mode], 'routes'], '高级选项')
  const spec = { mode },
    stages = []
  const bounded = (k, fallback, a, b, name) => number(raw[k] === undefined ? fallback : raw[k], a, b, name)
  const slot = (id, role, label, fields = {}) => ({ id, role, label, ...fields })
  const one = (...args) => stages.push([slot(...args)])
  if (mode === 'swarm-plus' || mode === 'teamwork')
    spec.workers = bounded('workers', extra ? 3 : 2, 2, 3, '并发成员数')
  const lanes = ['build', 'review', 'extra'].slice(0, spec.workers)
  if (mode === 'swarm-plus') {
    spec.tasks = bounded('tasks', Math.max(4, spec.workers), spec.workers, 9, '子任务上限')
    if (raw.exchange !== undefined && typeof raw.exchange !== 'boolean') throw Error('留言互答必须使用开关')
    spec.exchange = raw.exchange === true
    one('plan', 'plan', '协调员 · 拆分')
    for (let i = 0; i < spec.tasks; i += lanes.length)
      stages.push(
        lanes
          .slice(0, spec.tasks - i)
          .map((role, j) => slot('worker' + (i + j + 1), role, '执行席 ' + (i + j + 1))),
      )
    if (spec.exchange)
      stages.push(lanes.map((role, i) => slot('exchange' + (i + 1), role, '留言互答 · 席位 ' + (i + 1))))
    one('verify', 'review', '独立核验')
  }
  if (mode === 'boost') {
    spec.rounds = bounded('rounds', 3, 1, 8, '复核轮数')
    spec.focus = raw.focus === undefined ? 'auto' : raw.focus
    if (!['auto', 'code', 'research'].includes(spec.focus)) throw Error('方向须为 auto、code 或 research')
    for (let i = 1; i <= spec.rounds; i++) {
      one('draft' + i, 'build', (i === 1 ? '初稿' : '修订') + ' · 第 ' + i + ' 轮')
      one('critic' + i, 'review', '反例审查 · 第 ' + i + ' 轮')
      one('verify' + i, 'plan', '独立核验 · 第 ' + i + ' 轮')
    }
  }
  if (mode === 'run-workflow') {
    spec.flow = raw.flow === undefined ? sampleFlow() : raw.flow
    spec.layers = validateFlow(spec.flow)
    for (const wave of spec.layers) {
      for (let i = 1; i <= Math.max(1, ...wave.map((n) => n.rounds)); i++) {
        const active = wave.filter((n) => (!n.rounds ? i === 1 : i <= n.rounds))
        const work = active.map((n) =>
          slot(
            n.id === 'final' ? 'final' : 'step_' + n.id + '_' + i,
            n.role,
            n.id + (n.rounds ? ' · 第 ' + i + ' 轮' : ''),
            { key: n.id, iteration: i, kind: n.kind },
          ),
        )
        stages.push(work)
        const checks = active
          .filter((n) => n.rounds)
          .map((n) =>
            slot('check_' + n.id + '_' + i, 'review', n.id + ' · 核验 ' + i, {
              key: n.id,
              iteration: i,
              kind: 'gate',
            }),
          )
        if (checks.length) stages.push(checks)
      }
    }
  }
  if (mode === 'teamwork') {
    if (raw.resume !== undefined && !teamKey(raw.resume)) throw Error('接续需要有效的团队编号')
    if (raw.goals !== undefined) {
      if (!Array.isArray(raw.goals)) throw Error('里程碑必须是列表')
      spec.goals = raw.goals.map((g) => text(g, 350, '里程碑'))
    }
    spec.milestones = bounded('milestones', spec.goals?.length ?? 3, 1, 8, '里程碑数')
    if (spec.goals && spec.goals.length !== spec.milestones) throw Error('里程碑数量不符')
    spec.rounds = bounded('rounds', 2, 1, 4, '每阶段最大轮数')
    spec.pauseAfter = bounded('pauseAfter', 0, 0, 8, '自动暂停间隔')
    spec.interval = bounded('interval', 0, 0, 86400, '里程碑间隔秒数')
    one('plan', 'plan', 'Sentinel · 目标与里程碑')
    for (let i = 1; i <= spec.milestones; i++) {
      one('manager' + i, 'plan', '里程碑 ' + i + ' · 项目经理', { milestone: i })
      for (let r = 1; r <= spec.rounds; r++) {
        const key = 'm' + i + 'r' + r + '_'
        const label = 'M' + i + ' · 第 ' + r + ' 轮 · '
        stages.push(
          lanes.map((role, j) => slot(key + 'w' + j, role, label + '执行 ' + (j + 1), { milestone: i })),
        )
        stages.push(
          ['review', 'plan', 'final'].map((role, j) =>
            slot(key + 'v' + j, role, label + ['Critic', 'Challenger', 'Auditor'][j], { milestone: i }),
          ),
        )
      }
    }
  }
  if (mode !== 'run-workflow') one('final', 'final', '整合与交付')
  const slots = stages.flat()
  if (slots.length > 100) throw Error('预计调用超过 100 项，请减少里程碑、轮数或节点')
  const roles = [...new Set(slots.map((n) => n.role))]
  if (raw.routes !== undefined) {
    fields(raw.routes, roles, '账号路由')
    for (const name of Object.values(raw.routes))
      if (typeof name !== 'string' || !/^[a-zA-Z0-9_\p{Script=Han}-]{1,64}$/u.test(name))
        throw Error('账号别名无效')
  }
  return { spec, stages, roles, calls: slots.length, routes: raw.routes || {} }
}

export function advancedPreview(plan, state) {
  const participants = plan.roles.map((role) => {
    const assigned = state.config[role]
    const id = plan.routes?.[role] || assigned.provider
    const provider = state.providers.find((p) => p.id === id)
    const model = (assigned.provider === id && assigned.model) || provider?.model || ''
    const pick =
      !!state.autoSkills && !state.skills?.length && assigned.autoSkills !== false && !assigned.skills?.length
    return { role, id, model, pick }
  })
  const picks = participants.filter((row) => row.pick).length
  return { participants, picks, calls: plan.calls + picks }
}
