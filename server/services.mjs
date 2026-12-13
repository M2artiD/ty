// @failureMode fail-closed
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, delimiter, isAbsolute } from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { usagePatch } from '../usage.mjs'
import { cliTransportIssue } from './cli.mjs'
import { selectProxy, transportReporter } from './gateway.mjs'
import { discoverCodexHomes } from './codex-homes.mjs'
import { checkImages, hideImageData, imageContent } from './image-input.mjs'

const api = (id, name, env, base, model, protocol = 'chat') => ({ id, name, env, base, model, protocol })
const catalog = [
  api('openai', 'OpenAI', 'OPENAI_API_KEY', 'https://api.openai.com/v1', 'gpt-6.1-terra', 'responses'),
  api(
    'anthropic',
    'Claude API',
    'ANTHROPIC_API_KEY',
    'https://api.anthropic.com/v1',
    'claude-sonnet-5-5',
    'messages',
  ),
  api(
    'gemini',
    'Gemini',
    'GEMINI_API_KEY',
    'https://generativelanguage.googleapis.com/v1beta/openai',
    'gemini-4-hydrogen',
  ),
  api('deepseek', 'DeepSeek', 'DEEPSEEK_API_KEY', 'https://api.deepseek.com', 'deepseek-flash'),
  api(
    'qwen',
    '通义千问',
    'DASHSCOPE_API_KEY',
    'https://dashscope.aliyuncs.com/compatible-mode/v1',
    'qwen-plus',
  ),
  api('kimi', 'Kimi', 'MOONSHOT_API_KEY', 'https://api.moonshot.ai/v1', 'kimi-k3.1-pro'),
  api('glm', '智谱 GLM', 'ZHIPU_API_KEY', 'https://open.bigmodel.cn/api/paas/v4', 'glm-5.4'),
  api('grok', 'Grok', 'XAI_API_KEY', 'https://api.x.ai/v1', 'grok-4.7'),
  api(
    'openrouter',
    'OpenRouter',
    'OPENROUTER_API_KEY',
    'https://openrouter.ai/api/v1',
    'openai/gpt-6.1-terra',
  ),
  api('ollama', 'Ollama', null, 'http://127.0.0.1:11434/v1', 'qwen3:8b'),
  api('custom', '自定义兼容接口', 'HIVE_API_KEY', '', ''),
]

export function findCLI(id) {
  // Never invoke a shell shim with task text. npm on Windows installs the real
  // executables or JS launchers next to the .cmd shims.
  const win = process.platform === 'win32'
  for (const dir of process.env.PATH.split(delimiter).filter(isAbsolute)) {
    const file = join(dir, id + (win ? '.exe' : ''))
    if (existsSync(file)) return [file]
    if (!win) continue
    const npm = join(dir, 'node_modules')
    const codex = join(npm, '@openai/codex/bin/codex.js')
    const claude = join(npm, '@anthropic-ai/claude-code/bin/claude.exe')
    const legacy = join(npm, '@anthropic-ai/claude-code/cli.js')
    if (id === 'codex' && existsSync(codex)) return [process.execPath, codex]
    if (id === 'claude' && existsSync(claude)) return [claude]
    if (id === 'claude' && existsSync(legacy)) return [process.execPath, legacy]
  }
}

function cli(id, name) {
  const cmd = findCLI(id)
  let version
  if (cmd) {
    try {
      version = execFileSync(cmd[0], [...cmd.slice(1), '--version'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 8000,
      }).match(/\d+\.\d+\.\d+/)?.[0]
    } catch {}
  }
  return { id, name, protocol: 'cli', cmd: version ? cmd : null, version, model: '' }
}

export function services() {
  const list = [
    cli('codex', 'Codex'),
    cli('claude', 'Claude Code'),
    cli('agy', 'Antigravity'),
    ...catalog.map((p) => ({ ...p, key: p.env ? process.env[p.env] : '' })),
  ]
  const custom = list.at(-1)
  if (process.env.HIVE_BASE_URL) {
    const url = new URL(process.env.HIVE_BASE_URL)
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(
        url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      )
    ) {
      throw Error('HIVE_BASE_URL 仅接受 HTTPS 或本机 HTTP 基址，不能包含凭据、查询参数或片段')
    }
    custom.base = url.href.replace(/\/+$/, '')
    custom.model = process.env.HIVE_MODEL || ''
  }
  for (const provider of list) provider.strictH1 = process.env.HIVE_HTTP1 !== '0'
  const result = new Map(list.map((p) => [p.id, p]))
  discoverProfiles(result, join(homedir(), '.hiveflow', 'profiles'))
  discoverCodexHomes(result)
  return result
}

// Only discover pre-provisioned CLI directories, never accept paths in imports.
// The CLI retains ownership of its credentials and performs authentication.
export function discoverProfiles(list, root) {
  for (const parent of ['codex', 'claude']) {
    const vendor = list.get(parent)
    const path = join(root, parent)
    if (!vendor?.cmd || !existsSync(path)) continue
    for (const d of readdirSync(path, { withFileTypes: true })) {
      if (!d.isDirectory() || d.isSymbolicLink() || !/^[a-zA-Z0-9_\p{Script=Han}]{1,20}$/u.test(d.name))
        continue
      const id = parent + '-' + d.name.toLowerCase()
      if (list.has(id)) throw Error('存在大小写重复的 CLI 配置名')
      list.set(id, {
        ...vendor,
        id,
        parent,
        alias: d.name,
        profile: join(path, d.name),
        name: vendor.name + ' · ' + d.name,
        ...(parent === 'codex' && { auth: 'unknown' }),
      })
    }
  }
}

// Opaque process-local generation, independent of the credential value.
// An alias removed and re-created points to another object, even if spelled
// identically. Old tabs can keep displaying past replies without forwarding them.
const generations = new WeakMap()
export function historyRoute(provider) {
  if (!provider) return null
  if (!generations.has(provider)) generations.set(provider, randomUUID())
  return generations.get(provider)
}
export function resetHistoryRoute(provider) {
  generations.delete(provider)
}

export function status(list) {
  return [...list.values()].map((provider) => {
    const { id, name, protocol, env, base, version, cmd, key, model, parent, alias, auth, strictH1, external } =
      provider
    const blockedReason = protocol === 'cli' && !!cmd && cliTransportIssue(parent || id, strictH1)
    return {
      id,
      name,
      protocol,
      historyRoute: historyRoute(provider),
      env,
      base,
      version,
      model,
      parent,
      alias,
      auth,
      ...(external && { external: true }),
      strictH1,
      ...(blockedReason && { blockedReason }),
      ready:
        protocol === 'cli'
          ? !blockedReason && !!cmd && (parent !== 'codex' || auth === 'chatgpt' || auth === 'other')
          : !!base && (!!key || id === 'ollama' || id === 'custom'),
      hasKey: !!key,
    }
  })
}

export function setKey(services, { id, key }) {
  const p = services.get(id)
  if (!p?.env || p.parent || !p.base || typeof key !== 'string' || (key && !/^[!-~]{1,2048}$/.test(key)))
    throw Error('无效的服务或密钥')
  const next = key || process.env[p.env] || ''
  if (p.key !== next) resetHistoryRoute(p)
  p.key = next
}

// Names are safe to display. Secrets never become client identifiers.
// Stage the whole batch first. No implicit updates, fallback or account rotation.
export function addAccounts(services, accounts) {
  if (
    !Array.isArray(accounts) ||
    !accounts.length ||
    accounts.length > 64 ||
    [...services.values()].filter((x) => x.parent && x.protocol !== 'cli').length + accounts.length > 100
  )
    throw Error('请一次导入 1–64 个账号，最多保留 100 个命名账号')
  const pending = new Map()
  for (const [index, entry] of accounts.entries()) {
    const bad = (msg) => {
      throw Error('第 ' + (index + 1) + ' 项 · ' + msg)
    }
    if (
      !entry ||
      typeof entry !== 'object' ||
      Object.keys(entry).some((k) => !['provider', 'name', 'apiKey', 'model'].includes(k))
    )
      bad('仅接受 provider、name、apiKey 和可选的 model')
    const p = services.get(entry.provider)
    if (!p?.env || p.parent || !p.base || p.protocol === 'cli')
      bad('请选择已知的 API 供应商，自定义接口须先配置基址')
    const { name, apiKey: key, model = p.model } = entry
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_\p{Script=Han}]{1,20}$/u.test(name))
      bad('别名限 1–20 位汉字、字母、数字或下划线')
    if (typeof key !== 'string' || !/^[!-~]{1,2048}$/.test(key) || key.startsWith('REPLACE_'))
      bad('请填写有效的 apiKey')
    if (typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,149}$/.test(model))
      bad('请填写有效的模型 ID')
    const id = p.id + '-' + name.toLowerCase()
    if (services.has(id) || pending.has(id)) bad('同一供应商下的账号别名重复，本次没有导入')
    pending.set(id, { ...p, id, parent: p.id, alias: name, name: p.name + ' · ' + name, key, model })
  }
  const all = new Map([...services, ...pending])
  for (const a of pending.values()) {
    if (
      [...all.values()].some(
        (p) =>
          p.key &&
          (a.alias === p.key ||
            a.model === p.key ||
            (p.key.length >= 8 && (a.alias.includes(p.key) || a.model.includes(p.key)))),
      )
    )
      throw Error('别名或模型 ID 中不能包含密钥')
  }
  for (const [id, p] of pending) services.set(id, p)
}

export function forgetAccount(services, id) {
  if (!services.get(id)?.parent || services.get(id)?.protocol === 'cli') throw Error('只能移除 API 命名账号')
  services.delete(id)
}

export function redact(value, services) {
  let text = hideImageData(String(value))
  for (const { key } of services.values()) if (key) text = text.replaceAll(key, '[已隐藏]')
  return text
    .replace(/\b(?:sk-|AIza|ghp_|github_pat_)[\w-]{10,}/g, '[已隐藏]')
    .replace(
      /((?:api[_-]?key|access[_-]?token|password|authorization|secret)\s*["']?\s*[:=]\s*["']?(?:Bearer\s+)?)[^\s"',}]+/gi,
      '$1[已隐藏]',
    )
}

export function validReportedModel(value, services) {
  return (
    typeof value === 'string' &&
    /^[a-z0-9][a-z0-9_./:@+-]{0,149}$/i.test(value) &&
    redact(value, services) === value
  )
}

export function requestFor(p, model, prompt, images = []) {
  checkImages(p, images)
  const headers = { 'content-type': 'application/json' }
  let endpoint = '/chat/completions'
  const content = images.length ? imageContent(p.protocol, prompt, images) : prompt
  const messages = [{ role: 'user', content }]
  let body = { model, messages }
  if (p.protocol === 'messages') {
    endpoint = '/messages'
    headers['anthropic-version'] = '2023-06-01'
    headers['x-api-key'] = p.key
    body.max_tokens = 8192
  } else {
    if (p.key) headers.authorization = 'Bearer ' + p.key
    if (p.protocol === 'responses') {
      endpoint = '/responses'
      body = { model, input: images.length ? messages : prompt, store: false }
    }
  }
  return { url: p.base + endpoint, headers, body }
}

export async function runAPI({ provider, model, prompt, signal, update, images = [], selector }) {
  const { url, headers, body } = requestFor(provider, model, prompt, selector ? [] : images)
  const options = { headers, body: JSON.stringify(body), method: 'POST', signal }
  let stream, status
  if (provider.strictH1) {
    const { requestH1 } = await import('./http1.mjs')
    stream = await requestH1(url, {
      ...options,
      proxy: selectProxy(),
      onTransport: transportReporter(update),
    })
    status = stream.statusCode
  } else {
    const res = await fetch(url, { ...options, redirect: 'error' }).catch(() => {
      throw Error('无法连接 ' + provider.name + '，请检查网络或本地服务是否已启动')
    })
    stream = res.body
    status = res.status
  }
  if (status < 200 || status >= 300) {
    if (provider.strictH1) stream.destroy()
    else await stream?.cancel()
    const help = {
      400: '确认模型 ID 和参数',
      401: '请检查密钥',
      403: '请检查账号权限',
      404: '请确认模型已开通或已下载',
      429: '请检查额度或稍后再试',
    }
    if (!selector && images.length && [400, 413, 415, 422].includes(status))
      throw Error('HTTP ' + status + ' · 图片请求被拒绝，请检查模型的视觉能力和附件限制')
    throw Error('HTTP ' + status + ' · ' + (help[status] || '上游请求失败'))
  }
  let size = 0
  const parts = []
  for await (const chunk of stream) {
    if ((size += chunk.length) > 4_000_000) throw Error('接口响应过大')
    parts.push(chunk)
  }
  let obj
  try {
    obj = JSON.parse(Buffer.concat(parts).toString('utf8'))
  } catch {
    throw Error('未收到有效的 JSON 响应，请检查服务地址')
  }
  const content =
    obj.choices?.[0]?.message?.content ??
    obj.output_text ??
    obj.content ??
    obj.output?.flatMap((row) => row.content || [])
  const text = Array.isArray(content)
    ? content
        .filter((b) => ['output_text', 'text'].includes(b.type))
        .map((b) => b.text)
        .join('\n')
    : content
  const patch = usagePatch(obj?.usage, provider.protocol)
  if (patch.usage) update(patch)
  if (validReportedModel(obj.model, [provider])) update({ actualModel: obj.model })
  if (typeof text !== 'string' || !text.trim()) throw Error('服务没有返回文本，请检查模型、额度和接口类型')
  const answer = hideImageData(text, selector ? [] : images)
  if (
    obj.status === 'incomplete' ||
    obj.stop_reason === 'max_tokens' ||
    obj.choices?.[0]?.finish_reason === 'length'
  ) {
    update({ text: answer })
    throw Error('模型输出达到限制，答案不完整')
  }
  return answer
}
