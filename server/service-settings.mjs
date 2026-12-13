// @failureMode fail-closed
import { addAccounts, forgetAccount, redact, setKey, status, validReportedModel } from './services.mjs'

const fields = new Map([
  ['services', ['action']],
  ['key', ['action', 'id', 'key']],
  ['import', ['action', 'accounts']],
  ['forget', ['action', 'id']],
])
const api = (p) => ['chat', 'messages', 'responses'].includes(p?.protocol)

// The target is fixed by the local service, never by the browser. A custom
// path can contain a tenant name or a private route. Only show the origin.
function originOf(base) {
  if (!base) return ''
  try {
    const url = new URL(base)
    if (url.username || url.password || url.search || url.hash) return ''
    if (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
      return url.origin
  } catch {}
  return ''
}

function describe(providers) {
  const rows = []
  for (const p of status(providers)) {
    if (!api(p)) continue
    const origin = originOf(p.base)
    const editable = !!origin && !p.parent && !!p.env
    const fallback = editable && process.env[p.env]
    rows.push({
      id: p.id,
      name: p.name,
      parent: p.parent,
      model: validReportedModel(p.model, providers) && !/^[a-z]:\/|:\/\//i.test(p.model) ? p.model : '',
      origin: redact(origin, providers),
      editable,
      hasKey: p.hasKey,
      hasEnvironment: !!fallback,
      usingEnvironment: !!fallback && providers.get(p.id).key === fallback,
    })
  }
  return { providers: rows }
}

// The caller authenticates the GUI session and verifies that the workspace is
// idle. Only in-memory API configuration is mutable through these actions.
export function serviceSettings(providers, command) {
  const keys = fields.get(command?.action)
  if (
    !keys ||
    Array.isArray(command) ||
    Object.keys(command).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(command, key))
  )
    throw Error('模型设置请求格式无效')
  function editable(id) {
    const p = providers.get(id)
    if (!api(p) || p.parent || !p.env || !originOf(p.base))
      throw Error('该服务尚未启用或不接受密钥，请检查服务配置')
  }
  switch (command.action) {
    case 'key':
      editable(command.id)
      setKey(providers, command)
      break
    case 'import':
      if (Array.isArray(command.accounts) && command.accounts.length <= 64)
        for (const item of command.accounts) editable(item?.provider)
      addAccounts(providers, command.accounts)
      break
    case 'forget':
      if (!api(providers.get(command.id))) throw Error('只能移除 API 命名账号')
      forgetAccount(providers, command.id)
      break
  }
  return describe(providers)
}
