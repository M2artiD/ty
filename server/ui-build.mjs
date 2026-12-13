// @failureMode fail-soft
// Source checkouts can have a valid but stale dist/. The portable package
// omits the development tree, so verify its version and required assets only.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const local = (path) => lstatSync(path, { throwIfNoEntry: false })
const inputs = [
  'index.html', 'gui.html', 'package.json', 'package-lock.json', 'vite.config.mjs',
  'workflow.mjs', 'session.mjs', 'team-presets.mjs', 'usage.mjs',
]
export function uiSignature(base = root) {
  const hash = createHash('sha256')
  const files = [...inputs]
  for (const dir of ['src', 'public']) {
    if (!local(join(base, dir))?.isDirectory()) throw Error('界面源码目录不可用')
    for (const entry of readdirSync(join(base, dir), { withFileTypes: true })) {
      if (entry.isFile() && /\.(?:jsx?|mjs|css|svg|png|webp|woff2?)$/i.test(entry.name))
        files.push(dir + '/' + entry.name)
    }
  }
  for (const file of files.sort()) {
    const path = join(base, file)
    const info = local(path)
    if (!info?.isFile() || info.size > 16 * 1024 * 1024) throw Error('无法检查界面源文件')
    const data = readFileSync(path)
    hash.update(file + '\0' + data.length + '\0').update(data)
  }
  return hash.digest('hex')
}

export function inspectUi(base = root) {
  const dist = join(base, 'dist')
  const source = !!local(join(base, 'src', 'Gui.jsx'))?.isFile()
  const problem = (detail) => ({
    state: 'error',
    detail: detail + (source ? '。请在 ty 源码目录运行 npm run build 后重启。' : '。请检查本地安装包是否完整。'),
  })
  try {
    const version = JSON.parse(readFileSync(join(base, 'package.json'), 'utf8')).version
    if (!local(dist)?.isDirectory() || !local(join(dist, 'assets'))?.isDirectory())
      return problem('缺少图形界面')
    const signature = source ? uiSignature(base) : null
    const stamps = new Set()
    for (const entry of ['gui.html', 'index.html']) {
      const file = join(dist, entry)
      const stat = local(file)
      if (!stat?.isFile() || stat.size > 65536) return problem('缺少有效的图形入口')
      const page = readFileSync(file, 'utf8')
      const assets = [...page.matchAll(/(?:src|href)="\/assets\/([\w.-]+\.(?:js|css))"/g)]
      if (!assets.some(([, name]) => name.endsWith('.js')) || assets.some(([, name]) => {
        const asset = local(join(dist, 'assets', name))
        return !asset?.isFile() || !asset.size
      })) return problem('构建资源不完整')
      const stamp = /<meta name="ty-build" content="([\d.a-z-]+)@([a-f0-9]{64})"/.exec(page)
      if (!stamp || stamp[1] !== version) return problem('界面与服务版本不一致或缺少构建标记')
      stamps.add(stamp[2])
      if (signature && stamp[2] !== signature) return problem('界面源码已经更新，当前仍是旧构建')
    }
    if (stamps.size !== 1) return problem('两个界面来自不同构建')
    return { state: 'ok', detail: 'ty ' + version + (source ? ' · 两个界面均匹配当前源码' : ' · 已检查两个界面的版本与入口资源') }
  } catch {
    return problem('无法核对图形界面构建')
  }
}
