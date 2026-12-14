// @failureMode fail-closed
// The browser preview and the server share this graph. An array is one parallel stage.
import { advancedNames } from './server/advanced-plan.mjs'
export const modes = { swarm: '蜂群协作', meeting: 'Agent 会议', parallel: '并行对比', single: '单独对话' }
export const modeNames = { ...modes, ...advancedNames }
export const roles = {
  plan: {
    name: '规划师',
    color: 'purple',
    task: '拆解目标，说明关键约束、实施路径和验收标准。给后续成员一份精炼的计划。',
  },
  build: {
    name: '执行者',
    color: 'orange',
    task: '根据规划独立给出具体实现或可直接使用的草稿。编程任务请给出关键代码、文件位置与测试方式。',
  },
  review: {
    name: '审查员',
    color: 'green',
    task: '独立审查需求和计划，寻找反例、遗漏与风险，提出可验证的改进。你没有看到并行成员的答案。',
  },
  extra: { name: '探索者', color: 'pink', task: '从不同角度提出备选方案，指出何时应当选用它，说明代价。' },
  final: {
    name: '整合者',
    color: 'blue',
    task: '比较各成员的意见，纠正冲突，完成用户任务。直接交付能使用的最终结果，标明尚未验证的部分。',
  },
  single: { name: '助手', color: 'purple', task: '直接完成用户的请求。' },
}
export function graph(mode, extra, brief = false) {
  const team = extra ? ['build', 'review', 'extra'] : ['build', 'review']
  if (mode === 'meeting' && brief) return [team, ['final']]
  if (mode === 'swarm' || mode === 'meeting') return [['plan'], team, ['final']]
  if (mode === 'parallel') return [team]
  if (mode === 'single') return [['single']]
  throw new Error('未知协作方式')
}

// One pick per participating role. A speaker's later rounds reuse that choice.
export function autoSkillRoles(mode, extra, brief, config, skills = [], autoSkills = false) {
  if (autoSkills !== true || skills?.length) return []
  return graph(mode, extra, brief)
    .flat()
    .filter((id) => config[id]?.autoSkills !== false && !config[id]?.skills?.length)
}

// A member keeps their provider, model and brief across speaking rounds.
// Only this fixed schedule can start calls. Mentions in model text cannot trigger work.
export function executionGraph(mode, extra, brief = false) {
  const stages = graph(mode, extra, brief)
  if (mode !== 'meeting') return stages
  const team = stages.at(-2)
  const discussions = [team, team.map((id) => 'critique_' + id)]
  if (brief) return [...discussions, stages.at(-1)]
  return [stages[0], ...discussions, team.map((id) => 'reply_' + id), stages.at(-1)]
}

// Do not forward arbitrary stored labels, keys, URL endpoints or local paths.
export function routeLabel(value, kind, clean = (value) => value) {
  const pattern = kind === 'provider' ? /^[a-z0-9_\p{Script=Han}-]{1,64}$/iu : /^[a-z0-9][a-z0-9_./:@+-]{0,149}$/i
  if (typeof value !== 'string' || !pattern.test(value) || clean(value) !== value) return ''
  if (/:\/\/|^[a-z]:\/|(?:^|\/)\.\.(?:\/|$)|(?:sk-|gh[opsu]_|github_pat_|xox[baprs]-|AKIA|AIza)[\w-]{10,}/i.test(value))
    return ''
  return value
}

// Metadata-only projection of the default configuration. Never reconstruct a
// prompt, read skill files, check accounts, or trigger the execution path here.
// @mentions, dedicated rooms and isolated submissions can override this plan.
export function executionPreview(state, clean = (value) => value) {
  const { mode, extra, brief, config, skills, autoSkills, providers, limits } = state
  const picks = new Set(autoSkillRoles(mode, extra, brief, config, skills, autoSkills))
  const member = (role) => {
    const setting = config[roleId(role)]
    const fallback = providers.find((p) => p.id === setting?.provider)
    return {
      role,
      provider: routeLabel(setting?.provider, 'provider', clean),
      model: routeLabel(setting?.model || fallback?.model, 'model', clean),
      selector: role.startsWith('pick_'),
    }
  }
  const stages = executionGraph(mode, extra, brief).flatMap((wave) => {
    const selected = wave.filter((id) => picks.has(id)).map((id) => member('pick_' + id))
    const stage = { members: wave.map(member) }
    return selected.length ? [{ members: selected }, stage] : [stage]
  })
  const bounded = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max ? value : null
  return {
    stages,
    calls: stages.reduce((total, stage) => total + stage.members.length, 0),
    contextLength: bounded(state.contextLength, 0, 15000),
    contextLimit: 15000,
    maxCalls: bounded(limits?.maxCalls, 1, 100),
    tokenBudget: bounded(limits?.tokenBudget, 1, 1_000_000_000),
    demo: state.demo === true,
  }
}

export function roleId(id) {
  return id.replace(/^(critique|reply|pick)_/, '')
}

export function roleName(mode, id) {
  if (id.startsWith('pick_')) return roleName(mode, id.slice(5)).split(' · ')[0] + ' · 选择技能'
  if (mode === 'meeting') {
    if (id === 'plan') return '主持人'
    if (id === 'final') return '纪要与交付'
    const phase = id.startsWith('critique_') ? '互评' : id.startsWith('reply_') ? '回应' : '提案'
    return roles[roleId(id)].name + ' · ' + phase
  }
  return mode === 'parallel' ? '助手 ' + { build: 'A', review: 'B', extra: 'C' }[id] : roles[id].name
}

const meetingBrief = {
  plan: '明确议题、约束、可选路径和决策标准，列出需要成员回答的关键问题。',
  build: '关注可执行的实现、关键依赖和验证步骤。',
  review: '关注反例、失败风险、成本和验收条件。',
  extra: '关注替代方案、适用范围和可逆性。',
  final: '比较意见，以证据和主持人给出的决策标准为依据，完成用户请求。',
}

export function instruction(mode, id, brief = false) {
  if (mode === 'meeting' && brief && id === 'final')
    return '依照用户议题和实际证据比较各方主张，完成用户请求。'
  if (mode === 'meeting') return meetingBrief[roleId(id)]
  return mode === 'parallel' ? '独立回答用户的原始请求，给出完整、可验证的答案。' : roles[id].task
}
// /swarm is a documented legacy alias for a meeting, unlike /mode swarm.
// One exact parser for the main composer preview and terminal dispatch.
const shortcuts = new Map([
  ['/swarm', 'meeting'], ['/meeting', 'meeting'], ['/parallel', 'parallel'], ['/single', 'single'],
])
export function taskShortcut(text) {
  const line = text.trim()
  const command = line.split(/\s+/, 1)[0]
  const mode = shortcuts.get(command)
  return mode ? { mode, command, prompt: line.slice(command.length).trim() } : null
}

export function route(text, providers) {
  const match = /^\s*@([a-zA-Z0-9_\p{Script=Han}-]+)(?:\s+|$)/u.exec(text)
  const name = match?.[1].toLowerCase()
  const id = name === 'ag' ? 'agy' : name
  return id && providers.some((p) => p.id === id) ? { id, text: text.slice(match[0].length).trim() } : null
}
