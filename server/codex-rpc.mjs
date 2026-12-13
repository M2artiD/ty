// @failureMode fail-closed
// One short-lived, account-only stdio session. No thread, model request,
// automatic refresh, persisted OAuth URL or raw CLI diagnostics.
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { realpathSync } from 'node:fs'
import { checkProfilePath, cliEnvironment, terminate } from './cli.mjs'

const knownPlans = new Set([
  'free',
  'go',
  'plus',
  'pro',
  'prolite',
  'promax',
  'team',
  'business',
  'enterprise',
  'ent26',
  'self_serve_business_prolite',
  'self_serve_business_usage_based',
  'enterprise_cbp_automation',
  'enterprise_cbp_usage_based',
  'edu',
  'edu_plus',
  'edu_pro',
  'sci',
  'sci_plus',
])
const reached = new Set([
  'rate_limit_reached',
  'workspace_owner_credits_depleted',
  'workspace_member_credits_depleted',
  'workspace_owner_usage_limit_reached',
  'workspace_member_usage_limit_reached',
])
const authFields = new Set([
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
  'originator',
  'id_token_add_organizations',
  'codex_cli_simplified_flow',
  'prompt',
])
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const planOf = (type) => (knownPlans.has(type) ? type : null)
const diagnostic = (state, auth = null, plan = null) => ({
  state,
  auth,
  plan,
  windows: [],
  credits: null,
  checkedAt: Date.now(),
})

// Accept the registered Codex loopback flow only. Never accept a URL supplied
// by a web client or expose token, email, workspace or callback-result fields.
function authorizationUrl(raw) {
  if (
    typeof raw !== 'string' ||
    raw.length > 8192 ||
    !raw.startsWith('https://auth.openai.com/oauth/authorize?') ||
    /[\s\\#\x00-\x1f\x7f]/.test(raw)
  )
    return false
  const params = new URL(raw).searchParams
  const keys = [...params.keys()]
  if (new Set(keys).size !== keys.length || keys.some((key) => !authFields.has(key))) return false
  for (const value of params.values()) if (/[\x00-\x1f\x7f]/.test(value)) return false
  return (
    params.get('response_type') === 'code' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(params.get('client_id') || '') &&
    params.get('code_challenge_method') === 'S256' &&
    /^[a-zA-Z0-9_-]{43}$/.test(params.get('code_challenge') || '') &&
    /^[a-zA-Z0-9_-]{16,256}$/.test(params.get('state') || '') &&
    /^http:\/\/(?:localhost|127\.0\.0\.1):(?:1455|1457)\/auth\/callback$/.test(
      params.get('redirect_uri') || '',
    )
  )
}

function windowOf(value) {
  if (!record(value)) return null
  const { usedPercent, windowDurationMins: mins, resetsAt: seconds } = value
  if (!Number.isInteger(usedPercent) || usedPercent < 0 || usedPercent > 100) return null
  return {
    usedPercent,
    windowMinutes: Number.isSafeInteger(mins) && mins > 0 && mins <= 5256000 ? mins : null,
    resetAt: Number.isSafeInteger(seconds) && seconds > 0 && seconds < 253402300800 ? seconds * 1000 : null,
  }
}

function quotaOf(result, plan) {
  // Other buckets (e.g. code review) have their own limits. They do not
  // describe ordinary Codex usage and should never be substituted here.
  const bucket = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits
  const status = diagnostic('partial', 'chatgpt', plan)
  if (!record(bucket) || (bucket.limitId != null && bucket.limitId !== 'codex')) return status
  status.plan = planOf(bucket.planType) ?? plan
  status.windows = [bucket.primary, bucket.secondary].map(windowOf).filter(Boolean)
  const credits = bucket.credits
  if (record(credits) && typeof credits.unlimited === 'boolean') {
    const balance =
      typeof credits.balance === 'string' && /^-?\d{1,12}(?:\.\d{1,12})?$/.test(credits.balance)
        ? Number(credits.balance)
        : null
    if (credits.unlimited || balance !== null) status.credits = { balance, unlimited: credits.unlimited }
  }
  // An exhausted included window may still have paid fallback. Only use
  // explicit backend signals for ordinary usage. Never infer from timestamps.
  if (
    result.ordinaryUsageAllowed === false ||
    bucket.spendControlReached === true ||
    reached.has(bucket.rateLimitReachedType)
  )
    status.state = 'limited'
  else if (result.ordinaryUsageAllowed === true && (status.windows.length || status.credits))
    status.state = 'ok'
  return status
}

function exchange(provider, login, { signal, onUrl, timeoutMs }) {
  const duration = login ? 300000 : 30000
  const timeout = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, duration) : duration
  const fallback = () => (login ? false : diagnostic('unavailable'))
  if (
    signal?.aborted ||
    !provider?.cmd?.length ||
    (provider.parent || provider.id) !== 'codex' ||
    (login && (provider.parent !== 'codex' || provider.external || typeof onUrl !== 'function'))
  )
    return fallback()
  checkProfilePath(provider)
  const [exe, ...args] = provider.cmd
  const env = cliEnvironment(provider)
  const child = spawn(exe, [...args, 'app-server', '--stdio'], {
    cwd: provider.profile || homedir(),
    env,
    detached: process.platform !== 'win32',
    windowsHide: true,
    shell: false,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  return new Promise((resolve) => {
    let done = false,
      expected = 1,
      loginId,
      currentPlan,
      partial = false,
      bytes = 0,
      line = ''
    const finish = (value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      line = ''
      child.stdin.end()
      // EOF lets app-server release the loopback port and flush a successful
      // sign-in. Kill only this subprocess tree if the client fails to exit.
      if (child.pid && child.exitCode === null) {
        const kill = setTimeout(() => terminate(child), 600)
        kill.unref()
        child.once('close', () => clearTimeout(kill))
      }
      resolve(value)
    }
    const fail = () => finish(partial ? diagnostic('partial', 'chatgpt', currentPlan) : fallback())
    const abort = () => {
      if (!done) terminate(child)
      finish(fallback())
    }
    const timer = setTimeout(fail, timeout)
    signal?.addEventListener('abort', abort, { once: true })
    const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n')
    const handle = (msg) => {
      if (!record(msg) || done) return
      if ('method' in msg) {
        if (
          msg.method === 'account/login/completed' &&
          !('id' in msg) &&
          loginId &&
          msg.params?.loginId === loginId
        )
          finish(msg.params.success === true)
        return
      }
      if (msg.id !== expected || !expected) return
      if (msg.error || !record(msg.result)) {
        if (!login && !partial && msg.error?.code === -32601) return finish(diagnostic('unsupported'))
        return fail()
      }
      const result = msg.result
      if (expected === 1) {
        if (
          provider.profile &&
          result.codexHome != null &&
          realpathSync.native(result.codexHome) !== realpathSync.native(provider.profile)
        )
          return fail()
        send({ method: 'initialized' })
        expected = 2
        return send(
          login
            ? { method: 'account/login/start', id: 2, params: { type: 'chatgpt' } }
            : { method: 'account/read', id: 2, params: { refreshToken: false } },
        )
      }
      if (expected === 3) return finish(quotaOf(result, currentPlan))
      if (login) {
        if (
          result.type !== 'chatgpt' ||
          typeof result.loginId !== 'string' ||
          !result.loginId ||
          result.loginId.length > 256 ||
          !authorizationUrl(result.authUrl)
        )
          return fail()
        expected = 0
        loginId = result.loginId
        checkProfilePath(provider)
        return onUrl(result.authUrl)
      }
      const account = result.account
      if (account === null || (account === undefined && result.requiresOpenaiAuth === true))
        return finish(diagnostic(result.requiresOpenaiAuth === false ? 'unsupported' : 'signed-out'))
      if (!record(account) || typeof account.type !== 'string') return fail()
      if (account.type !== 'chatgpt')
        return finish(diagnostic('unsupported', account.type === 'apiKey' ? 'apiKey' : 'other'))
      partial = true
      currentPlan = planOf(account.planType)
      expected = 3
      send({ method: 'account/rateLimits/read', id: 3 })
    }
    child.once('error', fail)
    child.once('close', fail)
    child.stdin.on('error', fail)
    child.stdout.on('error', fail)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (done) return
      bytes += Buffer.byteLength(chunk)
      if (bytes > 2097152) return fail()
      try {
        const frames = (line + chunk).split('\n')
        line = frames.pop()
        for (const frame of frames) {
          if (done) break
          if (frame.trim()) handle(JSON.parse(frame))
        }
      } catch {
        fail()
      }
    })
    if (signal?.aborted) return abort()
    send({
      method: 'initialize',
      id: 1,
      params: { clientInfo: { name: 'ty', title: 'Team Yield', version: '1.0.0' } },
    })
  })
}

export async function startBrowserLogin(provider, options = {}) {
  try {
    return await exchange(provider, true, options)
  } catch {
    return false
  }
}

export async function probeAccount(provider, options = {}) {
  try {
    return await exchange(provider, false, options)
  } catch {
    return diagnostic('unavailable')
  }
}
