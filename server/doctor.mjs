// @failureMode fail-soft
// Offline diagnostics. Never query an account, read prompts, contact a proxy,
// or return addresses, paths, environment values, or raw child output.
import childProcess from 'node:child_process'
import { lstatSync, realpathSync, statSync } from 'node:fs'
import { inspectUi } from './ui-build.mjs'
import { isBuiltin } from 'node:module'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { selectProxy } from './gateway.mjs'

const win = process.platform === 'win32'
const root = fileURLToPath(new URL('../', import.meta.url))
const check = (name, state, detail) => ({ name, state, detail })
const local = (path) => isAbsolute(path) && !/^[\\/]{2}/.test(path) && (!win || /^[A-Z]:[\\/]/i.test(path))
const inside = (dir, path) => {
  const part = relative(dir, path)
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
}

function sharedSkills() {
  try {
    if (!local(homedir())) return false
    const dir = join(homedir(), '.agent')
    return lstatSync(dir).isDirectory() && lstatSync(join(dir, 'skills')).isDirectory() &&
      ['skill-routing.json', 'skill-topology.json'].every((name) => lstatSync(join(dir, name)).isFile())
  } catch {
    return false
  }
}

function proxyCheck() {
  const name = '代理配置'
  if (process.env.HIVE_HTTP1 === '0') return check(name, 'warn', '严格 HTTP/1.1 已关闭，未检查连接')
  const raw = selectProxy()
  if (!raw) return check(name, 'warn', '未设置本机 HTTP 代理，严格模式下远程推理不可用')
  try {
    const url = new URL(raw)
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
        !url.username && !url.password && !url.hash && !url.search && url.pathname === '/')
      return check(name, 'ok', '本机 HTTP 代理格式有效，未测试连接')
  } catch {}
  return check(name, 'warn', '请检查本机 HTTP 代理格式，移除用户信息、路径和查询参数')
}

// Exclude the selected workspace (including its Git root), the process cwd
// and the ty source tree, even for PATH aliases and symlinked executables.
function worktree(cwd) {
  if (!local(cwd)) throw Error()
  const dir = realpathSync.native(cwd)
  if (!local(dir)) throw Error()
  for (let p = dir; ; p = dirname(p)) {
    if (lstatSync(join(p, '.git'), { throwIfNoEntry: false })) return p
    if (dirname(p) === p) return dir
  }
}

function programs(cwd) {
  const blocked = [root, worktree(process.cwd()), worktree(cwd)]
  const allowed = (file) => local(file) && !blocked.some((dir) => inside(dir, file))
  const paths = (process.env.PATH || '').split(delimiter).filter(allowed)
  const shims = {
    codex: ['node_modules/@openai/codex/bin/codex.js'],
    claude: ['node_modules/@anthropic-ai/claude-code/bin/claude.exe', 'node_modules/@anthropic-ai/claude-code/cli.js'],
  }
  return (id) => {
    for (const dir of paths) {
      if (win && id === 'python' && /[\\/]WindowsApps(?:[\\/]|$)/i.test(dir)) continue
      const names = win ? [id + '.exe', ...(shims[id] || [])] : [id === 'python' ? 'python3' : id]
      for (const name of names) {
        try {
          const file = realpathSync.native(join(dir, name))
          if (!allowed(file) || !statSync(file).isFile()) continue
          if (name.endsWith('.js')) return allowed(process.execPath) ? [process.execPath, file] : null
          return [file]
        } catch {}
      }
    }
  }
}

function probe(command, args) {
  if (!command) return ''
  const [file, ...prefix] = command
  const dir = dirname(file)
  const env = { PATH: dir, LANG: 'C.UTF-8', NO_UPDATE_NOTIFIER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
  if (win) {
    env.SystemRoot = process.env.SystemRoot
    env.PATH += delimiter + join(env.SystemRoot, 'System32')
  } else if (args[0] === '--version') env.PATH += delimiter + dirname(process.execPath)
  return new Promise((resolve) => {
    const options = { cwd: dir, env, windowsHide: true, shell: false, timeout: 3500, killSignal: 'SIGKILL',
      maxBuffer: 8192, encoding: 'utf8' }
    const child = childProcess.execFile(file, [...prefix, ...args], options, (error, output) =>
      resolve(error ? '' : output.trim()))
    child.stdin?.end()
  })
}

const python = [
  'import sys',
  'def available(name):',
  '    try: __import__(name)',
  '    except Exception: return 0',
  '    return 1',
  'print("%d.%d.%d" % sys.version_info[:3], available("pymupdf"), available("PIL.Image") and available("PIL.ImageOps"))',
].join('\n')
const tools = [['git', 'Git'], ['codex', 'Codex CLI'], ['claude', 'Claude Code'], ['agy', 'Antigravity CLI']]

async function programChecks(cwd) {
  let find
  try {
    find = programs(cwd)
  } catch {
    return [check('本机程序', 'warn', '无法确认项目边界，已跳过可执行程序检查')]
  }
  const [py, ...versions] = await Promise.all([
    probe(find('python'), ['-I', '-B', '-X', 'utf8', '-c', python]),
    ...tools.map(([id]) => probe(find(id), ['--version'])),
  ])
  const [, version, pdf, image] = /^(\d{1,2}\.\d{1,2}\.\d{1,3}) ([01]) ([01])$/.exec(py) || []
  const [major, minor] = (version || '').split('.').map(Number)
  const supported = major > 3 || (major === 3 && minor >= 10)
  const result = [
    supported ? check('Python', 'ok', version) : check('Python', 'warn', '附件解析需要 Python 3.10 或更新版本'),
    pdf === '1' ? check('PyMuPDF', 'ok', '可导入') : check('PyMuPDF', 'warn', '未确认 PDF 解析支持'),
    image === '1' ? check('Pillow', 'ok', '可导入') : check('Pillow', 'warn', '未确认图片解析支持'),
  ]
  for (const [i, [id, name]] of tools.entries()) {
    const v = /^(?:(?:git version|codex(?:-cli)?|claude(?: code)?|agy|antigravity)\s+)?v?(\d{1,4}\.\d{1,4}\.\d{1,6})\b/i.exec(versions[i])?.[1]
    if (!v) result.push(check(name, 'warn', '未检测到版本，请检查安装位置和 PATH'))
    else if (id === 'agy' && process.env.HIVE_HTTP1 !== '0')
      result.push(check(name, 'warn', v + '，严格 HTTP/1.1 模式下不可用'))
    else result.push(check(name, 'ok', id === 'git' ? v : v + '，未检查登录或推理'))
  }
  return result
}

let recent
export async function doctor({ cwd = process.cwd() } = {}) {
  const [major, minor] = process.versions.node.split('.').map(Number)
  const node = major > 22 || (major === 22 && minor >= 13)
  const checks = [
    node ? check('Node.js', 'ok', process.versions.node) : check('Node.js', 'error', '请升级至 22.13 或更新版本'),
    isBuiltin('node:sqlite') ? check('SQLite', 'ok', '已提供 node:sqlite，未测试磁盘写入')
      : check('SQLite', 'error', '缺少 node:sqlite，无法登记写入任务，请检查 Node.js 版本和启动参数'),
    { name: '图形界面', ...inspectUi() },
    proxyCheck(),
    sharedSkills() ? check('共享技能', 'ok', '目录和两份路由清单存在，未读取技能正文')
      : check('共享技能', 'warn', '未找到完整的共享技能目录和路由清单，自动选择可能不可用'),
  ]
  const key = JSON.stringify([cwd, process.cwd(), process.env.PATH, process.env.HIVE_HTTP1])
  const now = performance.now()
  if (!recent || recent.key !== key || now >= recent.until)
    recent = { key, until: now + 5000, result: programChecks(cwd) }
  return { checks: [...checks, ...await recent.result] }
}
