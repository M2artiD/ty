// @failureMode fail-closed
import { exportWorkflows, parseWorkflows, presetStore } from '../team-presets.mjs'
import { projectTeamStorage } from './project-memory.mjs'

export function teamLibrary(cwd, command, readTeam, home) {
  const disk = projectTeamStorage(cwd, home)
  const snapshot = disk.read()
  const items = !snapshot.text || snapshot.text === '[]' ? [] : parseWorkflows(snapshot.text)
  if (command.action === 'team-current') return { items, version: snapshot.version }
  if (command.version !== snapshot.version) throw Error('工作流已在另一处更新。请重新打开团队面板再试。')
  const expected = {'team-add': 'name', 'team-remove': 'name', 'team-import': 'text'}[command.action]
  if (!expected || Object.keys(command).sort().join(',') !== ['action', expected, 'version'].sort().join(','))
    throw Error('工作流操作无效。')

  // Validate through the same browser and server preset contract, then save
  // only the validated exchange representation. No import can activate a team.
  const session = { getItem: () => JSON.stringify(items), setItem: () => {} }
  const presets = presetStore(session, 'project')
  let next
  if (command.action === 'team-add') next = presets.add(command.name, readTeam())
  if (command.action === 'team-import') next = presets.importWorkflows(command.text)
  if (command.action === 'team-remove') {
    const match = items.find(item => item.name === command.name)
    if (!match) throw Error('未找到此工作流。')
    next = presets.remove(match)
  }
  const saved = disk.save(next.length ? exportWorkflows(next) : '[]', snapshot.version)
  return { items: next, version: saved.version }
}
