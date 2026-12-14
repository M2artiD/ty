// @failureMode fail-closed
// One CLI process owns the session. This loopback surface only publishes its
// public view and submits a small set of typed intents to the CLI dispatcher.
import { createServer } from 'node:http'
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { lstatSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAppearanceStore } from './appearance.mjs'
import { createSkillSync } from './skill-sync.mjs'
import { parseAttachments } from './attachments.mjs'
import { extraCommands, advancedCommand } from './advanced-plan.mjs'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const types = {
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webp': 'image/webp',
}
const maxBody = 200 * 1024
// 24 MiB of original files, encoded as Base64, plus a bounded text envelope.
const maxUpload = 32 * 1024 * 1024 + maxBody + 4096
const maxSnapshot = 3 * 1024 * 1024
const maxStreams = 8
const maxReceipts = 8192
const validRevision = (value) => Number.isSafeInteger(value) && value >= 0
const validId = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const controls = new Set([
  ...extraCommands.map(name=>name.slice(1)),
  'pause',
  'mode',
  'agent',
  'provider',
  'model',
  'team',
  'brief',
  'plan',
  'demo',
  'meeting',
  'swarm',
  'single',
  'parallel',
  'note',
  'approve',
  'stop',
  'new',
  'compact',
  'skill',
  'role-skill',
  'set-skills',
  'auto-skills',
  'extra',
])
const secretField =
  /^(?:token|api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|password|authorization|cookie|secret|credentials|key|cmd|env|profile)$/i
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self'; script-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
}

function response(res, code, text, mime = 'application/json; charset=utf-8') {
  res.writeHead(code, { ...headers, 'Content-Type': mime })
  res.end(text)
}

function fail(res, status, error) {
  response(res, status, JSON.stringify({ error }))
}

function asset(path, res) {
  const file = path === '/' ? 'gui.html' : path.slice(1)
  if (
    path !== '/' &&
    path !== '/ty.svg' &&
    !/^\/assets\/[a-zA-Z0-9_-]+\.(?:js|css|svg|woff2|png|webp)$/.test(path)
  )
    return fail(res, 404, '地址不存在')
  let content
  try {
    if (
      !lstatSync(dist).isDirectory() ||
      (file.startsWith('assets/') && !lstatSync(join(dist, 'assets')).isDirectory())
    )
      throw Error()
    const target = join(dist, file)
    const stat = lstatSync(target)
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error()
    content = readFileSync(target)
  } catch {
    return fail(res, 404, path === '/' ? '缺少控制台页面，请先执行 npm run build' : '找不到资源')
  }
  response(res, 200, content, types[extname(file)])
}

// Returning before an oversized chunked request is consumed must not abort
// the socket before the client receives the rejection.
async function readCommand(req, workspaceRequest, codexRequest, limit, bridgeRequest, controlRequest) {
  let bytes = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > limit) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  if (controlRequest) {
    if (!data || Object.keys(data).sort().join() !== 'control,id,revision' ||
        !validRevision(data.revision) || typeof data.id !== 'string' || !validId.test(data.id) ||
        !data.control || typeof data.control !== 'object' || Array.isArray(data.control)) throw Error()
    return { id: data.id.toLowerCase(), revision: data.revision, control: data.control }
  }
  if (bridgeRequest) {
    if (
      !data ||
      Object.keys(data).sort().join() !== 'bridge,id,revision' ||
      !validRevision(data.revision) ||
      typeof data.id !== 'string' ||
      !validId.test(data.id) ||
      !data.bridge ||
      typeof data.bridge !== 'object' ||
      Array.isArray(data.bridge)
    )
      throw Error()
    return { id: data.id.toLowerCase(), revision: data.revision, bridge: data.bridge }
  }
  const isolated = data?.isolated
  if (isolated !== undefined) {
    if (typeof isolated !== 'boolean' || workspaceRequest || (codexRequest && data.action !== 'meet'))
      throw Error()
    delete data.isolated
  }
  const reference = data?.reference
  if (reference !== undefined) {
    if (
      !reference ||
      workspaceRequest ||
      (codexRequest && data.action !== 'meet') ||
      (!codexRequest && typeof data.line !== 'string')
    )
      throw Error()
    delete data.reference
  }
  const attachments = data?.attachments
  if (attachments !== undefined) {
    if (workspaceRequest || !Array.isArray(attachments) || !attachments.length || attachments.length > 6)
      throw Error()
    if (codexRequest && data.action !== 'meet') throw Error()
    delete data.attachments
    if (Buffer.byteLength(JSON.stringify(data)) > maxBody) return null
  } else if (bytes > maxBody) return null
  if (codexRequest) {
    if (!data || !validRevision(data.revision) || typeof data.id !== 'string' || !validId.test(data.id))
      throw Error()
    const { id, revision, ...codex } = data
    return { id: id.toLowerCase(), revision, codex, attachments, reference, isolated }
  }
  if (!data || Array.isArray(data) || Object.keys(data).length !== 3) throw Error()
  const { id, line, revision } = data
  if (workspaceRequest) {
    if (!validRevision(revision) || typeof id !== 'string' || !validId.test(id) || !data.workspace)
      throw Error()
    return { id: id.toLowerCase(), workspace: data.workspace, revision }
  }
  if (
    typeof id !== 'string' ||
    !validId.test(id) ||
    !validRevision(revision) ||
    typeof line !== 'string' ||
    !line.trim() ||
    line.length > (advancedCommand(line) ? 61000 : 32000) ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(line)
  )
    throw Error()
  const trimmed = line.trim()
  if (trimmed.startsWith('!')) throw Error()
  if (trimmed.startsWith('/')) {
    const name = trimmed.slice(1).split(/\s/, 1)[0]
    if (!controls.has(name)) throw Error()
    if (reference && !advancedCommand(line) && !['meeting', 'swarm', 'parallel', 'single'].includes(name)) throw Error()
    if (attachments && !advancedCommand(line) && !['meeting', 'swarm', 'parallel', 'single', 'note'].includes(name)) throw Error()
    if (name === 'extra' && !/^\/extra\s+(?:on|off)$/.test(trimmed)) throw Error()
    if (
      name === 'auto-skills' &&
      !/^\/auto-skills (?:(?:single|plan|build|review|extra|final) )?(?:on|off)$/.test(trimmed)
    )
      throw Error()
    if (
      name === 'set-skills' &&
      !/^\/set-skills (?:all|single|plan|build|review|extra|final)=[\p{L}\p{N}\p{M}_.-]+(?:,[\p{L}\p{N}\p{M}_.-]+){0,5}$/u.test(
        trimmed,
      )
    )
      throw Error()
    if (
      !advancedCommand(line) && !['note', 'approve', 'meeting', 'swarm', 'parallel', 'single'].includes(name) &&
      /[\r\n]/.test(trimmed)
    )
      throw Error()
  }
  return { id: id.toLowerCase(), line, revision, attachments, reference, isolated }
}

function snapshot(read) {
  const state = read()
  if (!validRevision(state?.revision)) throw Error()
  const json = JSON.stringify(state, (key, value) => (secretField.test(key) ? undefined : value))
  if (Buffer.byteLength(json) > maxSnapshot) throw Error()
  return json
}

async function appearanceRoute(req, res, store) {
  const method = req.method
  const params = new URL(req.url, 'http://localhost').searchParams
  const key = params.get('key')
  if (params.size > 1 || (params.size && (!key || key.length > 100))) return fail(res, 400, '无效的外观设置')
  const send = (data) => response(res, 200, JSON.stringify(data))
  try {
    if (method === 'GET') {
      if (!key) return send(store.read())
      const data = store.get(key)
      if (!data) return fail(res, 404, '没有这张图片')
      return response(res, 200, data.bytes, data.mime)
    }
    if (method === 'DELETE' && key) return send(store.reset(key))
    const mime = req.headers['content-type']
    const image = method === 'PUT' && !!key
    if (!image && !(method === 'POST' && !key)) return fail(res, 405, '外观请求方法错误')
    if (
      req.headers['content-encoding'] ||
      (image
        ? !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mime)
        : mime !== 'application/json')
    )
      return fail(res, 415, '不支持的文件格式')
    const limit = image ? (key === 'wallpaper' ? 24 : 4) * 1024 * 1024 : 1024
    if (Number(req.headers['content-length']) > limit) {
      req.resume()
      return fail(res, 413, '图片或设置过大')
    }
    let size = 0
    const chunks = []
    for await (const data of req.iterator({ destroyOnReturn: false })) {
      size += data.length
      if (size > limit) {
        req.resume()
        return fail(res, 413, '图片或设置过大')
      }
      chunks.push(data)
    }
    const bytes = Buffer.concat(chunks)
    if (image) return send(store.put(key, mime, bytes))
    const values = JSON.parse(bytes.toString('utf8'))
    if (!values || Object.keys(values).sort().join(',') !== 'dim,theme')
      return fail(res, 400, '只接受主题和暗度')
    return send(store.setTheme(values.theme, values.dim))
  } catch (e) {
    if (e.code) return fail(res, 500, '无法访问本机外观文件，请检查目录与空间')
    return fail(res, 400, '外观设置或图片无效，请核对文件格式、大小及选项')
  }
}

export async function startGui({
  port = 0,
  read,
  dispatch,
  workspaceAction,
  codexAction,
  bridgeAction,
  controlAction,
  onSkillCatalog,
  acceptReference,
  appearanceHome,
  receiptLimit = maxReceipts,
} = {}) {
  if (!Number.isSafeInteger(receiptLimit) || receiptLimit < 1 || receiptLimit > maxReceipts)
    throw Error('回执缓存大小无效')
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('控制台端口必须是 0 到 65535 的整数')
  if (typeof read !== 'function' || typeof dispatch !== 'function') throw Error('控制台需要会话和指令处理器')
  const token = randomBytes(32).toString('hex')
  // A port can be reused between GET /api/gui and the EventSource handshake.
  // Correlate snapshots with their server instance, never with the capability.
  const streamId = randomBytes(16).toString('hex')
  const frameFor = json => 'id: ' + streamId + '\ndata: ' + json + '\n\n'
  const appearance = createAppearanceStore(appearanceHome)
  const clients = new Set()
  const receipts = new Map()
  const skillRequest = createSkillSync({busy:()=>{
    const state=read()
    return closing || state.busy || state.write || state.workspace?.picking || state.accountPending
  }})
  let uploading = false
  let parsing = false
  let timer, closing
  function publish() {
    if (!clients.size || timer || closing) return
    timer = setTimeout(() => {
      timer = null
      if (!clients.size || closing) return
      let frame
      try {
        frame = frameFor(snapshot(read))
      } catch {
        for (const client of clients) client.end()
        return
      }
      for (const client of clients) {
        if (client.writableNeedDrain) {
          // Skip intermediate states under load. Always send the latest
          // complete snapshot when the stream can accept new frames.
          if (!client.listeners('drain').includes(publish)) client.once('drain', publish)
        } else client.write(frame)
      }
    }, 50)
    timer.unref()
  }
  async function serve(req, res) {
    const { method, url, headers: h, headersDistinct: values } = req
    const here = server.address()?.port
    if (closing) return fail(res, 503, '控制台已经关闭')
    if (values.host?.length !== 1 || !['127.0.0.1:' + here, 'localhost:' + here].includes(h.host))
      return fail(res, 403, '仅允许本机访问')
    const origin = 'http://' + h.host
    if (
      (h.origin !== undefined && h.origin !== origin) ||
      (h['sec-fetch-site'] && h['sec-fetch-site'] !== 'same-origin' && url !== '/')
    )
      return fail(res, 403, '禁止跨站访问')
    if (method === 'GET' && url === '/api/gui') {
      const json = snapshot(read)
      return response(res, 200, '{"token":"' + token + '","streamId":"' + streamId + '","state":' + json + '}')
    }
    if (method === 'GET' && url === '/api/events') {
      if (clients.size >= maxStreams) return fail(res, 429, '已达到控制台连接上限')
      const json = snapshot(read)
      res.writeHead(200, {
        ...headers,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'X-Accel-Buffering': 'no',
      })
      clients.add(res)
      res.once('close', () => clients.delete(res))
      res.write(frameFor(json))
      return
    }
    const visual = url === '/api/appearance' || url.startsWith('/api/appearance?')
    const receipt = method === 'GET' && url.startsWith('/api/receipt/') && url.slice(13)
    const tasks = method === 'GET' && url === '/api/tasks' && typeof controlAction === 'function'
    if (method === 'GET' && !visual && !receipt && !tasks) return asset(url, res)
    const workspaceRequest = url === '/api/workspace' && typeof workspaceAction === 'function'
    const codexRequest = url === '/api/codex' && typeof codexAction === 'function'
    const bridgeRequest = url === '/api/bridge' && typeof bridgeAction === 'function'
    const controlRequest = url === '/api/control' && typeof controlAction === 'function'
    const skillsRequest = url === '/api/skills' && typeof onSkillCatalog === 'function'
    if (
      !visual && !receipt && !tasks &&
      (method !== 'POST' || (url !== '/api/command' && !workspaceRequest && !codexRequest && !bridgeRequest && !controlRequest && !skillsRequest))
    )
      return fail(res, 404, '地址不存在')
    const provided = h['x-ty-gui']
    if (
      (method !== 'GET' && h.origin !== origin) ||
      typeof provided !== 'string' ||
      !/^[0-9a-f]{64}$/.test(provided) ||
      !timingSafeEqual(Buffer.from(provided), Buffer.from(token))
    )
      return fail(res, 403, '会话未授权，请刷新页面')
    if (visual) return appearanceRoute(req, res, appearance)
    // Polling a read-only projection must not occupy a command receipt or
    // compete with a user's stop/approval action. Check both sides of the read.
    if (tasks) {
      const project = h['x-ty-project']
      if (!project || project !== read().workspace?.id) return fail(res, 409, '请重新打开当前项目的任务中心')
      const result = await controlAction({ action: 'tasks' })
      if (closing || res.destroyed) return
      if (project !== read().workspace?.id) return fail(res, 409, '工作区已切换')
      return response(res, 200, JSON.stringify(result))
    }
    // Only a task acknowledgement is queryable. Never replay arbitrary API
    // results (especially OAuth links, handoff content and account responses).
    if (receipt) {
      const item = validId.test(receipt) && receipts.get(receipt)
      if (!item || item.project !== read().workspace?.id) return fail(res, 404, '没有此任务回执')
      if (item.pending) return response(res, 202, '{"pending":true}')
      if (!item.turnId) return fail(res, 404, '没有此任务回执')
      return response(res, 200, JSON.stringify({ ok: true, turnId: item.turnId }))
    }
    if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type'] || '') || h['content-encoding'])
      return fail(res, 415, '仅接受 UTF-8 JSON')
    if (skillsRequest) {
      // Do not cache preview bodies in the stream, receipts or session state.
      const project = h['x-ty-project']
      if (!project || project!==read().workspace?.id) return fail(res,409,'工作区已变化，请重新打开技能管理')
      if (!h['content-length'] || Number(h['content-length'])>2048) return fail(res,413,'技能请求过大')
      const chunks=[]
      for await (const chunk of req) chunks.push(chunk)
      if (closing || project!==read().workspace?.id) return fail(res,409,'工作区已变化')
      let op
      try {op=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(chunks)))}
      catch {return fail(res,400,'无效的技能请求')}
      try {
        const result=skillRequest(op)
        if(op.action==='scan')onSkillCatalog(result)
        return response(res,200,JSON.stringify(result))
      } catch(error){
        return fail(res,400,error.code?'无法读取本机技能，请检查目录':error.message)
      }
    }
    const length = Number(h['content-length'])
    const large = length > maxBody
    const limit = workspaceRequest || bridgeRequest ? 16384 : controlRequest ? maxBody : large ? maxUpload : maxBody
    if (length > limit) return fail(res, 413, '请求过大，附件合计最多 24 MiB')
    if (large && (uploading || parsing)) return fail(res, 409, '已有附件正在处理，请稍后再试')
    if (large) uploading = true
    let command
    try {
      command = await readCommand(req, workspaceRequest, codexRequest, limit, bridgeRequest, controlRequest)
    } catch {
      if (large) return fail(res, 413, '附件格式无效或请求过大')
      return fail(res, 400, '不支持该指令或请求格式无效')
    } finally {
      if (large) uploading = false
    }
    if (!command) return fail(res, 413, '请求过大')
    if (closing) return fail(res, 503, '控制台已经关闭')
    const { id, line, revision } = command
    const digest = createHash('sha256').update(JSON.stringify(command)).digest('hex')
    const previous = receipts.get(id)
    if (previous) {
      if (previous.digest !== digest) return fail(res, 409, '请求编号已被其他内容使用')
      // A retry may outlive the revision it advanced, but not a switch to another project.
      if ((line || codexRequest) && previous.project !== read().workspace?.id)
        return fail(res, 409, '工作区已切换，请核对当前任务')
      return response(res, previous.code, previous.json)
    }
    const current = read()
    if (
      current.revision !== revision &&
      !(
        workspaceRequest &&
        command.workspace.action === 'external' &&
        command.workspace.source === current.workspace?.id
      )
    )
      return fail(res, 409, '终端状态已变化，请核对后重试')
    // Expired settings/command receipts are safe to discard only when their
    // *original* revision can no longer be executed. Keep accepted turn IDs,
    // pending work and external terminal requests for this server's lifetime.
    if (receipts.size >= receiptLimit) {
      const target = Math.floor(receiptLimit * 0.875)
      for (const [key, old] of receipts) {
        if (old.staleAfter < current.revision && !old.pending && !old.turnId) receipts.delete(key)
        if (receipts.size <= target) break
      }
    }
    const emergency = (line && /^\/(?:stop|approve|pause)(?:\s|$)/.test(line.trim())) || command.codex?.action === 'cancel'
    const full = receipts.size >= receiptLimit
    if (full && !emergency) return fail(res, 429, '任务回执已满。请先结束当前任务、导出对话，再开启新会话。')
    // No await from revision check through receipt insertion. A model can run
    // in the background; only the CLI may advance its state or grant writes.
    // An omitted choice uses the server's audience default; false means explicit sharing.
    const intent = { isolated: command.isolated }
    const project = current.workspace?.id
    let turnId, code = 200,
      json = '{"ok":true}'
    try {
      let material
      if (controlRequest) {
        const { project: source, ...operation } = command.control
        if (!project || source !== project) throw Error('请核对工作区后再试')
        // Never retain configuration responses, diagnostics or Git summaries.
        receipts.set(id, { digest, code: 409, staleAfter: revision, json: '{"error":"请刷新控制面板"}' })
        const result = await controlAction(operation)
        if (closing || res.destroyed) return
        if (read().workspace?.id !== source) throw Error('工作区已切换，请重新打开面板')
        const body = JSON.stringify(result)
        if (Buffer.byteLength(body) > maxSnapshot) throw Error('返回内容过长，请缩小范围')
        return response(res, 200, body)
      }
      if (bridgeRequest) {
        receipts.set(id, { digest, code: 409, staleAfter: revision, json: '{"error":"请重新打开交接记录"}' })
        const result = await bridgeAction(command.bridge)
        if (closing || res.destroyed) return
        if (read().workspace?.id !== command.bridge.project) throw Error('项目已切换，请重新打开交接记录')
        const body = JSON.stringify(result)
        if (Buffer.byteLength(body) > maxSnapshot) throw Error('交接内容过长，请缩短后重试')
        return response(res, 200, body)
      }
      let ref
      if (command.reference) {
        if (
          !acceptReference ||
          current.busy ||
          current.write ||
          current.workspace?.picking ||
          current.accountPending
        )
          return fail(res, 409, '请先结束当前操作，再带入对话')
        ref = acceptReference(command.reference)
      }
      if (command.attachments) {
        const note = line && /^\/note\s/.test(line.trim())
        if (note && (!current.busy || current.turns?.at(-1)?.mode !== 'meeting'))
          return fail(res, 409, '当前没有可补充附件的会议')
        if (
          parsing ||
          (current.busy && !note) ||
          current.write ||
          current.workspace?.picking ||
          current.accountPending
        )
          return fail(res, 409, '请先结束当前任务、附件处理或授权操作')
        if (codexRequest && command.codex.source !== current.workspace?.id)
          return fail(res, 409, '工作区已变化，请核对后再发送附件')
        receipts.set(id, { digest, project, pending: true, code: 409, json: '{"error":"附件正在处理"}' })
        const controller = new AbortController()
        const abort = () => controller.abort()
        res.once('close', abort)
        parsing = true
        try {
          if (res.destroyed) {
            receipts.delete(id)
            return
          }
          material = await parseAttachments(command.attachments, { signal: controller.signal })
        } finally {
          delete command.attachments
          parsing = false
          res.off('close', abort)
        }
        // The picker or another tab may have changed projects while the
        // parser was running. Never dispatch into the new session.
        if (closing || res.destroyed) {
          receipts.delete(id)
          return
        }
        if (read().revision !== revision) throw Error('解析期间终端状态发生变化，未发送附件，请重新确认')
      }
      if (ref) material = { ...(material || { files: [], images: [], text: '' }), reference: ref }
      if (workspaceRequest || codexRequest) {
        if (!full) receipts.set(id, { digest, project, pending: true, code: 409, json: '{"error":"请求正在处理"}' })
        const result = await (codexRequest ? codexAction(command.codex, material, intent) : workspaceAction(command.workspace))
        if (codexRequest && command.codex.action === 'meet') turnId = result?.turnId
        json = JSON.stringify(result)
      } else {
        const task = dispatch(line.trim(), material, intent)
        if (task?.accepted) {
          receipts.set(id, { digest, project, pending: true, code: 409, json: '{"error":"等待受理"}' })
          const result = await task.accepted
          turnId = result.turnId
          json = JSON.stringify(result)
        } else if (material) await task
        else if (task?.catch) task.catch(() => publish())
      }
    } catch (e) {
      code = 400
      const detail = String(e?.message || '')
      const safe =
        detail.length <= 180 &&
        /[\p{Script=Han}]/u.test(detail) &&
        !/[\r\n\\]|:\/\/|secret|key|auth|token|cookie|sk-|password|bearer|[a-z0-9_-]{32,}/i.test(detail)
      json = JSON.stringify({ error: safe ? detail : '终端未接受此操作，请检查终端状态与权限' })
    }
    // OAuth URLs must never be cached as replayable command responses.
    const sensitive = codexRequest && ['link', 'copy'].includes(command.codex.action)
    // At capacity the only admitted commands target the current gate/run and
    // advance its revision. Never displace that run's receipt to cache them.
    const staleAfter = command.workspace?.action === 'external' ? undefined : revision
    if (!full) receipts.set(
      id,
      sensitive
        ? { digest, project, staleAfter, code: 409, json: '{"error":"请在发起登录的窗口重新点击复制"}' }
        : { digest, code, json, project, turnId, staleAfter },
    )
    publish()
    response(res, code, json)
  }
  const server = createServer(
    { requestTimeout: 12000, headersTimeout: 8000, maxHeaderSize: 16384 },
    (req, res) => {
      serve(req, res).catch(() => {
        if (!res.headersSent) fail(res, 503, '无法读取会话状态')
        else res.destroy()
      })
    },
  )
  server.maxConnections = 32
  server.on('upgrade', (_, s) => s.destroy())
  server.on('connect', (_, s) => s.destroy())
  try {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
  } catch (e) {
    if (e.code === 'EADDRINUSE') throw Error('控制台端口 ' + port + ' 已被占用，请指定其他端口')
    throw Error('控制台无法监听本机端口')
  }
  const actual = server.address().port
  const keepAlive = setInterval(() => {
    for (const client of clients) if (!client.writableNeedDrain) client.write(': keep-alive\n\n')
  }, 15000)
  keepAlive.unref()
  function close() {
    if (closing) return closing
    closing = new Promise((resolve) => {
      clearInterval(keepAlive)
      clearTimeout(timer)
      for (const client of clients) client.end()
      clients.clear()
      receipts.clear()
      server.close(resolve)
      server.closeAllConnections()
    })
    return closing
  }
  return {
    url: 'http://127.0.0.1:' + actual,
    port: actual,
    publish,
    close,
    get connected() {
      return clients.size > 0
    },
    get processing() {
      return uploading || parsing
    },
  }
}
