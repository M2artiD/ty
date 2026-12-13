// @failureMode fail-closed
// A per-run loopback model endpoint, never a general purpose proxy. It does
// not accept target URLs, invent credentials, intercept TLS or persist traffic.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { lstatSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

export function selectProxy(env = process.env) {
  return (
    env.HIVE_PROXY ||
    env.HTTPS_PROXY ||
    env.https_proxy ||
    env.HTTP_PROXY ||
    env.http_proxy ||
    env.ALL_PROXY ||
    env.all_proxy ||
    ''
  )
}

export function describeH1({ proxyVersion, httpVersion, alpn, statusCode }) {
  return [
    proxyVersion ? 'Clash / CONNECT HTTP/' + proxyVersion : '本机直连',
    alpn ? 'TLS ALPN ' + alpn : proxyVersion ? 'TLS 未协商 ALPN' : '',
    'HTTP/' + httpVersion + ' · ' + statusCode,
  ]
    .filter(Boolean)
    .join(' → ')
}

export function transportReporter(update) {
  return (meta) => {
    const { proxyVersion, httpVersion, alpn, statusCode } = meta
    update({ transport: { proxyVersion, httpVersion, alpn, statusCode }, log: describeH1(meta) })
  }
}

const codexTargets = new Set(['https://chatgpt.com/backend-api/codex', 'https://api.openai.com/v1'])
function remoteBase(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    throw Error('模型服务地址无效')
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
    throw Error('模型网关需要配置无内嵌凭据的 HTTPS 地址')
  return url.href.replace(/\/+$/, '')
}

export function claudeRoute(env, configured) {
  const settings = { ...env, ...configured }
  if (
    [
      'CLAUDE_CODE_USE_BEDROCK',
      'CLAUDE_CODE_USE_VERTEX',
      'CLAUDE_CODE_USE_FOUNDRY',
      'CLAUDE_CODE_USE_AWS',
    ].some((k) => ['1', 'true'].includes(String(settings[k]).toLowerCase()))
  )
    throw Error('当前 Claude 云通道无法验证 HTTP/1.1，未发起任务')
  const origin = remoteBase(settings.ANTHROPIC_BASE_URL || 'https://api.anthropic.com')
  if (
    configured.ANTHROPIC_BASE_URL &&
    (env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY) &&
    origin !== remoteBase(env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com')
  )
    throw Error('Claude 进程与用户配置的地址和密钥来源不一致，已停止')
  if (origin !== 'https://api.anthropic.com' && !settings.ANTHROPIC_AUTH_TOKEN && !settings.ANTHROPIC_API_KEY)
    throw Error('自定义 Claude 地址缺少匹配的 API 配置，未转发订阅登录')
  return origin
}

// Only read the selected CLI's user-level provider settings. Never use project
// overrides or look in a login cache. Secrets stay in the same CLI environment.
export function prepareClaude(env, settingsRoot) {
  if (!isAbsolute(settingsRoot)) throw Error('需要绝对路径的 Claude 用户配置')
  const path = join(settingsRoot, 'settings.json')
  let configured = {}
  try {
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (info) {
      if (!info.isFile() || info.size > 1024 * 1024 || !lstatSync(settingsRoot).isDirectory()) throw Error()
      const settings = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
      configured = settings.env || {}
      if (typeof configured !== 'object' || Array.isArray(configured)) throw Error()
    }
  } catch {
    throw Error('无法安全读取 Claude 用户级服务配置，已停止')
  }
  const base = claudeRoute(env, configured)
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) {
    if (configured[key] !== undefined) {
      if (typeof configured[key] !== 'string' || !configured[key] || /[\0\r\n]/.test(configured[key]))
        throw Error('Claude 服务配置格式无效')
      env[key] = configured[key]
    }
  }
  env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST = '1'
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
  return base
}
function allowed(vendor, method, path) {
  if (method === 'POST' && vendor === 'codex') return /^\/responses(?:\/compact)?$/.test(path)
  if (method === 'POST' && vendor === 'claude')
    return /^\/v1\/messages(?:\/count_tokens)?(?:\?beta=(?:true|false))?$/.test(path)
  return false
}

const hop = new Set([
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'forwarded',
  'via',
  'expect',
  'alt-svc',
  'set-cookie',
  'cookie',
  'location',
])
function filterHeaders(headers) {
  const denied = new Set([
    ...hop,
    ...String(headers.connection || '')
      .split(',')
      .map((x) => x.trim().toLowerCase()),
  ])
  return Object.fromEntries(
    Object.entries(headers).filter(([k]) => !denied.has(k) && !k.startsWith('x-forwarded-')),
  )
}

export async function openGateway({ vendor, base, proxy, signal, update, upstream }) {
  signal.throwIfAborted()
  if (!['codex', 'claude'].includes(vendor)) throw Error('该 CLI 无法验证 HTTP/1.1，已停止')
  const fixed = remoteBase(base)
  if (vendor === 'codex' && !codexTargets.has(fixed)) throw Error('Codex 模型地址不在官方列表内')
  if (!proxy) throw Error('未配置本机代理，不会回退直连')
  const request = upstream || (await import('./http1.mjs')).requestH1
  const prefix = '/hf-' + randomUUID()
  let host = '',
    ok = false,
    closed = false
  const server = createServer({ maxHeaderSize: 65536 }, async (req, res) => {
    const reject = (code, message) => {
      if (res.destroyed) return
      if (res.headersSent) return res.destroy()
      res.writeHead(code, { 'content-type': 'application/json', connection: 'close' })
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message } }))
    }
    const suffix = req.url.slice(prefix.length)
    if (
      closed ||
      req.headers.host !== host ||
      req.httpVersion !== '1.1' ||
      req.headers.origin ||
      req.headers['sec-fetch-site'] ||
      !req.url.startsWith(prefix + '/') ||
      !allowed(vendor, req.method, suffix)
    )
      return reject(403, 'ty rejected this route')
    const ac = new AbortController()
    res.once('close', () => ac.abort())
    const combined = AbortSignal.any([signal, ac.signal])
    try {
      const headers = { ...filterHeaders(req.headers), 'accept-encoding': 'identity' }
      const response = await request(fixed + suffix, {
        method: 'POST',
        headers,
        body: req,
        signal: combined,
        proxy,
        onTransport: transportReporter(update),
      })
      if (response.statusCode >= 300 && response.statusCode < 400) {
        response.destroy()
        return reject(502, 'ty refused an upstream redirect')
      }
      const modelCall = suffix === '/responses' || suffix.split('?')[0] === '/v1/messages'
      if (response.statusCode >= 200 && response.statusCode < 300 && modelCall) ok = true
      if (
        modelCall &&
        response.statusCode === 200 &&
        !/^(?:application\/json|text\/event-stream)\b/i.test(response.headers['content-type'] || '')
      ) {
        update({ log: '上游返回 HTTP 200，但内容类型不是 JSON 或事件流，请核对服务地址。' })
      }
      res.writeHead(response.statusCode, filterHeaders(response.headers))
      await pipeline(response, res, { signal: combined })
    } catch {
      if (!combined.aborted)
        update({ log: 'HTTP/1.1 传输失败，请检查本机代理、服务连通性和证书。未回退直连。' })
      reject(502, 'ty HTTP/1.1 transport failed')
    }
  })
  server.on('connect', (_, socket) => socket.destroy())
  server.on('upgrade', (_, socket) => socket.destroy())
  server.on('clientError', (_, socket) => socket.destroy())
  server.maxConnections = 12
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  host = '127.0.0.1:' + server.address().port
  const close = () => {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', close)
    server.close()
    server.closeAllConnections()
  }
  if (signal.aborted) {
    close()
    signal.throwIfAborted()
  }
  signal.addEventListener('abort', close, { once: true })
  return { url: 'http://' + host + prefix, close, confirmed: () => ok }
}
