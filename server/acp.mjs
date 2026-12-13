// @failureMode fail-closed
// A small ACP v1 stdio agent. Only CLI startup options can select a provider,
// grant access to an excerpt or enable storage. No client-supplied commands.
import { randomUUID } from 'node:crypto'
import packageInfo from '../package.json' with { type: 'json' }
import { isAbsolute, resolve } from 'node:path'
import { services, status, redact } from './services.mjs'
import { manageProfile, cancelProfileLogin } from './profiles.mjs'
import { validate } from './engine.mjs'
import { executeTask } from './task-runner.mjs'
import { createTurn, reduceTurn, makeSession, history } from '../session.mjs'
import { roleName } from '../workflow.mjs'
import { createBridge } from './bridge.mjs'
import { readFrames } from './bridge-command.mjs'
import { setTimeout as sleep } from 'node:timers/promises'

const textBlock = (text) => ({ type: 'text', text })

export async function serveAcp(cwd, options, input = process.stdin, output = process.stdout) {
  const sandbox = !!options.demo || !options.provider
  const providers = services()
  const provider = providers.get(sandbox ? 'codex' : options.provider)
  const sessions = new Map()
  let initialized = false,
    active = null,
    open = true
  const bridge = createBridge({
    project: () => ({ id: 'acp', path: cwd }),
    providers,
    turns: () => [],
    changed() {},
    busy: () => !!active,
    recording: !!options['record-handoff'],
  })
  const send = (msg) => {
    if (open) output.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  }
  const answer = (id, result) => send({ id, result })
  const error = (id, code, message) => send({ id, error: { code, message } })
  const stop = () => {
    active?.controller.abort()
    cancelProfileLogin(providers)
  }
  const update = (sessionId, update) => send({ method: 'session/update', params: { sessionId, update } })
  const say = (sid, text) => update(sid, { sessionUpdate: 'agent_message_chunk', content: textBlock(text) })
  async function prompt(id, sid, promptText, signal) {
    const session = sessions.get(sid)
    let turn
    const closeCalls = () => {
      for (const [key, n] of Object.entries(turn?.nodes || {})) {
        if (n.state === 'running')
          update(sid, {
            sessionUpdate: 'tool_call_update',
            toolCallId: turn.id + '-' + key,
            status: 'failed',
          })
      }
    }
    try {
      if (!provider) throw Error()
      if (!sandbox && provider.parent === 'codex') {
        let result = await manageProfile(providers, { action: 'check', alias: provider.alias })
        while (result.pending) {
          await sleep(100, undefined, { signal })
          result = await manageProfile(providers, { action: 'state' })
        }
      }
      signal.throwIfAborted()
      const refs = options.from ? await bridge.from(options.from) : null
      signal.throwIfAborted()
      const data = {
        id: randomUUID(),
        mode: 'swarm',
        config: makeSession(status(providers)).config,
        prompt: promptText,
        demo: sandbox,
        write: false,
        context: history(session.turns),
        autoSkills: !!options['auto-skills'],
      }
      for (const node of Object.values(data.config)) {
        node.provider = provider.id
        if (options.model) node.model = options.model
      }
      const material = refs ? { reference: refs, files: [], images: [], text: '' } : undefined
      const request = validate(data, providers, { material })
      turn = createTurn(data)
      if (refs) turn.sources = refs.map(({ id, source, label }) => ({ id, source, label }))
      await executeTask(request, {
        id: data.id,
        warn: (message) => say(sid, message + '\n'),
        cwd,
        services: providers,
        signal,
        send: (e) => {
          turn = reduceTurn(turn, e)
          if (!e.id || !e.state) return
          const toolCallId = turn.id + '-' + e.id
          if (e.state === 'running')
            update(sid, {
              sessionUpdate: 'tool_call',
              toolCallId,
              title: 'ty · ' + roleName('swarm', e.id),
              kind: 'think',
              status: 'in_progress',
            })
          if (e.state === 'done' || e.state === 'failed')
            update(sid, {
              sessionUpdate: 'tool_call_update',
              toolCallId,
              status: e.state === 'done' ? 'completed' : 'failed',
            })
        },
      })
      signal.throwIfAborted()
      turn = reduceTurn(turn, { end: 'done' })
      session.turns = [...session.turns.slice(-4), turn]
      say(sid, redact(turn.nodes.final.text, providers))
    } catch {
      if (turn) {
        closeCalls()
        turn = reduceTurn(turn, { end: signal.aborted ? 'stopped' : 'failed' })
      }
      if (!signal.aborted) say(sid, '蜂群未能完成任务。请检查本机账号、模型、交接来源与技能配置。')
    }
    if (turn) {
      const saved = bridge.finish(turn)
      if (!signal.aborted && saved) say(sid, '\n\n交接记录 · ty bridge read ' + saved)
      if (!signal.aborted && bridge.state().error) say(sid, '\n\n' + bridge.state().error)
    }
    answer(id, { stopReason: signal.aborted ? 'cancelled' : turn?.state === 'done' ? 'end_turn' : 'refusal' })
  }
  function handle(bytes) {
    let msg
    try {
      msg = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes))
    } catch {
      return error(null, -32700, 'Parse error')
    }
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string')
      return error(null, -32600, 'Invalid request')
    const { id, method, params } = msg
    if (id === undefined) {
      if (method === 'session/cancel' && active && active.sid === params?.sessionId) stop()
      return
    }
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) return error(null, -32600, 'Invalid id')
    if (method === 'initialize' && !initialized) {
      if (!Number.isSafeInteger(params?.protocolVersion)) return error(id, -32602, 'Invalid protocol')
      initialized = true
      return answer(id, {
        protocolVersion: 1,
        agentInfo: { name: 'ty', title: sandbox ? 'Team Yield · 离线演示' : 'Team Yield', version: packageInfo.version },
        agentCapabilities: {
          loadSession: false,
          promptCapabilities: { image: false, audio: false, embeddedContext: false },
        },
        authMethods: [],
      })
    }
    if (!initialized) return error(id, -32002, 'Not initialized')
    if (method === 'session/new') {
      if (
        typeof params?.cwd !== 'string' ||
        !isAbsolute(params.cwd) ||
        resolve(params.cwd) !== cwd ||
        !Array.isArray(params.mcpServers) ||
        params.mcpServers.length
      )
        return error(id, -32602, 'Use the configured project directory with an empty mcpServers array')
      if (sessions.size >= 16) return error(id, -32000, 'Session limit reached')
      const sessionId = randomUUID()
      sessions.set(sessionId, { turns: [] })
      return answer(id, { sessionId })
    }
    if (method !== 'session/prompt') return error(id, -32601, 'Method not found')
    if (active) return error(id, -32000, 'A turn is already running')
    const sid = params?.sessionId,
      blocks = params?.prompt
    if (
      !sessions.has(sid) ||
      !Array.isArray(blocks) ||
      blocks.some((b) => b?.type !== 'text' || typeof b.text !== 'string')
    )
      return error(id, -32602, 'A session and text blocks are required')
    const text = blocks
      .map((b) => b.text)
      .join('\n')
      .trim()
    if (!text || text.length > 32000) return error(id, -32602, 'Invalid prompt length')
    const item = (active = { sid, controller: new AbortController() })
    item.task = prompt(id, sid, text, item.controller.signal)
      .catch(() => error(id, -32603, 'Turn failed'))
      .finally(() => {
        active = null
      })
  }
  try {
    await readFrames(input, handle, () => error(null, -32600, 'Frame too large'), 200 * 1024)
  } finally {
    open = false
    stop()
    await active?.task
  }
}
