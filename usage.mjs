// @failureMode fail-soft
// Only reported integer counters are usable. null means "not reported" everywhere,
// including old sessions and providers that don't offer a token breakdown.
const fields = ['input', 'output', 'cached', 'cacheWrite', 'reasoning', 'total']
const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null)

function sum(parts) {
  const known = parts.map(count).filter((n) => n !== null)
  return known.length ? count(known.reduce((a, b) => a + b, 0)) : null
}

export function normalizeUsage(raw, protocol) {
  if (!raw || typeof raw !== 'object') return null
  const inputDetails = raw.input_tokens_details ?? raw.prompt_tokens_details
  const outputDetails = raw.output_tokens_details ?? raw.completion_tokens_details
  const cached = count(
    inputDetails?.cached_tokens ??
      raw.cached_input_tokens ??
      raw.cache_read_input_tokens ??
      raw.cache_read_tokens ??
      raw.prompt_cache_hit_tokens,
  )
  const cacheWrite =
    count(
      inputDetails?.cache_write_tokens ??
        raw.cache_creation_input_tokens ??
        raw.cache_write_input_tokens ??
        raw.cache_write_tokens,
    ) ?? sum([raw.cache_creation?.ephemeral_5m_input_tokens, raw.cache_creation?.ephemeral_1h_input_tokens])
  const reasoning = count(
    outputDetails?.reasoning_tokens ??
      raw.reasoning_output_tokens ??
      raw.thinking_tokens ??
      raw.reasoning_tokens,
  )
  const base = count(raw.input_tokens ?? raw.prompt_tokens)
  // In Anthropic Messages (including Claude Code), the three input counters
  // are disjoint. OpenAI, Codex, and Antigravity report cache as a subset.
  const anthropic = protocol === 'messages' || protocol === 'claude'
  const input = anthropic && base !== null ? sum([base, cached, cacheWrite]) : base
  let output = count(raw.output_tokens ?? raw.completion_tokens)
  const supplied = count(raw.total_tokens)
  // Some compatible endpoints separate reasoning from completion. Only
  // include it again if the explicit total proves this exact difference.
  if (
    supplied !== null &&
    input !== null &&
    output !== null &&
    reasoning !== null &&
    supplied - input - output === reasoning
  )
    output = count(output + reasoning)
  const total = supplied ?? (input !== null && output !== null ? count(input + output) : null)
  const usage = { input, output, cached, cacheWrite, reasoning, total }
  return fields.some((key) => usage[key] !== null) ? usage : null
}

// Snapshots replace the previous counters for a node. A stream of snapshots
// must never itself be summed. Sum only one current value per invocation.
export function usagePatch(raw, protocol) {
  const usage = normalizeUsage(raw, protocol)
  return usage ? { usage, tokens: usage.total } : {}
}

function unionMilliseconds(intervals) {
  let elapsed = 0
  let until = -Infinity
  for (const [a, b] of intervals.sort((first, second) => first[0] - second[0])) {
    elapsed += Math.max(0, b - Math.max(a, until))
    until = Math.max(until, b)
  }
  return elapsed
}

// Wall-clock output throughput across active calls. Concurrent time counts
// once, gaps (e.g. approval waits) don't count. This includes tools and
// upstream latency and does not claim to measure the model's decoding speed.
export function summarizeUsage(nodes, now = Date.now()) {
  const values = Object.fromEntries(fields.map((key) => [key, []]))
  const intervals = []
  const outputs = []
  let calls = 0
  for (const node of nodes) {
    if (
      !node ||
      node.demo ||
      node.state === 'queued' ||
      node.state === 'skipped' ||
      (node.state === 'stopped' && node.started == null && !node.usage && node.tokens == null)
    )
      continue
    calls++
    for (const key of fields) {
      const n = count(node.usage?.[key]) ?? (key === 'total' ? count(node.tokens) : null)
      if (n !== null) values[key].push(n)
    }
    const output = count(node.usage?.output)
    const start = count(node.started)
    const end = count(node.ended ?? (node.state === 'running' ? now : null))
    if (output !== null && start !== null && end !== null && end > start) {
      intervals.push([start, end])
      outputs.push(output)
    }
  }
  const counts = Object.fromEntries(fields.map((key) => [key, values[key].length]))
  counts.rate = outputs.length
  const duration = unionMilliseconds(intervals)
  const measured = sum(outputs)
  return {
    ...Object.fromEntries(fields.map((key) => [key, sum(values[key])])),
    rate: duration > 0 && measured !== null ? (measured * 1000) / duration : null,
    reported: counts.total,
    calls,
    counts,
  }
}

// Executor attempts are not transport receipts: one member may fail locally
// or send multiple requests. A prior unknown receipt may have no node at all.
export function executionUsage(nodes, attempted, unconfirmedReceipt = false) {
  const all = Object.entries(nodes)
  const prior = all.filter(([, node]) => node.reused).map(([, node]) => node)
  const fresh = all.filter(([id, node]) => !node.reused && attempted.has(id))
    // An interrupted attempt may be marked skipped by the display reducer.
    // It still counts here, and may have emitted a partial usage report.
    .map(([, node]) => ({ ...node, state: node.state === 'skipped' ? 'failed' : node.state }))
  const cumulative = summarizeUsage([...prior, ...fresh])
  const current = summarizeUsage(fresh)
  return {
    runToDate: {
      reported: cumulative.reported,
      unreportedObserved: cumulative.calls - cumulative.reported,
      total: cumulative.total,
      unconfirmedReceipt,
    },
    currentExecution: {
      attempts: attempted.size,
      reported: current.reported,
      unreported: attempted.size - current.reported,
      total: current.total,
    },
  }
}
