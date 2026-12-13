// @failureMode fail-closed
// HTTP/1.1 CONNECT + verified origin TLS with only HTTP/1.1 advertised.
// The CONNECT request never carries origin headers. No alternate route on error.
import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import { isIP } from 'node:net'
import { once } from 'node:events'

const local = new Set(['127.0.0.1', 'localhost', '[::1]'])
const hostname = (url) => url.hostname.replace(/^\[|\]$/g, '')
const timeout = 20000
function parse(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    throw Error('HTTP/1.1 服务或代理地址未配置')
  }
  if (url.username || url.password || url.hash) throw Error('代理或模型地址不能包含凭据或片段')
  return url
}
function tunnel(target, raw, signal) {
  const proxy = parse(raw)
  if (proxy.protocol !== 'http:' || !local.has(proxy.hostname) || proxy.pathname !== '/' || proxy.search)
    throw Error('仅支持本机 HTTP/Mixed 代理，请设置 HIVE_PROXY')
  const address = target.hostname + ':' + (target.port || 443)
  return new Promise((resolve, reject) => {
    const connect = http.request({
      hostname: hostname(proxy),
      port: proxy.port || 80,
      agent: false,
      method: 'CONNECT',
      path: address,
      headers: { Host: address, 'Proxy-Connection': 'keep-alive' },
      signal,
    })
    const timer = setTimeout(() => connect.destroy(Error('CONNECT 超时')), timeout)
    connect.on('error', () => {
      clearTimeout(timer)
      reject(Error('无法连接本机代理，已停止，不回退直连'))
    })
    connect.on('connect', (res, socket, head) => {
      clearTimeout(timer)
      if (res.httpVersion !== '1.1' || res.statusCode !== 200 || head.length || signal?.aborted) {
        socket.destroy()
        reject(Error('本机代理未建立 HTTP/1.1 隧道（' + res.statusCode + '）'))
        return
      }
      resolve(socket)
    })
    connect.end()
  })
}

async function secureConnection(target, proxy, signal) {
  const socket = await tunnel(target, proxy, signal)
  const name = hostname(target)
  let secure
  try {
    signal?.throwIfAborted()
    secure = tls.connect({
      socket,
      host: name,
      servername: isIP(name) ? undefined : name,
      ALPNProtocols: ['http/1.1'],
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      checkServerIdentity: (_, cert) => tls.checkServerIdentity(name, cert),
    })
    const abort = () => secure.destroy(Error('连接中断'))
    const timer = setTimeout(abort, timeout)
    signal?.addEventListener('abort', abort, { once: true })
    try {
      await once(secure, 'secureConnect')
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    if (!secure.authorized || (secure.alpnProtocol && secure.alpnProtocol !== 'http/1.1'))
      throw Error('协议不匹配')
    return secure
  } catch {
    secure?.destroy()
    socket.destroy()
    throw Error('上游 TLS 握手或证书验证失败，未切换到其他协议')
  }
}

export async function requestH1(
  raw,
  { method = 'POST', headers = {}, body, signal, proxy, onTransport } = {},
) {
  signal?.throwIfAborted()
  const target = parse(raw)
  const localHttp = target.protocol === 'http:' && local.has(target.hostname)
  if (!localHttp && target.protocol !== 'https:') throw Error('非本机模型服务必须使用 HTTPS')
  if (!['GET', 'HEAD', 'POST'].includes(method)) throw Error('不支持的 HTTP 方法')
  const client = localHttp ? http : https
  let secure,
    agent = false
  if (!localHttp) {
    secure = await secureConnection(target, proxy, signal)
    agent = new https.Agent({ keepAlive: false, maxSockets: 1 })
    // One private, already authenticated connection per request. The Agent
    // must never resolve or open its own socket, including after a close.
    agent.createConnection = () => secure
  }
  try {
    signal?.throwIfAborted()
    const response = await new Promise((resolve, reject) => {
      const req = client.request(
        target,
        { method, agent, signal, headers: { ...headers, host: target.host, connection: 'close' } },
        resolve,
      )
      req.on('error', () => reject(Error('HTTP/1.1 请求失败，未使用其他路由')))
      req.on('upgrade', (_, s) => {
        s.destroy()
        reject(Error('禁止切换协议'))
      })
      if (body && typeof body.pipe === 'function') {
        const fail = () => req.destroy(Error('请求体中断'))
        body.once('error', fail)
        req.once('close', () => body.removeListener('error', fail))
        body.pipe(req)
      } else req.end(body)
    })
    if (response.httpVersion !== '1.1') {
      response.destroy()
      throw Error('上游响应不是 HTTP/1.1，已拒绝')
    }
    response.once('close', () => agent && agent.destroy())
    onTransport?.({
      httpVersion: response.httpVersion,
      proxyVersion: localHttp ? null : '1.1',
      alpn: secure?.alpnProtocol || null,
      statusCode: response.statusCode,
    })
    return response
  } catch (err) {
    if (agent) agent.destroy()
    secure?.destroy()
    throw err
  }
}
