// @failureMode fail-closed
import { autoSkillRoles, executionGraph, roles, roleId } from './workflow.mjs'
export const live = (t) => ['running', 'waiting'].includes(t?.state)
export function makeSession(providers, prefs = {}) {
  const connected = providers.filter((p) => p.ready && p.id !== 'ollama' && !(p.id === 'agy' && p.strictH1))
  // A second account is always a deliberate choice.
  const main = connected.find((p) => p.id === 'codex')?.id || connected[0]?.id || 'codex'
  const config = {}
  for (const id of Object.keys(roles)) {
    config[id] = { provider: main, model: '', task: '' }
  }
  return {
    id: crypto.randomUUID(),
    title: '新会话',
    mode: 'swarm',
    config,
    extra: false,
    brief: false,
    review: false,
    autoSkills: false,
    turns: [],
    ...prefs,
  }
}
export function createTurn(request) {
  const { id, mode, demo, config, prompt, extra, write, review } = request
  const brief = mode === 'meeting' && request.brief === true
  const picks = new Set(autoSkillRoles(mode, extra, brief, config, request.skills, request.autoSkills))
  const nodes = {}
  for (const stage of executionGraph(mode, extra, brief)) {
    for (const key of stage) {
      if (!picks.has(key)) continue
      const { provider, model } = config[key]
      nodes['pick_' + key] = { provider, model, selector: true, state: 'queued', logs: [], actions: [] }
    }
    for (const key of stage) {
      nodes[key] = { ...config[roleId(key)], state: 'queued', logs: [], actions: [] }
    }
  }
  return {
    id,
    mode,
    demo,
    prompt,
    nodes,
    write,
    review,
    brief,
    notes: [],
    started: Date.now(),
    state: 'running',
  }
}
export function createAdvancedTurn(data, request) {
  const nodes = {}
  for (const job of request.jobs.flat()) {
    nodes[job.id] = {
      role: job.role, label:job.label, provider: job.provider.id, model: job.model,
      skills:job.skills.map(s=>s.name), selector:!!job.selector,
      state:'queued', actions:[], logs:[],
    }
  }
  return {
    id:data.id, mode:data.mode, prompt:data.prompt, demo:data.demo, write:request.write,
    nodes, state:'running', notes:[], review:request.review, brief:false, started:Date.now(),
    flow:{phase:0,max:Object.keys(nodes).length, milestones:request.advanced.spec.milestones,
      ...(request.advanced.resume && {remainingCalls: request.advanced.remainingCalls}),
      ...(data.mode==='teamwork' && {teamId:request.advanced.resume || data.id})},
  }
}
export function reduceTurn(turn, e) {
  if (e.flow) return { ...turn, flow:{...turn.flow,...e.flow}, ...(e.approved && {gate:null,state:'running'}) }
  if (e.taskWarning) return { ...turn, taskWarning: e.taskWarning }
  if (e.reconnecting) return { ...turn, reconnecting: true }
  if (e.snapshot) {
    const { nodes, gate, notes, terminal } = e.snapshot
    const restored = {
      ...turn,
      taskWarning: e.snapshot.taskWarning ?? turn.taskWarning,
      nodes: Object.fromEntries(Object.entries(turn.nodes).map(([id, n]) => [id, { ...n, ...nodes[id] }])),
      notes,
      gate,
      reconnecting: false,
      state: gate ? 'waiting' : 'running',
    }
    return terminal ? reduceTurn(restored, terminal) : restored
  }
  if (e.note) return { ...turn, notes: [...(turn.notes || []), e.note] }
  if (e.end) {
    const nodes = Object.fromEntries(
      Object.entries(turn.nodes).map(([key, n]) => [
        key,
        ['running', 'queued'].includes(n.state)
          ? {
              ...n,
              state: n.state === 'running' && ['stopped', 'unconfirmed'].includes(e.end) ? e.end : 'skipped',
              ended: e.ended || Date.now(),
            }
          : n,
      ]),
    )
    return {
      ...turn,
      nodes,
      state: e.end,
      ended: e.ended || Date.now(),
      error: e.error,
      gate: null,
      reconnecting: false,
    }
  }
  if (e.gate) return { ...turn, gate: e.gate, state: 'waiting' }
  const { id, log, actionAt, actionKind, exitCode, ...patch } = e
  if (!turn.nodes[id]) return turn
  const n = turn.nodes[id]
  if (log) {
    patch.logs = [...n.logs, log].slice(-40)
    const kind = ['terminal', 'tool'].includes(actionKind) ? actionKind : 'log'
    const code = kind === 'terminal' && Number.isSafeInteger(exitCode) ? exitCode : null
    const text = (code === null ? log : log.replace(/\nexit -?\d+$/, '')).slice(0, 2000).toWellFormed()
    const at = Number.isSafeInteger(actionAt) ? actionAt : Date.now()
    patch.actions = [...(n.actions || []), { at, kind, text, code }].slice(-24)
  }
  return {
    ...turn,
    nodes: { ...turn.nodes, [id]: { ...n, ...patch } },
    ...(e.approved ? { gate: null, state: 'running' } : {}),
  }
}
// The browser workbench persists sessions across server restarts. Only use
// the consecutive suffix that all current account generations participated in.
// Legacy rows without a generation may be displayed, never shared by default.
export function workbenchContext(turns, routes) {
  const recent = turns.filter(t => t.state === 'done' && !t.demo).slice(-5)
  const compatible = []
  for (const t of recent.reverse()) {
    if (!routes.length || routes.some(route => !route || !Array.isArray(t.audience) || !t.audience.includes(route))) break
    compatible.unshift(t)
  }
  return { text: history(compatible), isolated: !!recent.length && !compatible.length }
}

export function history(turns) {
  return turns
    .filter((t) => t.state === 'done' && !t.demo)
    .slice(-5)
    .map((t) => {
      const answers =
        t.mode === 'parallel'
          ? Object.values(t.nodes).filter((n) => !n.selector)
          : [t.nodes.final || t.nodes.single]
      return '用户\n' + t.prompt + '\n' + answers.map((n) => n.provider + '\n' + n.text).join('\n')
    })
    .join('\n\n')
    .slice(-15000)
}
