// @failureMode fail-closed
import { spawn, execFile } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join, dirname, basename, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { normalizeUsage, usagePatch, summarizeUsage } from '../usage.mjs'
import { openGateway, prepareClaude, selectProxy } from './gateway.mjs'
import { checkExternalCodexHome, defaultCodexHome } from './codex-homes.mjs'
import { checkImages, hideImageData, withImageFiles } from './image-input.mjs'

export function cliArgs(id, model, write, settingsRoot, codexHttps = false, localEndpoint, imagePaths = []) {
  if (id === 'agy')
    return [
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--mode',
      write ? 'accept-edits' : 'plan',
      ...(model ? ['--model', model] : []),
    ]
  if (!['codex', 'claude'].includes(id)) throw Error('无效的 CLI')
  const args =
    id === 'codex'
      ? [
          'exec',
          '--json',
          '--ephemeral',
          '--skip-git-repo-check',
          ...imagePaths.flatMap((path) => ['--image', path]),
          '--sandbox',
          write ? 'workspace-write' : 'read-only',
        ]
      : [
          '--print',
          '--verbose',
          '--output-format',
          'stream-json',
          '--no-session-persistence',
          '--strict-mcp-config',
          '--restricted',
          '--safe-mode',
          '--tools',
          write ? 'Read,Glob,Grep,Edit,Write' : 'Read,Glob,Grep',
          '--permission-mode',
          write ? 'acceptEdits' : 'plan',
          '--permission-prompts',
          'none',
        ]
  // Restricted mode ignores user settings by default. Pass only the selected
  // user's regular settings file to the CLI itself, never its contents.
  if (id === 'claude' && settingsRoot) {
    if (!isAbsolute(settingsRoot)) throw Error('Claude 配置目录必须使用绝对路径')
    const path = join(settingsRoot, 'settings.json')
    const settings = lstatSync(path, { throwIfNoEntry: false })
    if (settings?.isFile()) args.push('--settings', path)
  }
  // Per-process only. Codex selects its official API from its own login.
  // Never change the user's config.toml or replay an interrupted request.
  if (id === 'codex' && codexHttps) {
    const key = 'ty_https_' + randomUUID().replaceAll('-', '')
    const options = [
      'name="OpenAI"',
      'wire_api="responses"',
      'requires_openai_auth=true',
      'supports_websockets=false',
      'stream_max_retries=1',
      'request_max_retries=1',
    ]
    if (localEndpoint) {
      if (!/^http:\/\/127\.0\.0\.1:\d+\/hf-[a-f0-9-]{36}$/.test(localEndpoint)) throw Error('模型入口无效')
      options.push('base_url="' + localEndpoint + '"')
    }
    args.push('-c', 'model_provider="' + key + '"')
    for (const value of options) args.push('-c', 'model_providers.' + key + '.' + value)
  }
  if (model) args.push('--model', model)
  if (id === 'codex') args.push('-')
  return args
}

function commandLog(command, output, exit) {
  const exitCode = Number.isSafeInteger(exit) ? exit : null
  const log = [
    typeof command === 'string' ? command : '',
    typeof output === 'string' ? output : '',
    exitCode === null ? '' : 'exit ' + exitCode,
  ]
    .filter(Boolean)
    .join('\n')
  return { log, actionKind: 'terminal', exitCode }
}

function toolLog(name, path) {
  if (typeof name !== 'string' || !name) return null
  return { log: [name, typeof path === 'string' ? path : ''].filter(Boolean).join(' '), actionKind: 'tool' }
}

export function parseEvent(event) {
  if (event.event === 'init') return { actualModel: event.init?.model }
  if (event.event === 'step_update') {
    const step = event.step_update
    if (step?.step_type === 'tool' && step.state === 'DONE') {
      const info = step.tool_info
      const name = step.tool_name || info?.name
      const command = info?.parameters?.CommandLine
      if (name === 'run_command' && typeof command === 'string' && command.trim())
        return commandLog(command, info.output, info.exit_code)
      return toolLog(name) || {}
    }
    if (step?.step_type === 'agent_response') return { delta: step.text_delta }
  }
  if (event.event === 'result') {
    const r = event.result
    const metrics = usagePatch(r?.usage, 'agy')
    return r?.status === 'SUCCESS'
      ? { done: true, answer: r.response, ...metrics }
      : { error: r?.error || 'Antigravity 未完成', ...metrics }
  }
  const { type, item, usage } = event
  if (type === 'system' && event.subtype === 'init') return { actualModel: event.model }
  if (type === 'thread.started' || type === 'turn.started') return { actualModel: event.model }
  if (type === 'item.completed') {
    if (item?.type === 'agent_message') return { message: item.text }
    if (item?.type === 'command_execution')
      return commandLog(item.command, item.aggregated_output, item.exit_code)
    if (item?.type === 'file_change')
      return { log: '文件变更\n' + item.changes?.map((c) => c.path).join('\n'), actionKind: 'tool' }
  }
  if (type === 'assistant') {
    const content = event.message?.content || []
    const message = content
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n')
    const tools = content
      .filter((c) => c.type === 'tool_use')
      .map((c) => toolLog(c.name, c.input?.file_path))
      .filter(Boolean)
    return { message, tools, log: tools.map((t) => t.log).join('\n'), actualModel: event.message?.model }
  }
  if (type === 'turn.failed' || (type === 'result' && event.is_error))
    return {
      error: event.error?.message || event.result || 'CLI 执行失败',
      ...usagePatch(usage, type === 'result' ? 'claude' : 'codex'),
    }
  if (type === 'result' || type === 'turn.completed')
    return { done: true, answer: event.result, ...usagePatch(usage, type === 'result' ? 'claude' : 'codex') }
  if (type === 'error') return { warning: event.message }
  return {}
}

function stepMeter(vendor, update) {
  const seen = new Set()
  let partial = null
  return (raw, parsed) => {
    // Final usage is cumulative and supersedes all earlier step counters,
    // including when the CLI returned usage with a failed result.
    if (parsed.usage) {
      update({ usage: parsed.usage, tokens: parsed.tokens })
      return
    }
    if ((parsed.done || parsed.error) && partial?.total != null) {
      // Step totals cannot stand in for a missing final report.
      update({ usage: null, tokens: null })
      return
    }
    let key, usage
    if (vendor === 'claude' && raw.type === 'assistant') {
      // One request can yield multiple assistant fragments with the same
      // message ID. Their output_tokens is a placeholder until the result.
      key = raw.message?.id
      if (typeof key !== 'string' || !key) return
      usage = normalizeUsage(raw.message?.usage, vendor)
      if (!usage || usage.input === null) return
      usage.output = usage.reasoning = usage.total = null
    } else if (vendor === 'agy' && raw.event === 'step_update') {
      const step = raw.step_update
      if (step?.state !== 'DONE' || !Number.isSafeInteger(step.step_index)) return
      key = step.step_index
      usage = normalizeUsage(step.usage, vendor)
      if (!usage) return
    } else return
    if (seen.has(key)) return
    seen.add(key)
    const { input, output, cached, cacheWrite, reasoning, total } = summarizeUsage([
      { usage: partial },
      { usage },
    ])
    partial = { input, output, cached, cacheWrite, reasoning, total }
    update({ usage: partial, tokens: total })
  }
}

// A successful stop command is not an exit receipt. The caller still waits
// for its own child's close before completing the task or releasing resources.
export async function terminate(proc) {
  if (!proc.pid || proc.exitCode !== null || proc.signalCode != null) return false
  try {
    if (process.platform === 'win32') {
      return await new Promise((resolve) => {
        execFile(
          join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
          ['/pid', String(proc.pid), '/T', '/F'],
          { windowsHide: true, shell: false, timeout: 4000, maxBuffer: 65536 },
          (error) => resolve(!error),
        )
      })
    }
    process.kill(-proc.pid, 'SIGKILL')
    return true
  } catch {
    return false
  }
}

export function cliEnvironment(provider, source = process.env) {
  const env = { ...source }
  for (const key of Object.keys(env)) {
    if (
      /(_API_KEY|_AUTH_TOKEN|_ACCESS_TOKEN|_PASSWORD|_SECRET)$/i.test(key) &&
      !(provider.id === 'codex' && /^(CODEX|OPENAI)_API_KEY$/.test(key)) &&
      !(provider.id === 'claude' && /^ANTHROPIC_(API_KEY|AUTH_TOKEN)$/.test(key))
    )
      delete env[key]
    if (
      provider.profile &&
      /^(ANTHROPIC_|OPENAI_|CODEX_(HOME$|API_KEY$|ACCESS_TOKEN$|AUTH_|OAUTH_|WORKLOAD_IDENTITY|APP_SERVER_|REMOTE_)|CLAUDE_CONFIG_DIR$|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_USE_)/i.test(
        key,
      )
    )
      delete env[key]
  }
  if (provider.profile)
    env[provider.parent === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'] = provider.profile
  return env
}

// External references must still match the per-user registry. Managed aliases
// remain confined to the original tree. Neither may fall back to the default.
export function checkProfilePath(provider) {
  if (provider.parent !== 'codex') return
  if (provider.external) return checkExternalCodexHome(provider)
  if (!provider.profile || basename(provider.profile) !== provider.alias)
    throw Error('Codex 账号目录无效，请重新检查登录')
  let dir = provider.profile
  for (let i = 0; i < 4; i++) {
    let entry
    try {
      entry = lstatSync(dir)
    } catch {}
    if (!entry?.isDirectory() || entry.isSymbolicLink())
      throw Error('Codex 账号目录不可用，不会切换至默认账号')
    dir = dirname(dir)
  }
  if (defaultCodexHome(provider.profile, dir))
    throw Error('该目录已用作默认 Codex 账号，不能作为独立账号使用')
  try {
    const auth = lstatSync(join(provider.profile, 'auth.json'), { throwIfNoEntry: false })
    if (auth && (!auth.isFile() || auth.nlink !== 1)) throw Error()
  } catch {
    throw Error('独立 Codex 账号登录文件异常，不能使用链接')
  }
}

function codexTarget(provider, env, cwd, signal) {
  if (provider.auth === 'chatgpt') return Promise.resolve('https://chatgpt.com/backend-api/codex')
  const [exe, ...args] = provider.cmd
  return new Promise((resolve, reject) => {
    execFile(
      exe,
      [...args, 'login', 'status'],
      { env, cwd, signal, windowsHide: true, timeout: 12000, maxBuffer: 8192 },
      (error, stdout, stderr) => {
        const reply = stdout + '\n' + stderr
        if (!error && /Logged in using ChatGPT\b/i.test(reply))
          return resolve('https://chatgpt.com/backend-api/codex')
        if (!error && /Logged in using (?:an? )?API key\b/i.test(reply))
          return resolve('https://api.openai.com/v1')
        reject(Error('未能确认 Codex 登录类型，无法选择官方 HTTP/1.1 端点。请检查当前账号登录。'))
      },
    )
  })
}

// Use the same transport contract when scheduling the team and when executing
// an individual CLI directly. Program detection alone cannot establish this.
export function cliTransportIssue(vendor, strictH1) {
  if (strictH1 && !['codex', 'claude'].includes(vendor))
    return '此 CLI 没有可核验的 HTTP/1.1 入口，请使用对应 API。'
}

export async function runCLI(params) {
  const { provider, cwd, signal, update } = params
  signal.throwIfAborted()
  const images = params.selector || params.images === undefined ? [] : params.images
  checkImages(provider, images)
  checkProfilePath(provider)
  const env = cliEnvironment(provider)
  const vendor = provider.parent || provider.id
  const settingsRoot = vendor === 'claude' ? env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') : undefined
  let gateway
  try {
    if (provider.strictH1) {
      const issue = cliTransportIssue(vendor, provider.strictH1)
      if (issue) throw Error(issue)
      const proxy = selectProxy(env)
      const base =
        vendor === 'codex' ? await codexTarget(provider, env, cwd, signal) : prepareClaude(env, settingsRoot)
      gateway = await openGateway({ vendor, base, proxy, signal, update })
      if (vendor === 'claude') env.ANTHROPIC_BASE_URL = gateway.url
      // Keep the CLI's machine-local request off the external proxy.
      for (const name of ['NO_PROXY', 'no_proxy'])
        env[name] = [env[name], 'localhost', '127.0.0.1', '::1'].filter(Boolean).join(',')
    }
    signal.throwIfAborted()
    const answer = await withImageFiles(cwd, images, (paths) => {
      signal.throwIfAborted()
      return processCLI(params, env, vendor, settingsRoot, gateway?.url, paths)
    })
    if (gateway && !gateway.confirmed()) throw Error('未见受控的 HTTP/1.1 模型响应，请检查 CLI 与账号设置')
    return answer
  } finally {
    gateway?.close()
  }
}

// Classification has no reason to start plugin servers, web search or a shell.
// Keep normal delivery and account-specific configuration intact.
export function selectionArgs(vendor) {
  return vendor === 'codex' ? [
    '--disable', 'apps', '--disable', 'plugins',
    '--disable', 'shell_tool', '--disable', 'unified_exec',
    '-c', 'web_search="disabled"',
  ] : []
}

function processCLI(
  { provider, model, prompt, write, cwd, signal, update, selector, images, onCleanupUnconfirmed },
  env,
  vendor,
  settingsRoot,
  localEndpoint,
  imagePaths,
) {
  const [exe, ...prefix] = provider.cmd
  const clean = (value) => {
    let text = hideImageData(value, selector ? [] : images)
    for (const path of imagePaths) text = text.replaceAll(path, '[临时图片]')
    return text
  }
  return new Promise((resolve, reject) => {
    const child = spawn(
      exe,
      [
        ...prefix,
        ...(selector ? selectionArgs(vendor) : []),
        ...cliArgs(
          vendor,
          model,
          write,
          settingsRoot,
          provider.codexHttps || !!localEndpoint,
          localEndpoint,
          imagePaths,
        ),
      ],
      {
        cwd,
        env,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
      },
    )
    let stopping, deadline, uncertain = false
    function reportUnconfirmed() {
      if (uncertain) return
      uncertain = true
      onCleanupUnconfirmed?.()
    }
    const abort = () => {
      if (stopping) return
      // Notify while still waiting; a timeout never releases the writer.
      deadline = setTimeout(reportUnconfirmed, 5000)
      deadline.unref()
      stopping = terminate(child).then((ok) => { if (!ok) reportUnconfirmed() })
    }
    signal.addEventListener('abort', abort, { once: true })
    let answer = '',
      error = '',
      warning = '',
      done = false,
      outputSize = 0,
      lastPaint = 0,
      published = ''
    function publishText() {
      published = answer
      update({ text: clean(answer) })
    }
    child.stdin.on('error', () => {})
    child.stderr.resume()
    child.on('error', () => {
      if (stopping) reportUnconfirmed()
      else if (!child.pid) reject(Error('CLI 启动失败，请确认安装路径和版本'))
      else {
        error = 'CLI 运行异常'
        abort()
      }
    })
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    const meter = stepMeter(vendor, update)
    lines.on('line', (line) => {
      if (stopping) return
      if ((outputSize += line.length) > 16_000_000) {
        error = 'CLI 输出过大'
        abort()
        return
      }
      let e, raw
      try {
        raw = JSON.parse(line)
        e = parseEvent(raw)
      } catch {
        return
      }
      meter(raw, e)
      if (e.actualModel) update({ actualModel: e.actualModel })
      if (e.tools) for (const tool of e.tools) update({ ...tool, log: clean(tool.log) })
      else if (e.log) update({ log: clean(e.log), actionKind: e.actionKind, exitCode: e.exitCode })
      if (typeof e.delta === 'string' && e.delta) {
        answer += e.delta
        if (Date.now() - lastPaint > 250) {
          publishText()
          lastPaint = Date.now()
        }
      }
      if (typeof e.message === 'string' && e.message) {
        answer = e.message
        publishText()
      }
      if (e.error) error = e.error
      if (e.warning) warning = e.warning
      if (e.done) {
        done = true
        if (typeof e.answer === 'string' && e.answer.trim()) answer = e.answer
      }
    })
    child.on('close', async (code) => {
      signal.removeEventListener('abort', abort)
      clearTimeout(deadline)
      if (stopping) {
        await stopping
        if (uncertain) return reject(Object.assign(Error('成员停止未确认，请核对本机进程'), { name: 'UnconfirmedStop' }))
        if (signal.aborted) return reject(signal.reason)
      }
      if (code !== 0 || error || !done || !answer.trim()) {
        // A provider failure can race the 250 ms paint throttle. Keep the last
        // draft as partial text, but never publish late output after Stop.
        if (!stopping && !signal.aborted && answer && published !== answer) publishText()
        const problem = error || warning
        let detail
        if (!problem) {
          detail = !done
            ? '未收到完成事件，无法确认结果。请先核对本机记录，ty 未自动重发'
            : code !== 0
              ? '已收到完成事件，但 CLI 未正常退出。请先核对结果，ty 未自动重发'
              : '已收到完成事件，但没有可交付的文本'
        } else if (localEndpoint) {
          detail = /HTTP 200|invalid API response|proxy request failed/i.test(problem)
            ? '上游网关没有返回可用的模型结果。HTTP 200 仅代表收到了响应，请检查供应商网关。'
            : '请查看 HTTP/1.1 传输记录并检查登录与服务状态'
        } else detail = clean(problem).slice(0, 400)
        const exit = code === null ? '进程中断' : '退出码 ' + code
        reject(Error(provider.name + ' ' + exit + ' · ' + detail))
      } else resolve(clean(answer))
    })
    const input =
      vendor === 'agy' ? JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n' : prompt
    child.stdin.end(input, 'utf8')
  })
}
