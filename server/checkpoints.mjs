// @failureMode fail-closed
// Optional, immutable CLI snapshots: one writer per name, no secrets or reusable grants.
import { mkdirSync, lstatSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
const hash = (s) => createHash('sha256').update(s).digest('hex')
const limit = 2_000_000
function folder(name, cwd, create) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_\p{Script=Han}-]{1,48}$/u.test(name))
    throw Error('存档名仅支持 1–48 个汉字、字母、数字、下划线或连字符')
  let path = homedir()
  for (const part of ['.hiveflow', 'checkpoints', hash(cwd).slice(0, 24), 'run-' + name]) {
    path = join(path, part)
    if (create) {
      try {
        mkdirSync(path, { mode: 0o700 })
      } catch (e) {
        if (e.code !== 'EEXIST') throw Error('无法创建 CLI 存档目录')
        if (part === 'run-' + name) throw Error('存档名已使用，请指定另一个名称。不会覆盖已有会话。')
      }
    }
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) throw Error('未找到可信的项目存档目录')
  }
  return path
}

export function reserve(name, cwd) {
  const dir = folder(name, cwd, true)
  let used = false
  return (context, records) => {
    if (used) throw Error('存档已经写入')
    used = true
    if (folder(name, cwd, false) !== dir) throw Error('存档目录不可用')
    const data = { version: 1, project: hash(cwd), context, records }
    const body = JSON.stringify({ data, digest: hash(JSON.stringify(data)) })
    if (Buffer.byteLength(body) > limit) throw Error('本次存档过大')
    writeFileSync(join(dir, 'pending'), body, { flag: 'wx', mode: 0o600, flush: true })
    renameSync(join(dir, 'pending'), join(dir, 'checkpoint.json'))
  }
}
export function restore(name, cwd) {
  const file = join(folder(name, cwd, false), 'checkpoint.json')
  try {
    const info = lstatSync(file)
    if (!info.isFile() || info.nlink !== 1 || info.size > limit) throw Error()
    const { data, digest } = JSON.parse(readFileSync(file, 'utf8'))
    if (
      digest !== hash(JSON.stringify(data)) ||
      data.version !== 1 ||
      data.project !== hash(cwd) ||
      typeof data.context !== 'string' ||
      data.context.length > 15000 ||
      !Array.isArray(data.records) ||
      data.records.length > 500 ||
      data.records.some((n) => !n || typeof n.provider !== 'string' || typeof n.state !== 'string')
    )
      throw Error()
    return data
  } catch {
    throw Error('存档不完整、已更改或不属于当前项目，未恢复')
  }
}
