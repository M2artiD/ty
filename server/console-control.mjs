// @failureMode fail-closed
import { createTaskStore } from './task-store.mjs'
import { teamJournal } from './team-journal.mjs'
import { serviceSettings } from './service-settings.mjs'
import { projectChanges } from './project-changes.mjs'
import { applyPreset, createPreset, member as checkedMember, rolePrompt } from '../team-presets.mjs'
import { graph } from '../workflow.mjs'
import { projectMemory } from './project-memory.mjs'
import { teamLibrary } from './workflow-library.mjs'

const ranges = { maxCalls: 100, tokenBudget: 1_000_000_000, timeout: 3600 }
export function checkedLimits(input, ceilings = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).some((key) => !Object.hasOwn(ranges, key))) throw Error('运行限制字段无效')
  const next = {}
  for (const [field, max] of Object.entries(ranges)) {
    const value = input[field] ?? ceilings[field]
    if (value == null) continue
    if (!Number.isSafeInteger(value) || value < 1 || value > Math.min(ceilings[field] ?? max, max))
      throw Error('请使用范围内的正整数，不能超过启动时设置的上限')
    next[field] = value
  }
  return next
}

// Caller checks GUI authentication, project and revision before this point.
export function consoleControl(command, { cwd, providers, busy, ceilings, saveLimits, changed, readTeam, setTeam, availableAccounts, checkSkills }) {
  const { action } = command
  if (action === 'team-report' && ['action,id','action,id,step'].includes(Object.keys(command).sort().join())) {
    return teamJournal(cwd).report(command.id,command.step)
  }
  if (Object.keys(command).length === 1) {
    if (action === 'tasks') return createTaskStore(cwd).list()
    if (action === 'team-runs') return {items:teamJournal(cwd).list()}
    if (action === 'doctor') return import('./doctor.mjs').then(({ doctor }) => doctor({ cwd }))
    if (action === 'changes') return projectChanges(cwd, providers)
    if (action === 'memory') return projectMemory(cwd, command)
  }
  if (busy) throw Error('请先结束当前任务、授权或工作区切换')
  // Keep role text out of the broadcast snapshot. Only the open member editor
  // can request its role; never accept a replacement team or write grant here.
  if (action === 'role-current' || action === 'role-update') {
    const { role, provider, model, task } = command
    const team = readTeam()
    if (!graph(team.mode, team.extra, team.brief).flat().includes(role)) throw Error('请重新选择当前成员。')
    const current = team.config[role]
    const keys = Object.keys(command).sort().join()
    // A malformed old model must not prevent the user from correcting it.
    if (action === 'role-current' && keys === 'action,role') return { task: rolePrompt(current.task) }
    if (action !== 'role-update' || keys !== 'action,model,provider,role,task' ||
        typeof model !== 'string' || typeof task !== 'string') throw Error('成员配置字段无效。')
    if (!providers.has(provider)) throw Error('找不到账号，请重新选择。')
    const next = checkedMember({ ...current, provider, model, task })
    setTeam({ ...team, config: { ...team.config, [role]: { ...current, provider, model, task: next.task.trim() } } })
    changed()
    return { ok: true }
  }
  if (action === 'team-current' && Object.keys(command).length === 1) {
    return { plan: createPreset('当前工作流', readTeam()), library: teamLibrary(cwd, command, readTeam) }
  }
  if (action === 'memory-save') return projectMemory(cwd, command)
  if (['team-add', 'team-remove', 'team-import'].includes(action)) return teamLibrary(cwd, command, readTeam)
  if (action === 'team-apply' && Object.keys(command).length === 2 && Object.hasOwn(command, 'plan')) {
    const next = applyPreset(command.plan, availableAccounts())
    next.limits = checkedLimits(next.limits, ceilings)
    checkSkills([...new Set([...next.skills, ...graph(next.mode, next.extra, next.brief).flat().flatMap(id => next.config[id].skills)])], next.autoSkills)
    setTeam(next)
    changed()
    return { ok: true }
  }
  if (action === 'limits' && Object.keys(command).length === 2) {
    const limits = checkedLimits(command.limits, ceilings)
    saveLimits(limits)
    changed()
    return { limits }
  }
  const result = serviceSettings(providers, command)
  if (action !== 'services') changed()
  return result
}
