// @failureMode fail-closed
// The task outlives its HTTP stream for a short grace period. A resume request
// only attaches a listener. It can never start a model or revive a closed gate.
import { executeTask } from './task-runner.mjs'
import { redact } from './services.mjs'

const disconnectGrace = 30000
const retention = 15 * 60000
const gateTimeout = 15 * 60000

function openStream(res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' })
  res.flushHeaders()
}
const write = (res, event) => {
  if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(event) + '\n')
}

export function runRegistry(cwd, providers, { grace = disconnectGrace, approvalLimit = gateTimeout, taskHome } = {}) {
  const active = new Map()
  const finished = new Map()
  const seen = new Set()
  const forget = (id) => {
    clearTimeout(finished.get(id)?.expiry)
    finished.delete(id)
  }
  function stop(id, reason) {
    const entry = active.get(id)
    if (!entry || entry.controller.signal.aborted) return
    entry.reason = reason
    entry.allow = null
    entry.controller.abort()
  }
  function subscribe(id, res, recover = false) {
    const entry = active.get(id)
    const record = entry || finished.get(id)
    if (!record) throw Error('本机没有这条任务的运行记录，可能服务已重启。未自动重发。')
    if (entry && entry.listeners.size >= 12) throw Error('连接此任务的页面过多')
    openStream(res)
    if (recover) write(res, { snapshot: record.snapshot })
    if (!entry) return res.end()
    clearTimeout(entry.timer)
    entry.listeners.add(res)
    res.on('close', () => {
      entry.listeners.delete(res)
      if (!entry.listeners.size && active.has(id)) {
        entry.timer = setTimeout(() => stop(id, '页面断线超过 30 秒，任务已中断'), grace)
        entry.timer.unref()
      }
    })
  }
  async function launch(id, sessionId, request, res) {
    if (seen.has(id)) throw Error('该任务已提交，拒绝重复执行。请恢复原任务。')
    if (sessionId !== undefined && (typeof sessionId !== 'string' || !/^[a-z0-9-]{10,50}$/.test(sessionId)))
      throw Error('会话编号无效')
    if (active.size >= 6) throw Error('正在运行的会话过多')
    for (const run of active.values()) {
      if (sessionId && run.sessionId === sessionId)
        throw Error('同一会话正在处理另一轮任务，请回到该会话查看。')
      if (request.write && run.write) throw Error('已有会话正在写入项目，请稍后重试')
    }
    const controller = new AbortController()
    const { signal } = controller
    const snapshot = { nodes: {}, notes: [], gate: null }
    const listeners = new Set()
    const entry = {
      sessionId,
      controller,
      snapshot,
      listeners,
      write: request.write,
      mode: request.mode,
      brief: request.brief,
      jobs: new Set(request.jobs.flat().map((job) => job.id)),
    }
    active.set(id, entry)
    seen.add(id)
    const send = (event) => {
      if (event.taskWarning) snapshot.taskWarning = event.taskWarning
      if (event.end) event.ended = Date.now()
      if (event.id) {
        const { id: key, log, ...updates } = event
        const node = (snapshot.nodes[key] ??= { logs: [] })
        Object.assign(node, updates)
        if (log) node.logs = [...node.logs, log].slice(-40)
      }
      if (event.gate) snapshot.gate = event.gate
      if (event.note) snapshot.notes.push(event.note)
      if (event.approved || event.end) snapshot.gate = null
      if (event.end) snapshot.terminal = { ...event }
      for (const client of listeners) write(client, event)
    }
    entry.send = send
    const approve = (plan) =>
      new Promise((resolve, reject) => {
        signal.throwIfAborted()
        const abort = () => {
          clearTimeout(entry.deadline)
          reject(Error('审批已结束'))
        }
        signal.addEventListener('abort', abort, { once: true })
        entry.deadline = setTimeout(() => stop(id, '等待确认超过 15 分钟，已撤销审批'), approvalLimit)
        entry.deadline.unref()
        entry.allow = (value) => {
          entry.allow = null
          clearTimeout(entry.deadline)
          signal.removeEventListener('abort', abort)
          resolve(value)
        }
        send({ gate: plan })
      })
    try {
      await executeTask(request, {
        id, taskHome,
        accepted: () => subscribe(id, res),
        warn: (taskWarning) => send({ taskWarning }),
        services: providers,
        cwd,
        signal,
        send,
        approve,
        getNotes: () => snapshot.notes,
      })
      signal.throwIfAborted()
      send({ end: 'done' })
    } catch (e) {
      if (!res.headersSent) {
        seen.delete(id)
        throw e
      }
      send(
        signal.aborted && e.name !== 'UnconfirmedStop'
          ? { end: 'stopped', error: entry.reason }
          : { end: 'failed', error: redact(e.message, providers) },
      )
    } finally {
      clearTimeout(entry.deadline)
      clearTimeout(entry.timer)
      entry.allow = null
      active.delete(id)
      if (res.headersSent) {
        const expiry = setTimeout(() => forget(id), retention)
        expiry.unref()
        finished.set(id, { snapshot, expiry })
        if (finished.size > 24) forget(finished.keys().next().value)
      }
      for (const client of listeners) client.end()
      listeners.clear()
    }
  }
  function approve({ id, plan }) {
    const run = active.get(id)
    if (!run?.allow || typeof plan !== 'string' || !plan.trim() || plan.length > 64000)
      throw Error('计划无效、已确认或任务已结束')
    run.allow(plan)
  }
  function note({ id, target, text, noteId }) {
    const run = active.get(id)
    if (!run || run.mode !== 'meeting' || run.controller.signal.aborted) throw Error('会议已结束或尚未开始')
    const { nodes, notes } = run.snapshot
    if (typeof noteId !== 'string' || !/^[a-z0-9-]{10,50}$/.test(noteId)) throw Error('缺少有效发言编号')
    const prior = notes.find((n) => n.noteId === noteId)
    if (prior) {
      if (
        typeof text !== 'string' ||
        prior.target !== target ||
        prior.text !== redact(text.trim(), providers)
      )
        throw Error('已有相同编号的不同发言，未覆盖原文')
      return
    }
    if (nodes.final?.started) throw Error('会议正在生成纪要，已停止接收发言')
    if (
      !['all', 'build', 'review', 'extra', 'final'].includes(target) ||
      (target !== 'all' && !run.jobs.has(target))
    )
      throw Error('无效的发言对象')
    if (nodes[(run.brief ? 'critique_' : 'reply_') + target]?.started)
      throw Error('该成员已开始最后一轮发言，请将补充发送给纪要员')
    if (typeof text !== 'string' || !text.trim() || text.length > 1000 || notes.length >= 8)
      throw Error('每场最多 8 条发言，每条 1–1000 字符')
    run.send({
      note: { target, text: redact(text.trim(), providers).slice(0, 1000), at: Date.now(), noteId },
    })
  }
  function shutdown() {
    for (const id of active.keys()) stop(id, '本机服务正在关闭')
    for (const id of finished.keys()) forget(id)
  }
  return { active, launch, subscribe, approve, note, stop, shutdown }
}
