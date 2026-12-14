// @failureMode fail-closed
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpathSync, statSync, readFileSync } from 'node:fs'
import { join, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { services, status, setKey, redact, addAccounts, forgetAccount, historyRoute } from './services.mjs'
import { validate } from './engine.mjs'
import { runRegistry } from './runs.mjs'
import { manageProfile, cancelProfileLogin } from './profiles.mjs'
import { createSkillSync } from './skill-sync.mjs'
import { createWorkspaces } from './workspaces.mjs'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const types = { '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html', '.svg': 'image/svg+xml' }
const git = promisify(execFile)
async function changes(cwd) {
  const run = async (args) =>
    (
      await git(
        'git',
        ['--no-optional-locks', '-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false', ...args],
        {
          cwd,
          windowsHide: true,
          timeout: 5000,
          maxBuffer: 1_500_000,
        },
      )
    ).stdout
  try {
    await run(['rev-parse', '--is-inside-work-tree'])
  } catch {
    return { repo: false }
  }
  const files = await run(['status', '--short', '--untracked-files=normal', '--', '.'])
  const diff = await run(['diff', '--no-ext-diff', '--no-textconv', '--color=never', '--', '.'])
  return { repo: true, files, diff }
}

async function body(req) {
  if (req.headers['content-type'] !== 'application/json') throw Error('仅接受 JSON')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    if ((size += chunk.length) > 400000) throw Error('请求过大')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Error('JSON 格式错误')
  }
}

export function createApp(cwd, providers = services(), runOptions) {
  let runs = runRegistry(cwd, providers, runOptions)
  const skillRequest=createSkillSync({busy:()=>runs.active.size>0 || workspaces.picking})
  let token = randomBytes(32).toString('hex')
  const workspaces = createWorkspaces(cwd, {
    busy: () => runs.active.size > 0,
    select(next) {
      runs.shutdown()
      cwd = next.path
      runs = runRegistry(cwd, providers, runOptions)
      // Other tabs must not submit their old draft into a different project.
      token = randomBytes(32).toString('hex')
    },
  })
  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port
    const origin = 'http://' + host
    const { url, method, headers } = req
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    )
    const reply = (obj, code = 200) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(obj))
    }
    if (
      headers.host !== host ||
      (headers.origin && headers.origin !== origin) ||
      (headers['sec-fetch-site'] === 'cross-site' && url !== '/')
    )
      return reply({ error: '仅允许本机访问' }, 403)
    try {
      if (
        method === 'GET' &&
        /^\/(?:index\.html|(?:ty|hive)\.svg|assets\/[a-zA-Z0-9_-]+\.(?:js|css|svg))?$/.test(url)
      ) {
        const path = join(dist, url === '/' ? 'index.html' : url.slice(1))
        if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return reply({ error: '未找到文件' }, 404)
        const data = readFileSync(path)
        res.writeHead(200, { 'Content-Type': types[extname(path)] + '; charset=utf-8' })
        return res.end(data)
      }
      if (url === '/api/state' && method === 'GET')
        return reply({
          token,
          project: workspaces.current,
          workspace: workspaces.snapshot(),
          providers: status(providers),
        })
      if (method !== 'POST' || headers.origin !== origin || headers['x-hive'] !== token)
        return reply({ error: '服务已重启或请求无效，请刷新页面' }, 403)
      const data = await body(req)
      if (headers['x-hive'] !== token) return reply({ error: '工作区已切换，请刷新页面' }, 409)
      if (url === '/api/workspace') return reply(await workspaces.perform(data))
      const { active } = runs
      if (url === '/api/skills') return reply(skillRequest(data && Object.keys(data).length===0 ? {action:'scan'} : data))
      if (url === '/api/profile') {
        if (active.size && data.action === 'login') throw Error('请等进行中的任务完成再变更登录环境')
        return reply(await manageProfile(providers, data))
      }
      if (url === '/api/accounts') {
        addAccounts(providers, data.accounts)
        return reply({ providers: status(providers) })
      }
      if (url === '/api/key' || url === '/api/forget') {
        if (active.size) throw Error('请等运行中的任务结束后再更新密钥')
        if (url === '/api/key') setKey(providers, data)
        else forgetAccount(providers, data.id)
        return reply({ providers: status(providers) })
      }
      if (url === '/api/changes') {
        const info = await changes(cwd).catch(() => {
          throw Error('Git 输出过大或读取失败，请在终端查看')
        })
        if (info.repo) for (const key of ['files', 'diff']) info[key] = redact(info[key], providers)
        return reply(info)
      }
      const { id } = data
      if (typeof id !== 'string' || !/^[a-z0-9-]{10,50}$/.test(id)) throw Error('无效任务编号')
      if (url === '/api/resume') return runs.subscribe(id, res, true)
      if (url === '/api/note') {
        runs.note(data)
        return reply({ ok: true })
      }
      if (url === '/api/stop') {
        runs.stop(id)
        return reply({ ok: true })
      }
      if (url === '/api/approve') {
        runs.approve(data)
        return reply({ ok: true })
      }
      if (url !== '/api/run') return reply({ error: '地址不存在' }, 404)
      if (workspaces.picking) throw Error('正在处理工作区操作，请稍后重试')
      const { audience, ...input } = data
      const request = validate(input, providers)
      if (!request.demo && (request.context || audience !== undefined)) {
        const expected = new Set(request.jobs.flat().map(job => historyRoute(providers.get(job.provider.id))))
        if (!Array.isArray(audience) || audience.length !== expected.size ||
            ![...expected].every(route => typeof route === 'string' && audience.includes(route)))
          throw Error('接收账号已变化，未发送。请刷新并核对当前账号和历史范围。')
      }
      await runs.launch(id, data.sessionId, request, res)
    } catch (err) {
      if (!res.headersSent) reply({ error: redact(err.message, providers).slice(0, 500) }, 400)
      else res.end()
    }
  })
  server.shutdown = () => {
    cancelProfileLogin(providers)
    runs.shutdown()
    server.close()
  }
  return server
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const cwd = realpathSync.native(args.find((arg) => !arg.startsWith('--')) || process.cwd())
  if (!statSync(cwd).isDirectory()) throw Error('请指定项目文件夹')
  const server = createApp(cwd)
  let port = Number(process.env.HIVE_PORT || 4321)
  const listen = () => server.listen(port, '127.0.0.1')
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && port < 4331 && !process.env.HIVE_PORT) {
      port++
      listen()
    } else throw err
  })
  server.on('listening', () => {
    const url = 'http://127.0.0.1:' + server.address().port
    console.log('ty · Team Yield · ' + cwd + '\n' + url + '   (Ctrl+C 退出)')
    if (args.includes('--open') && process.platform === 'win32')
      execFile(join(process.env.SystemRoot, 'explorer.exe'), [url], { windowsHide: true }, () => {})
  })
  process.on('SIGINT', () => server.shutdown())
  process.on('SIGTERM', () => server.shutdown())
  listen()
}
