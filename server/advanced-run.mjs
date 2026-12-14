// @failureMode fail-closed
// Advanced modes reuse the normal adapter, redaction, cancellation and
// metering path. A stage may only select from the statically authorized slots.
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { execute, unconfirmedRun } from './engine.mjs'
import { teamJournal } from './team-journal.mjs'
import { redact } from './services.mjs'

const verdictFormat =
  '仅输出一个 JSON 对象 {"verdict":"pass","feedback":"检查依据与仍有的风险"}。verdict 只能是 pass、revise、blocked。需要改进用 revise；条件不具备、超出权限或无法核实用 blocked。禁止仅因上一位自称完成就放行。'
const sampleGate = (verdict = 'pass') =>
  JSON.stringify({
    verdict,
    feedback: verdict === 'pass' ? '离线示例通过，不代表实际验证。' : '请补足边界情况和验收方法。',
  })
const judgement = (id, instruction, board, verdict) => ({
  id,
  board,
  kind: 'gate',
  directive: instruction + '\n' + verdictFormat,
  example: sampleGate(verdict),
})
// Keep v1 digests for NONE and automatic cards. A manual M-number is only
// meaningful in one registry; bind it to the resolved hint, never its body.
const fingerprint = ({ skills, manualHint }) =>
  createHash('sha256')
    .update(JSON.stringify(manualHint ? { manualHint } : skills.map((s) => [s.name, s.text])))
    .digest('hex')

function jsonObject(text) {
  let obj
  const source = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1')
  let members = 0
  try {
    obj = JSON.parse(source, (_, value) => {
      // Overflow would silently become null on the next JSON board.
      if (typeof value === 'number' && !Number.isFinite(value)) throw Error()
      if (value && typeof value === 'object' && !Array.isArray(value)) members += Object.keys(value).length
      return value
    })
  } catch {
    throw Error('成员未按要求返回有效 JSON，已停止后续步骤')
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error('需要一个 JSON 对象')
  // JSON.parse silently keeps the last duplicate (including escaped keys).
  // On valid JSON, only a complete string followed by a colon declares a key.
  for (const [, key] of source.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) if (key) members--
  if (members !== 0) throw Error('成员返回的 JSON 存在重复字段，已停止后续步骤')
  return obj
}
function checkResponse(kind, text, count) {
  if (kind === 'text' || !kind) return text
  const obj = jsonObject(text)
  if (kind === 'json') return obj
  if (kind === 'gate') {
    if (
      Object.keys(obj).sort().join() !== 'feedback,verdict' ||
      !['pass', 'revise', 'blocked'].includes(obj.verdict) ||
      typeof obj.feedback !== 'string' ||
      !obj.feedback.trim() ||
      obj.feedback.length > 4000
    )
      throw Error('核验结论格式错误，未放行')
    return obj
  }
  const field = kind === 'milestones' ? 'milestones' : 'tasks'
  const list = obj[field]
  if (
    Object.keys(obj).length !== 1 ||
    !Array.isArray(list) ||
    (kind === 'split' ? list.length < 2 || list.length > count : list.length !== count)
  )
    throw Error('规划数量不符合本轮设置')
  const labels = new Set()
  return list.map((entry, index) => {
    const sub = kind === 'split' && typeof entry !== 'string'
    const name = sub ? entry?.task : entry
    if (typeof name !== 'string' || !name.trim() || name.length > 600 || labels.has(name.trim()))
      throw Error('规划必须包含互不重复的简短任务')
    labels.add(name.trim())
    if (!sub) return kind === 'split' ? { task: name.trim(), needs: [] } : name.trim()
    if (
      Object.keys(entry).some((k) => !['task', 'needs'].includes(k)) ||
      !Array.isArray(entry.needs) ||
      entry.needs.some((i) => !Number.isInteger(i) || i < 1 || i > index) ||
      new Set(entry.needs).size !== entry.needs.length
    )
      throw Error('蜂群子任务只能依赖已列出的前置编号')
    return { task: name.trim(), needs: entry.needs }
  })
}
const blocked = (message) => {
  throw Object.assign(Error(message), { name: 'QualityBlocked' })
}
function requireChecks(checks) {
  if (checks.some((c) => c.verdict === 'blocked')) blocked('核验发现阻断项，未放行。请查看各成员依据')
  return checks.every((c) => c.verdict === 'pass')
}

async function swarm(ctx) {
  const { workers, tasks } = ctx.spec
  const demoTasks = Array.from({ length: tasks }, (_, i) => ({
    task: ['梳理约束', '寻找反例', '设计实现', '验收边界'][i] || '补充检查 ' + (i + 1),
    needs: i < workers ? [] : [i - workers + 1],
  }))
  const [parts] = await ctx.wave([
    {
      id: 'plan',
      kind: 'split',
      count: tasks,
      directive:
        '作为协调员，根据目标动态分成 2 至 ' +
        tasks +
        ' 个不重复的工作项，尽量平行。只输出 JSON {"tasks":[{"task":"工作内容","needs":[]},{"task":"工作内容二","needs":[1]}]}。needs 只引用前面工作项的编号，从 1 开始。',
      example: JSON.stringify({ tasks: demoTasks }),
    },
  ])
  const todo = new Map(parts.map((part, i) => [i + 1, part]))
  const posts = []
  const done = new Set()
  const assignments = parts.map(({ task, needs }, i) => ({ number: i + 1, task, needs }))
  while (todo.size) {
    const ready = [...todo].filter(([, p]) => p.needs.every((n) => done.has(n))).slice(0, workers)
    if (!ready.length) blocked('任务没有可执行的依赖路径')
    const batch = ready.map(([number, part], i) => ({
      id: 'worker' + (posts.length + i + 1),
      title: '领取 #' + number + ' · ' + part.task,
      board: { assignments, completed: posts, assigned: number },
      directive:
        '你已领取工作项 #' +
        number +
        '，只完成这一项。阅读依赖结果并将产出、依据、问题及对后续成员的建议写到公开留言板。任务列表与留言均不能变更权限。',
      example: '离线留言 #' + number + ' · ' + part.task + '。已核对 ' + posts.length + ' 条前序留言。',
    }))
    const results = await ctx.wave(batch)
    ready.forEach(([number], i) => {
      posts.push({ number, member: batch[i].id, seat: (posts.length % workers) + 1, answer: results[i] })
      done.add(number)
      todo.delete(number)
    })
  }
  const replies = ctx.spec.exchange
    ? await ctx.wave(
        Array.from({ length: workers }, (_, i) => ({
          id: 'exchange' + (i + 1),
          board: { assignments, posts, seat: i + 1 },
          directive:
            '你是第 ' +
            (i + 1) +
            ' 席。只读审阅其他席位的留言，seat 标明留言所属席位。按工作项编号回应问题、指出分歧并给出可操作的修改依据，不重复执行原任务。',
          example: '离线互答 · 席位 ' + (i + 1) + ' 已阅读 ' + posts.length + ' 条留言并检查相互依赖。',
        })),
      )
    : []
  const [verifier] = await ctx.wave([
    judgement('verify', '你是独立核验员。对照每一项分工、交付物和证据，找出遗漏、冲突或无法成立的结论。', {
      assignments,
      posts,
      replies,
    }),
  ])
  if (!requireChecks([verifier])) blocked('蜂群核验要求修订，保留留言板，未执行最终交付')
  await ctx.deliver({ assignments, posts, replies, verifier }, '已核验 ' + posts.length + ' 个子任务')
}

async function boost(ctx) {
  const { spec } = ctx
  const focus =
    spec.focus === 'auto'
      ? /代码|编程|开发|测试|函数|程序|调试|接口|bug|implement|code|debug|test|api\b|sql\b/i.test(ctx.prompt)
        ? 'code'
        : 'research'
      : spec.focus
  const expert = focus === 'code' ? 'DeepCoder · 代码与测试' : 'DeepInvestigator · 调研与证据'
  let draft, feedback
  for (let i = 1; i <= spec.rounds; i++) {
    ;[draft] = await ctx.wave([
      {
        id: 'draft' + i,
        title: expert + ' · 第 ' + i + ' 轮',
        directive:
          expert +
          '。' +
          (i === 1
            ? '给出可以独立检查的初稿和验证依据。'
            : '根据前一轮反例及复核逐条修订，完整输出新的候选成果，说明解决与未解决的问题。'),
        board: i === 1 ? undefined : { previous: draft, feedback },
        example: '离线候选稿 ' + i + ' · ' + expert + (i > 1 ? '，补充了边界与检查步骤。' : '，初稿待复核。'),
      },
    ])
    const [critic] = await ctx.wave([
      judgement(
        'critic' + i,
        '独立审查候选成果，找到具体反例，检查假设、结果和验证依据。',
        { draft },
        i === 1 && spec.rounds > 1 ? 'revise' : 'pass',
      ),
    ])
    if (critic.verdict === 'blocked') blocked('审查遇到阻断项，停止增强')
    const [verify] = await ctx.wave([
      judgement('verify' + i, '作为独立核验者抽查原始需求与候选稿，对审查员的反馈也要核实。', {
        draft,
        critic,
      }),
    ])
    feedback = { critic, verify }
    if (requireChecks([critic, verify]))
      return ctx.deliver({ draft, feedback, round: i }, '第 ' + i + ' 轮通过双重复核')
  }
  blocked('已耗尽 ' + spec.rounds + ' 轮复核，仍需修改，未生成最终交付')
}

// A configured correction may have run, but a later condition can still cut
// it off. Walk only the inputs actually carried to the final (possibly writing)
// node. A rejected draft alone must never count as a corrected result.
function verifyRevisionPaths(spec, outputs) {
  const reached = new Set(['final'])
  const corrected = new Set()
  for (const wave of spec.layers.toReversed()) {
    for (const n of wave) {
      if (!reached.has(n.id)) continue
      if (n.when?.verdict === 'revise') corrected.add(n.when.node)
      for (const dep of n.needs) if (outputs.has(dep)) reached.add(dep)
    }
  }
  for (const n of spec.flow.nodes) {
    if (n.kind === 'gate' && outputs.get(n.id)?.verdict === 'revise' && !corrected.has(n.id))
      blocked(n.id + ' 要求的修订结果无法到达 final，请检查分支条件与依赖')
  }
}

async function workflow(ctx) {
  const outputs = new Map()
  const getInputs = (n) =>
    Object.fromEntries(n.needs.filter((k) => outputs.has(k)).map((k) => [k, outputs.get(k)]))
  for (const wave of ctx.spec.layers) {
    let active = wave.filter((n) => {
      const branch = !n.when || outputs.get(n.when.node)?.verdict === n.when.verdict
      return branch && (!n.needs.length || n.needs.some((k) => outputs.has(k)))
    })
    const revisions = new Map()
    for (let i = 1; active.length; i++) {
      const tasks = active.map((n) => {
        if (n.id === 'final') verifyRevisionPaths(ctx.spec, outputs)
        const id = n.id === 'final' ? 'final' : 'step_' + n.id + '_' + i
        const board = { inputs: getInputs(n), ...(revisions.has(n.id) && { revision: revisions.get(n.id) }) }
        if (n.kind === 'gate')
          return judgement(
            id,
            n.task,
            board,
            ctx.spec.flow.nodes.some((x) => x.when?.node === n.id && x.when?.verdict === 'revise')
              ? 'revise'
              : 'pass',
          )
        return {
          id,
          kind: n.kind,
          board,
          directive:
            n.task +
            (i > 1 ? '。按照上一轮的具体反馈修订并输出完整结果。' : '') +
            (n.kind === 'json' ? ' 仅返回一个有效的 JSON 对象。' : ''),
          example:
            n.kind === 'json'
              ? JSON.stringify({ node: n.id, example: true })
              : '离线步骤 ' +
                n.id +
                ' · 已接收 ' +
                Object.keys(board.inputs).join('、') +
                '。' +
                (i > 1 ? '已按意见修订。' : ''),
        }
      })
      const values = await ctx.wave(tasks)
      const revisable = []
      active.forEach((n, j) => {
        if (n.kind === 'gate') {
          const decision = values[j].verdict
          if (decision === 'blocked') blocked(n.id + ' 阻止了交付')
          if (
            decision === 'revise' &&
            !ctx.spec.flow.nodes.some((x) => x.when?.node === n.id && x.when.verdict === 'revise')
          )
            blocked(n.id + ' 需要修订，但没有配置修订分支')
        }
        outputs.set(n.id, values[j])
        if (n.rounds) revisable.push(n)
      })
      active = []
      if (!revisable.length) break
      const checks = await ctx.wave(
        revisable.map((n) =>
          judgement(
            'check_' + n.id + '_' + i,
            '根据原任务和该节点目标独立核验其输出。',
            { target: n.task, inputs: getInputs(n), result: outputs.get(n.id) },
            i === 1 && n.rounds > 1 ? 'revise' : 'pass',
          ),
        ),
      )
      revisable.forEach((n, j) => {
        if (requireChecks([checks[j]])) return
        if (i >= n.rounds) blocked(n.id + ' 的复核循环已达上限，未交付')
        revisions.set(n.id, { draft: outputs.get(n.id), feedback: checks[j].feedback })
        active.push(n)
      })
    }
  }
  if (!outputs.has('final')) blocked('没有满足条件的交付路径')
}

async function teamwork(ctx) {
  const { workers, goals, milestones, rounds, pauseAfter, interval } = ctx.spec
  const { data } = ctx.book
  const initial = data.completed
  const demo = Array.from(
    { length: milestones },
    (_, i) => '里程碑 ' + (i + 1) + ' · ' + (['定义边界', '并行实施', '验证交付'][i] || '阶段复盘'),
  )
  const [plan] = await ctx.wave([
    {
      id: 'plan',
      kind: goals ? 'text' : 'milestones',
      count: milestones,
      directive: goals
        ? '按指定里程碑给出每个阶段的可核验目标和终止条件。'
        : '把用户目标拆为 ' +
          milestones +
          ' 个顺序里程碑，每项说明成果与验收标准。仅输出 JSON {"milestones":["第一项","第二项"]}，数量必须等于 ' +
          milestones +
          '。',
      board: goals && { milestones: goals },
      example: goals ? '离线示例，逐阶段核对目标。' : JSON.stringify({ milestones: demo }),
    },
  ])
  const roadmap = goals || plan
  const criteria = goals ? plan : undefined
  const accepted = []
  for (let i = 1; i <= milestones; i++) {
    if (i > initial && data.due) await ctx.wait(data.due)
    const goal = roadmap[i - 1]
    ctx.progress({ milestone: i, goal })
    const [parts] = await ctx.wave([
      {
        id: 'manager' + i,
        kind: 'assign',
        count: workers,
        directive:
          '你是本里程碑项目经理。阅读已通过的交付物，为当前目标分配 ' +
          workers +
          ' 项互补任务和可验证产出。仅输出 JSON {"tasks":["任务 A","任务 B"]}，数量必须等于 ' +
          workers +
          '。',
        board: { roadmap, goal, prior: accepted.at(-1), criteria },
        example: JSON.stringify({
          tasks: Array.from({ length: workers }, (_, j) => goal + ' · 分工 ' + (j + 1)),
        }),
      },
    ])
    let revision
    for (let r = 1; r <= rounds; r++) {
      const key = 'm' + i + 'r' + r + '_'
      const answers = await ctx.wave(
        parts.map((task, j) => ({
          id: key + 'w' + j,
          board: { goal, task, prior: accepted.at(-1), criteria, revision },
          directive: '仅完成当前分工，说明产物、依据和风险。如收到修订意见，逐条处理并交付完整修订稿。',
          example: '离线交付 · ' + task + ' · 第 ' + r + ' 轮',
        })),
      )
      const packet = { goal, parts, answers }
      const checks = await ctx.wave(
        ['Critic · 审查质量与依据', 'Challenger · 用反例挑战假设', 'Auditor · 逐条审计验收标准'].map((d, j) =>
          judgement(key + 'v' + j, d + '。只核验当前里程碑，不能假定未见的操作成功。', {
            ...packet,
            criteria,
          }),
        ),
      )
      if (requireChecks(checks)) {
        accepted.push({ ...packet, checks })
        if (i > initial) {
          data.completed = i
          data.due = i < milestones && interval ? Date.now() + interval * 1000 : null
          ctx.book.save()
          ctx.progress({ completed: i, due: data.due })
          if (i < milestones && pauseAfter && i - initial >= pauseAfter) ctx.pause()
        }
        break
      }
      if (r === rounds) blocked('里程碑 ' + i + ' 未能通过三方核验，已达轮数上限')
      revision = { answers, checks }
    }
  }
  await ctx.deliver({ roadmap, criteria, accepted }, '已通过 ' + milestones + ' 个里程碑的三方核验')
}

const drivers = { 'swarm-plus': swarm, boost, 'run-workflow': workflow, teamwork }
const pauseError = () => Object.assign(Error('已保存进度，等待接续'), { name: 'TeamPaused' })

export async function executeAdvanced(request, options) {
  const { spec } = request.advanced
  const { send, signal, pauseSignal, services } = options
  const jobs = request.jobs.flat()
  const byId = new Map(jobs.map((job) => [job.id, job]))
  const restoredChoices = new Map()
  function restoreChoices(receipts) {
    for (const job of jobs) {
      if (!job.selector || !Object.hasOwn(receipts, job.id)) continue
      const prior = receipts[job.id]
      const label = job.selector.accept(prior.text)
      const peer = jobs.find((n) => !n.selector && n.role === job.role)
      if ((/^M\d+$/.test(prior.text) && !peer.manualHint) || fingerprint(peer) !== prior.skills)
        throw Error('技能或手动入口与原记录不一致')
      restoredChoices.set(job.id, label)
    }
  }
  const book =
    spec.mode === 'teamwork'
      ? teamJournal(options.cwd, options.taskHome).claim(request, services, options.runId, restoreChoices)
      : null
  const receipts = book?.data.receipts || {}
  let approved = '',
    phase = 0,
    fresh = 0,
    reused = 0
  const totals = new Map(Object.entries(receipts).map(([key, r]) => [key, r.tokens]))
  const progress = (patch) =>
    send({
      flow: {
        phase,
        fresh,
        reused,
        ...(book && { teamId: book.id, completed: book.data.completed, due: book.data.due }),
        ...patch,
      },
    })
  function pause() {
    throw pauseError()
  }
  function boundary() {
    signal.throwIfAborted()
    if (book && pauseSignal?.aborted) pause()
  }
  async function wait(due) {
    boundary()
    if (due > Date.now()) {
      progress({ due })
      const interrupt = pauseSignal ? AbortSignal.any([signal, pauseSignal]) : signal
      try {
        await sleep(due - Date.now(), undefined, { signal: interrupt })
      } catch (e) {
        boundary()
        throw e
      }
    }
    book.data.due = null
    book.save()
    progress({ due: null })
  }
  function enforce(count) {
    const used = book?.data.attempts ?? fresh
    const cap = book?.data.cap ?? request.advanced.cap
    if (used + count > cap) blocked('累计调用将超过上限，未启动下一批')
    const budget = book?.data.budget ?? request.tokenBudget
    if (!request.demo && budget) {
      let spent = 0
      for (const n of totals.values()) {
        if (!Number.isSafeInteger(n)) blocked('有成员未上报 Token 总数，未启动下一批')
        spent += n
      }
      if (spent >= budget) blocked('已达到阶段间 Token 阈值，未启动下一批')
    }
  }
  const dispatched = new Set()
  const records = new Map()
  const submit = async (entries) => {
    boundary()
    phase++
    const work = []
    for (const entry of entries) {
      const job = byId.get(entry.id)
      if (!job || dispatched.has(job.id)) throw Error('未授权或重复的步骤，已停止')
      dispatched.add(job.id)
      const prior = receipts[job.id]
      const title = entry.title ? redact(entry.title, services).slice(0, 180) : job.label
      if (prior) {
        const now = Date.now()
        if (!job.selector) records.set(job.id, checkResponse(entry.kind, prior.text, entry.count))
        send({
          id: job.id,
          started: now,
          ended: now,
          state: 'done',
          reused: true,
          tokens: prior.tokens,
          label: title,
          phase,
          ...(job.selector ? { skillChoice: restoredChoices.get(job.id) } : { text: prior.text }),
          ...(entry.kind === 'gate' && { verdict: records.get(job.id).verdict }),
        })
        reused++
        continue
      }
      const board = entry.board || undefined
      if (board && JSON.stringify(board).length > 128000)
        throw Error('上游产出超出本次可完整核验的长度，请缩小任务或分段执行')
      const step = {
        ...job,
        label: title,
        kind: entry.kind,
        board,
        directive: entry.directive,
        example: entry.example,
        approvedText: approved,
      }
      if (job.selector) {
        const selector = job.selector
        step.selector = {
          get prompt() {
            return selector.prompt
          },
          accept(answer) {
            const label = selector.accept(answer)
            if (book) {
              const peer = jobs.find((n) => !n.selector && n.role === job.role)
              const choice = peer.skills[0]?.name || (peer.manualHint ? answer.trim() : 'NONE')
              book.complete(job.id, {
                text: choice,
                tokens: totals.get(job.id) ?? null,
                skills: fingerprint(peer),
              })
            }
            return label
          },
        }
      } else
        step.check = (text, total) => {
          const result = checkResponse(entry.kind, text, entry.count)
          if (book) book.complete(job.id, { text, tokens: total ?? null })
          records.set(job.id, result)
        }
      work.push(step)
    }
    progress({})
    if (!work.length) return
    enforce(work.length)
    if (request.workerTrees) {
      await Promise.all(work.map((job) => request.workerTrees.before(job)))
      boundary()
    }
    if (book && request.demo) for (const j of work) book.reserve(j.id)
    await execute(
      { ...request, review: false, jobs: [work] },
      {
        ...options,
        onAttempt(id) {
          book?.reserve(id)
          options.onAttempt?.(id)
        },
        send(event) {
          const job = byId.get(event.id)
          const custom = work.find((w) => w.id === event.id)
          if (!job || !custom) throw Error('步骤不属于当前批次')
          if (event.state === 'running') fresh++
          if (Object.hasOwn(event, 'tokens')) totals.set(event.id, event.tokens)
          if (event.state === 'done' && !totals.has(event.id)) totals.set(event.id, null)
          const verdict = custom.kind === 'gate' && records.get(event.id)?.verdict
          send({
            ...event,
            phase,
            label: custom.label,
            ...(event.state === 'done' &&
              verdict &&
              ['pass', 'revise', 'blocked'].includes(verdict) && { verdict }),
          })
        },
      },
    )
    if (request.workerTrees) {
      for (const job of work.filter((item) => item.workerRoot)) {
        const summary = await request.workerTrees.after(job, services)
        send({
          id: job.id,
          log: '隔离工作树 · ' + job.role + '\n' + summary,
          actionKind: 'tool',
          actionAt: Date.now(),
        })
      }
    }
    progress({})
  }
  const wave = async (entries) => {
    await submit(entries)
    return entries.map((entry) => records.get(entry.id))
  }
  async function deliver(board, summary) {
    await wave([
      {
        id: 'final',
        board,
        directive:
          '核对已通过的成果，回应本次需求并交付最终版本。不要将成员意见表述为真实测试。明确保留的限制及实际验证情况。',
        example: '离线演示 · ' + summary + '。这是本机流程示例，未执行真实模型推理或文件修改。',
      },
    ])
  }
  let end = 'failed'
  try {
    options.accepted?.()
    progress({ completed: book?.data.completed || 0 })
    if (request.review) {
      const plan =
        book?.data.approvedText ||
        '请核对执行范围和约束。以下为可能执行的步骤，不授予新的权限。\n' +
          request.advanced.stages.map((group) => group.map((n) => n.label).join('、')).join('\n') +
          (spec.goals ? '\n里程碑\n' + spec.goals.join('\n') : '') +
          (spec.flow ? '\n节点任务\n' + spec.flow.nodes.map((n) => n.id + ' · ' + n.task).join('\n') : '') +
          '\n用户目标\n' +
          request.prompt
      approved = redact((await options.approve(plan)).trim(), services)
      signal.throwIfAborted()
      if (!approved || approved.length > 64000) throw Error('确认内容无效')
      book?.approve(approved)
      send({ approved: true, flow: { approved: true } })
    }
    for (const stage of request.jobs) {
      if (!stage[0].selector) break
      await submit(stage.map(({ id }) => ({ id })))
    }
    await drivers[request.mode]({ wave, progress, book, wait, pause, spec, prompt: request.prompt, deliver })
    end = 'done'
    progress({ state: end })
  } catch (e) {
    end =
      e.name === 'TeamPaused'
        ? 'paused'
        : signal.aborted
          ? 'stopped'
          : e.name === 'QualityBlocked'
            ? 'blocked'
            : book && !book.data.pending.length && !fresh && !reused
              ? 'paused'
              : 'failed'
    if (book && !request.demo && book.data.pending.length) {
      end = 'uncertain'
      progress({ state: end })
      // A stop signal is not a receipt. Keep the project's writer lock
      // until review if cancellation raced the final write.
      if (!signal.aborted || (request.write && book.data.pending.includes('final'))) throw unconfirmedRun()
    }
    progress({ state: end })
    throw e
  } finally {
    book?.finish(end)
  }
}
