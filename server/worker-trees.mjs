// @failureMode fail-closed
// Only explicit one-shot CLI paths can grant workers an isolated checkout.
// Never create, remove, reset, merge or commit a user's worktree.
import { realpathSync, lstatSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isAbsolute, join, relative, sep } from 'node:path'
import { gitExecutable, environment, projectChanges } from './project-changes.mjs'
import { createTaskStore } from './task-store.mjs'

const exec = promisify(execFile)
function overlaps(a, b) {
  const rel = relative(a, b)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

// A checkout can be replaced at the same path while a planner is running.
// A linked worktree has a regular .git file, not a directory.
function checkoutIdentity(folder) {
  const root = lstatSync(folder, { bigint: true })
  const marker = lstatSync(join(folder, '.git'), { bigint: true })
  if (
    !root.isDirectory() ||
    (!marker.isFile() && !marker.isDirectory()) ||
    realpathSync.native(folder) !== folder
  )
    throw Error()
  return [root.dev, root.ino, marker.dev, marker.ino].join(':')
}

export function workerTreeOptions(v, requested) {
  if (!v['write-workers'] && !v['worker-tree']) return null
  if (
    !v['write-workers'] ||
    !v['worker-tree']?.length ||
    requested?.mode !== 'swarm-plus' ||
    !v.print ||
    v.interactive ||
    v.app ||
    v.gui ||
    v.write ||
    v.demo ||
    v.verify ||
    v.review ||
    v.from ||
    v['record-handoff'] ||
    v.save ||
    v['continue-team']
  )
    throw Error(
      '隔离编码仅支持一次性 swarm-plus，须同时指定 --write-workers 和各 --worker-tree，不能同时写主项目',
    )
  return [...v['worker-tree']]
}

export async function prepareWorkerTrees(cwd, paths, request, home, signal) {
  if (request.mode !== 'swarm-plus' || paths.length !== request.advanced.spec.workers)
    throw Error('请为每个执行席提供一个独立的 Git 工作树根目录')
  const roles = ['build', 'review', 'extra'].slice(0, paths.length)
  const jobs = request.jobs.flat().filter((j) => /^worker\d+$/.test(j.id))
  if (jobs.some((j) => j.provider.protocol !== 'cli')) throw Error('隔离编码的执行席必须全部使用本机 CLI')
  let folders
  try {
    folders = [cwd, ...paths].map((p) => {
      if (!isAbsolute(p) || /^[\\/]{2}/.test(p) || !lstatSync(p).isDirectory()) throw Error()
      const folder = realpathSync.native(p)
      if (/^[\\/]{2}/.test(folder) || lstatSync(join(folder, '.git')).isSymbolicLink()) throw Error()
      return folder
    })
  } catch {
    throw Error('请提供已存在、无链接的本地 Git 根目录绝对路径')
  }
  for (const [i, path] of folders.entries()) {
    if (folders.slice(0, i).some((p) => overlaps(p, path) || overlaps(path, p)))
      throw Error('各工作树及主项目必须互相独立，不允许同目录或嵌套目录')
  }
  const git = gitExecutable(cwd)
  if (!git || folders.some((dir) => overlaps(dir, git))) throw Error('未找到项目外部的 Git 程序')
  async function inspect(index, clean, pin) {
    const folder = folders[index]
    const label = index ? '第 ' + index + ' 个工作树' : '主项目'
    const run = async (...args) =>
      (
        await exec(
          git,
          ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
          {
            cwd: folder,
            windowsHide: true,
            shell: false,
            env: environment(git),
            signal,
            timeout: 7000,
            maxBuffer: 1024 * 1024,
          },
        )
      ).stdout
    let binding, head, dirty
    try {
      const physical = checkoutIdentity(folder)
      // Record the ref separately from its commit. Two branches (or detached
      // HEAD) can be at the same commit without being the same selection.
      const lines = (
        await run('rev-parse', '--show-toplevel', '--absolute-git-dir', '--symbolic-full-name', '--verify', 'HEAD')
      ).split(/\r?\n/)
      const [top, gitDir, ref] = lines
      if (
        lines.length !== 4 ||
        lines[3] ||
        realpathSync.native(top) !== folder ||
        !isAbsolute(gitDir) ||
        !(ref === 'HEAD' || ref.startsWith('refs/heads/'))
      )
        throw Error()
      binding = [physical, gitDir, ref].join('\0')
      head = (await run('rev-parse', '--verify', 'HEAD')).trim()
      if (!/^[a-f0-9]{40,64}$/.test(head)) throw Error()
      if (clean) {
        const keys = await run('config', '--includes', '--name-only', '--null', '--list')
        if (keys.split('\0').some((key) => /^filter\./i.test(key))) throw Error()
        dirty = !!(await run('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=all', '-z'))
      }
      if (checkoutIdentity(folder) !== physical) throw Error()
    } catch {
      throw Error('无法确认' + label + '的 Git 检出状态，已停止。请核对本地工作树后重试')
    }
    if (pin && (pin.head !== head || pin.binding !== binding))
      throw Error(label + '的目录、分支或提交已变化，已停止。请核对现有文件后重新运行')
    if (dirty) throw Error(label + '有未提交的更改或未跟踪的文件，请保留现有文件并改用干净工作树')
    return { head, binding }
  }
  const pins = await Promise.all(folders.map((_, i) => inspect(i, i > 0)))
  if (pins.some(({ head }) => head !== pins[0].head)) throw Error('各工作树必须与主项目处于同一提交')
  const recheck = (i, clean = false) => inspect(i, clean, pins[i])
  // All jobs in a wave start together; check the read-only parent once per wave.
  let parentCheck
  function checkParent() {
    parentCheck ??= recheck(0).finally(() => {
      parentCheck = null
    })
    return parentCheck
  }
  const lanes = paths.map((_, i) => ({
    index: i + 1,
    role: roles[i],
    cwd: folders[i + 1],
    count: jobs.filter((j) => j.role === roles[i]).length,
    completed: 0,
    ticket: null,
    started: false,
  }))
  const lane = (job) => lanes.find((item) => item.role === job.role)
  for (const job of jobs) {
    job.write = true
    job.workerRoot = lane(job).cwd
  }
  return {
    async acquire() {
      for (const item of lanes) {
        item.ticket = createTaskStore(item.cwd, { home }).begin({
          mode: 'swarm-plus',
          write: true,
          calls: item.count,
        })
        await recheck(item.index, true)
      }
    },
    async before(job) {
      if (!job.workerRoot) return checkParent()
      const item = lane(job)
      if (!item?.ticket || item.cwd !== job.workerRoot) throw Error('工作树位置已变化，未启动本批写入')
      await Promise.all([checkParent(), recheck(item.index, !item.started)])
      item.started = true
    },
    async after(job, services) {
      const item = lane(job)
      if (!item || item.cwd !== job.workerRoot) return
      await recheck(item.index)
      item.completed++
      const changes = await projectChanges(item.cwd, services)
      return changes.files || 'Git 未报告文件变化'
    },
    finish(state, warn) {
      for (const item of lanes) {
        if (item.ticket) warn(item.ticket.finish({ state, completed: item.completed }))
      }
    },
  }
}
