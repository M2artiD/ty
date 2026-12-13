// @failureMode fail-closed
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import * as system from './workspace-native.mjs'

function project(path) {
  return {
    path,
    name: basename(path) || path,
    id: createHash('sha256').update(path).digest('hex').slice(0, 20),
  }
}

const fields = new Map([
  ['pick', ''],
  ['create', 'name'],
  ['switch', 'id'],
  ['open', 'path'],
  ['external', 'kind'],
])

// One owner per running ty instance. Only an explicit selection changes cwd.
// Never change the process cwd, and never interpret a path as a command.
export function createWorkspaces(cwd, { busy, select, changed = () => {}, turns, native = system }) {
  let current = project(cwd)
  const items = new Map([[current.id, current]])
  let picking = false
  function snapshot() {
    return {
      ...current,
      platform: process.platform,
      busy: !!busy(),
      picking,
      items: [...items.values()].reverse().map((item) => (turns ? { ...item, turns: turns(item.id) } : item)),
    }
  }
  async function perform(data) {
    if (!data || Object.keys(data).sort().join() !== 'action,payload,source' || data.source !== current.id)
      throw Error('工作区已变化，请刷新后再试')
    const { action, payload } = data
    const key = fields.get(action)
    if (
      key === undefined ||
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      (key
        ? Object.keys(payload).length !== 1 ||
          typeof payload[key] !== 'string' ||
          !payload[key].trim() ||
          payload[key].length > 4096
        : Object.keys(payload).length)
    )
      throw Error('无效的工作区操作')
    if (picking) throw Error('正在处理上一次工作区操作')
    if (action !== 'external' && busy()) throw Error('请先完成或停止当前任务，再切换工作区')
    picking = true
    changed()
    try {
      if (action === 'external') {
        if (!['powershell', 'cmd'].includes(payload.kind)) throw Error('请选择支持的终端')
        await native.openNativeTerminal(current.path, payload.kind)
        return { opened: true }
      }
      let path
      if (action === 'pick') path = await native.pickWorkspace(current.path)
      else if (action === 'create') path = await native.createDesktopWorkspace(payload.name)
      else if (action === 'switch') {
        const previous = items.get(payload.id)
        if (!previous) throw Error('该工作区已失效，请重新选择文件夹')
        path = native.resolveWorkspace(previous.path)
        if (path !== previous.path) throw Error('目录指向已变化，请重新选择文件夹')
      } else path = native.resolveWorkspace(payload.path, current.path)
      if (!path) return { cancelled: true }
      const next = project(path)
      if (next.id === current.id) return { switched: false }
      try {
        if (busy()) throw Error('请先结束当前任务')
        select(next, current)
      } catch (error) {
        if (action === 'create')
          throw Error('已在桌面创建文件夹，但未切换工作区。请处理终端输入或任务后打开该文件夹')
        throw error
      }
      current = next
      items.delete(next.id)
      items.set(next.id, next)
      return { switched: true }
    } finally {
      picking = false
      changed()
    }
  }
  return {
    snapshot,
    perform,
    get current() {
      return current
    },
    get picking() {
      return picking
    },
  }
}
