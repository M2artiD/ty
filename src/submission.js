// @failureMode fail-closed
// A lost response must not cause an automatic second model invocation. Keep
// a per-session salted digest, original scope bit, revision and UUID only.
// The tab can reconcile an identical draft manually re-entered after a reload;
// there is no persistent draft, cross-tab queue or automatic replay.
// The user's draft can stay unchanged while a newer SSE snapshot causes
// omitHistory() to select a different scope. Query the original receipt first;
// never reuse its ID to transmit a modified scope.
import { isTaskLine } from '../server/advanced-plan.mjs'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

export function submissions(storage) {
  const unresolved = new Map()
  try { storage ??= globalThis.sessionStorage } catch { /* Private browsing: memory only. */ }
  function forget(key) {
    unresolved.delete(key)
    try { storage?.removeItem(key) } catch { /* Storage may be disabled. */ }
  }
  function restore(key) {
    if (unresolved.has(key)) return unresolved.get(key)
    let raw
    try { raw = storage?.getItem(key) } catch { return }
    if (raw == null) return
    try {
      const { id, revision, isolated } = JSON.parse(raw)
      if (typeof id === 'string' && uuid.test(id) && Number.isSafeInteger(revision) &&
          revision >= 0 && (isolated === undefined || typeof isolated === 'boolean'))
        return { id, revision, isolated }
    } catch { /* Never build a receipt URL from an unreadable marker. */ }
    forget(key)
    throw Error('原回执记录损坏，未重发。请先核对任务中心。')
  }
  return async function submit({ endpoint, payload, revision, project, token, transport = fetch, onRecovered }) {
    const headers = { 'content-type': 'application/json', 'x-ty-gui': token }
    const task = endpoint === 'codex' ? payload.action === 'meet' :
      endpoint === 'command' && isTaskLine(payload.line)
    const { isolated, ...draft } = payload
    const digest = task && 'ty:receipt:v1:' + Array.from(new Uint8Array(await crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(JSON.stringify([token, project, endpoint, draft])),
    )), byte => byte.toString(16).padStart(2, '0')).join('')
    const prior = task && restore(digest)
    const intent = prior || { id: crypto.randomUUID(), revision, isolated }
    const { id } = intent
    const accepted = (result) => result?.ok === true && typeof result.turnId === 'string' && result.turnId.trim()
    const reconcile = async () => {
      let reply, data
      try {
        reply = await transport('/api/receipt/' + id, { headers, signal: AbortSignal.timeout(8000) })
        if (reply.status === 404) return null
        if (reply.status === 200) data = await reply.json()
      } catch { /* An unreadable receipt is not a confirmed rejection. */ }
      if (accepted(data)) {
        forget(digest)
        onRecovered?.(data)
        return data
      }
      throw Error('受理结果待确认，草稿已保留。请稍后再次查询，勿另开窗口重发。')
    }
    if (prior) {
      const previous = await reconcile()
      if (previous) return previous
      if (prior.isolated !== isolated)
        throw Error('原任务尚无回执，历史范围已变化。未重发，请先核对任务中心和发送范围。')
    }
    // Persist the intent *before* dispatch: closing/reloading the page while
    // fetch is pending can prevent its error handler from ever running.
    if (task) {
      unresolved.set(digest, intent)
      try { storage?.setItem(digest, JSON.stringify(intent)) } catch { /* Memory fallback. */ }
    }
    let res, result
    try {
      res = await transport('/api/' + endpoint, {
        method: 'POST', headers,
        ...(task && { signal: AbortSignal.timeout(90000) }),
        body: JSON.stringify({ ...payload, revision: intent.revision, id }),
      })
      result = await res.json()
    } catch (e) {
      if (!task) throw e
    }
    // A server timeout or 5xx may be returned even after the task was accepted.
    // Treat malformed success payloads like lost responses, not new submissions.
    if (task && (!res || !result || res.status >= 500 || res.status === 408 || (res.ok && !accepted(result)))) {
      const previous = await reconcile()
      if (previous) return previous
      throw Error('未收到受理回执，草稿已保留。再次发送会先核对原请求。')
    }
    if (!res.ok) {
      if (prior && res.status === 409) {
        const previous = await reconcile()
        if (previous) return previous
      }
      if (task) forget(digest)
      throw Error(result?.error || '请求未被接受')
    }
    if (task) forget(digest)
    return result
  }
}
