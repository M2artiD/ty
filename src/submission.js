// @failureMode fail-closed
// A lost response must not cause an automatic second model invocation. Keep
// only a digest, the original scope bit, revision and UUID in page memory.
// The user's draft can stay unchanged while a newer SSE snapshot causes
// omitHistory() to select a different scope. Query the original receipt first;
// never reuse its ID to transmit a modified scope.
export function submissions() {
  const unresolved = new Map()
  return async function submit({ endpoint, payload, revision, project, token, transport = fetch }) {
    const headers = { 'content-type': 'application/json', 'x-ty-gui': token }
    const task = endpoint === 'codex' ? payload.action === 'meet' :
      endpoint === 'command' && (!payload.line.trim().startsWith('/') ||
        /^\/(meeting|swarm|single|parallel)(?:\s|$)/.test(payload.line.trim()))
    const { isolated, ...draft } = payload
    const digest = task && Array.from(new Uint8Array(await crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(JSON.stringify([project, endpoint, draft])),
    ))).join('-')
    const prior = task && unresolved.get(digest)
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
        unresolved.delete(digest)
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
      unresolved.set(digest, intent)
      const previous = await reconcile()
      if (previous) return previous
      throw Error('未收到受理回执，草稿已保留。再次发送会先核对原请求。')
    }
    if (!res.ok) {
      if (prior && res.status === 409) {
        const previous = await reconcile()
        if (previous) return previous
      }
      if (task) unresolved.delete(digest)
      throw Error(result?.error || '请求未被接受')
    }
    if (task) unresolved.delete(digest)
    return result
  }
}
