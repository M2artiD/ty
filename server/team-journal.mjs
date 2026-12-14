// @failureMode fail-closed
// Teamwork is an explicit local recording mode. Only text artifacts, decisions,
// and a route digest survive; no process commands, API keys or write grants.
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { transaction, exited, checkOutput } from './task-store.mjs'
import { compileAdvanced, teamKey } from './advanced-plan.mjs'
import { redact } from './services.mjs'

const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const schema =
  'CREATE TABLE IF NOT EXISTS missions (id TEXT PRIMARY KEY, project TEXT NOT NULL, owner TEXT, pid INTEGER, modified INTEGER NOT NULL, state TEXT NOT NULL, payload TEXT NOT NULL, digest TEXT NOT NULL) STRICT'
class TeamError extends Error {}
function fail(reason) {
  throw new TeamError(reason)
}
const exists = (db) => db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='missions'").get()
const sizeCap = 8 * 1024 * 1024
function decode(row) {
  if (
    !row ||
    !teamKey(row.id) ||
    Buffer.byteLength(row.payload) > sizeCap ||
    row.digest !== hash([row.id, row.project, row.payload])
  )
    fail('未找到匹配的 Teamwork 记录或内容已更改')
  const payload = JSON.parse(row.payload)
  if (
    payload.version !== 1 ||
    !Array.isArray(payload.pending) ||
    !payload.receipts ||
    typeof payload.prompt !== 'string' ||
    !payload.options
  )
    fail('Teamwork 记录版本或内容不兼容')
  return payload
}
function status(row, journal) {
  if (row.state === 'running' && exited(row.pid))
    return journal.pending.length && !journal.demo ? 'uncertain' : 'interrupted'
  return row.state
}
// Upper bound on additional calls, excluding confirmed steps and unneeded
// revision rounds in milestones already accepted. Respect the original cap.
function unfilledTeamCalls(data, plan) {
  const pendingSteps = plan.stages
    .flat()
    .filter(({ id, milestone }) => !data.receipts[id] && (!milestone || milestone > data.completed)).length
  const picked = Object.keys(data.receipts).filter((id) => id.startsWith('pick_')).length
  return pendingSteps + Math.max(0, (data.selectors ?? 0) - picked)
}
export function remainingTeamCalls(data, plan, cap = data.cap) {
  return Math.max(0, Math.min(data.cap - data.attempts, cap - data.attempts, unfilledTeamCalls(data, plan)))
}
function safe(text, services) {
  try {
    checkOutput(text, null)
  } catch {
    fail('Teamwork 内容无效或可能含凭据，未保存')
  }
  if (redact(text, services) !== text) fail('Teamwork 内容包含敏感信息，已停止保存')
}
export function teamJournal(cwd, home = homedir()) {
  const access = (create, fn) => {
    try {
      return transaction(cwd, home, create, fn)
    } catch (e) {
      if (e instanceof TeamError) throw e
      throw Error('Teamwork 记录不可用，请检查内容、存储空间或本机项目与主目录的范围')
    }
  }
  function find(db, project, id) {
    if (!teamKey(id) || !exists(db)) fail('请核对 Teamwork 编号和项目')
    const row = db.prepare('SELECT * FROM missions WHERE id=? AND project=?').get(id, project)
    const data = decode(row)
    return { data, state: status(row, data), digest: row.digest }
  }
  function read(id) {
    const loaded = access(false, (db, project) => find(db, project, id))
    if (!loaded) fail('当前项目没有此 Teamwork 记录')
    return loaded
  }
  function list() {
    return (
      access(false, (db, project) => {
        if (!exists(db)) return []
        const out = []
        for (const row of db
          .prepare('SELECT * FROM missions WHERE project=? ORDER BY modified DESC LIMIT 80')
          .iterate(project)) {
          const data = decode(row)
          const plan = compileAdvanced('teamwork', data.options)
          out.push({
            id: row.id,
            state: status(row, data),
            updated: row.modified,
            completed: data.completed,
            milestones: data.options.milestones,
            rounds: data.options.rounds,
            workers: data.options.workers,
            attempts: data.attempts,
            confirmed: Object.keys(data.receipts).length,
            remainingCalls: remainingTeamCalls(data, plan),
            waitingUntil: data.due || null,
            cap: data.cap,
            retryAllowed:
              !data.pending.includes('final') &&
              !data.budget &&
              data.attempts + unfilledTeamCalls(data, plan) <= data.cap,
            uncertain: data.demo ? 0 : data.pending.length,
            demo: data.demo,
          })
        }
        return out
      }) || []
    )
  }
  // This view is explicitly requested, never included in SSE, team lists or
  // model history. GUI pages only receive one step's text per request.
  function report(id, step, full = false) {
    const { state, data } = read(id)
    const { options, receipts } = data
    const { stages } = compileAdvanced('teamwork', options)
    const labels = new Map(stages.flat().map((slot) => [slot.id, slot.label]))
    const entries = []
    for (const [key, label] of labels) {
      const item = receipts[key]
      if (!item || key.startsWith('pick_')) continue
      const { text, tokens } = item
      safe(text, new Map())
      entries.push({ id: key, label, tokens, ...((full || step === key) && { text }) })
    }
    if (step !== undefined && !entries.some((entry) => entry.id === step)) fail('没有已确认的该步骤')
    return {
      id,
      state,
      demo: data.demo,
      goal: data.prompt,
      completed: data.completed,
      milestones: options.milestones,
      attempts: data.attempts,
      remaining: Math.max(0, data.cap - data.attempts),
      uncertain: data.pending.length,
      waitingUntil: data.due,
      entries,
    }
  }
  function claim(request, services, runId, restoreChoices) {
    const { spec, resume, retry, digest: expected } = request.advanced
    const id = resume || runId
    const owner = randomUUID()
    if (!teamKey(id)) fail('Teamwork 编号格式无效')
    const { milestones, rounds, workers, goals, interval } = spec
    const options = { milestones, rounds, workers, ...(goals && { goals }), interval }
    const jobs = request.jobs.flat()
    const signature = hash([
      request.demo,
      options,
      request.review,
      jobs.map((j) => [
        j.id,
        j.role,
        j.provider.id,
        j.model,
        j.provider.protocol,
        j.provider.base,
        j.provider.profile,
        j.provider.key,
        j.provider.strictH1,
        j.task,
        j.skills?.map((s) => [s.name, s.text]),
      ]),
    ])
    safe(request.prompt, services)
    for (const goal of goals || []) safe(goal, services)
    const encode = (project, data) => {
      const raw = JSON.stringify(data)
      if (Buffer.byteLength(raw) > sizeCap) fail('团队记录超过本机容量上限，未启动后续阶段')
      return [raw, hash([id, project, raw])]
    }
    const data = access(true, (db, project) => {
      db.exec(schema)
      const fresh = {
        version: 1,
        options,
        prompt: request.prompt,
        signature,
        demo: request.demo,
        attempts: 0,
        selectors: jobs.filter((job) => job.selector).length,
        completed: 0,
        pending: [],
        receipts: {},
        due: null,
        budget: request.tokenBudget ?? null,
        cap: request.advanced.cap,
      }
      if (!resume) {
        db.prepare("INSERT INTO missions VALUES(?,?,?,?,?,'running',?,?)").run(
          id,
          project,
          owner,
          process.pid,
          Date.now(),
          ...encode(project, fresh),
        )
        return fresh
      }
      const { data, state, digest } = find(db, project, id)
      if (digest !== expected || data.signature !== signature || data.prompt !== request.prompt)
        fail('记录、演示状态、成员、模型、技能或审核策略已变化，未接续')
      if (!['paused', 'interrupted', 'uncertain', 'stopped'].includes(state))
        fail('此团队仍在运行或已结束，不能重复接续')
      if (data.pending.length && !data.demo) {
        if (!retry || data.pending.includes('final') || data.budget || request.tokenBudget)
          fail('有未确认的调用，未重发。请先核对上游记录，交付节点及有用量阈值的任务禁止重试')
        if (
          data.attempts + unfilledTeamCalls(data, request.advanced) >
          Math.min(data.cap, request.advanced.cap)
        )
          fail('原调用上限不足以覆盖重试和剩余阶段，未重新发送')
        data.retried = (data.retried || 0) + data.pending.length
      }
      // Verify all prior selection receipts before claiming the mission or
      // lowering its budget. A mismatch must not consume a resumable state.
      // Older v1 writers only saved the digest of [] for an M-number. Its
      // original meaning cannot be proven, even with today's matching code.
      const unboundHint = Object.entries(data.receipts).some(
        ([key, item]) => key.startsWith('pick_') && /^M\d+$/.test(item.text) && item.skills === hash([]),
      )
      if (unboundHint)
        fail('旧版记录只保存了手动技能编号，无法核验原入口，未接续。请查看原报告，核对已完成步骤后另建任务')
      try {
        restoreChoices?.(data.receipts)
      } catch {
        fail('接续时所选技能已变化或无法核验，请检查原技能和手动入口。未调度后续工作')
      }
      // Leave unknown sends marked until each retry actually reserves its
      // own slot. An interrupted resume must not silently grant another retry.
      if (data.demo) data.pending = []
      data.cap = Math.min(data.cap, request.advanced.cap)
      if (request.tokenBudget) data.budget = Math.min(data.budget ?? Infinity, request.tokenBudget)
      db.prepare(
        "UPDATE missions SET state='running',owner=?,pid=?,modified=?,payload=?,digest=? WHERE id=? AND project=?",
      ).run(owner, process.pid, Date.now(), ...encode(project, data), id, project)
      return data
    })
    function save(state = 'running') {
      const locked = state === 'running'
      const result = access(
        false,
        (db, project) =>
          db
            .prepare(
              "UPDATE missions SET state=?,owner=?,pid=?,modified=?,payload=?,digest=? WHERE id=? AND project=? AND owner=? AND state='running'",
            )
            .run(
              state,
              locked ? owner : null,
              locked ? process.pid : null,
              Date.now(),
              ...encode(project, data),
              id,
              project,
              owner,
            ).changes,
      )
      if (result !== 1) fail('团队记录无法更新，已阻止继续调度')
    }
    const retryable = new Set(retry ? data.pending : [])
    return {
      id,
      data,
      save,
      approve(text) {
        safe(text, services)
        const digest = createHash('sha256').update(text).digest('hex')
        if (data.approval && data.approval !== digest) fail('审批约束与原任务不同，不能接续')
        data.approval = digest
        data.approvedText = text
        save()
      },
      reserve(key) {
        if (
          data.attempts >= data.cap ||
          data.receipts[key] ||
          (data.pending.includes(key) && !retryable.has(key))
        )
          fail('团队已达调用上限或该步骤已被占用')
        data.attempts++
        if (!retryable.delete(key)) data.pending.push(key)
        save()
      },
      complete(key, receipt) {
        if (!data.pending.includes(key)) fail('未找到该成员的发送记录')
        safe(receipt.text, services)
        data.receipts[key] = receipt
        data.pending = data.pending.filter((k) => k !== key)
        try {
          save()
        } catch (e) {
          delete data.receipts[key]
          data.pending.push(key)
          throw e
        }
      },
      finish(state) {
        if (data.demo) data.pending = []
        save(data.pending.length ? 'uncertain' : state)
      },
    }
  }
  return { list, read, claim, report }
}
