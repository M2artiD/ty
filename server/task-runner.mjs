// @failureMode fail-closed
// Reserve a writer before acceptance. Never pass prompts, approvals or logs
// to the task journal, even when a model call fails.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { captureScope, verifyWithRepair } from './acceptance.mjs'
import { execute } from './engine.mjs'
import { executeAdvanced } from './advanced-run.mjs'
import { createTaskStore } from './task-store.mjs'
import { verifyTask } from './verification.mjs'

const resumable = new Set(['chat', 'responses', 'messages'])

function resumeFingerprint(request) {
  return createHash('sha256').update(JSON.stringify({
    version: 'ty-stage-ledger-v1', mode: request.mode, brief: request.brief,
    prompt: request.prompt, context: request.context, tokenBudget: request.tokenBudget, timeout: request.timeout,
    jobs: request.jobs.map(stage => stage.map(job => ({id:job.id, model:job.model, task:job.task, skills:job.skills,
      route:[job.provider.id, job.provider.protocol, job.provider.base, job.provider.strictH1 === true], key: job.provider.key || ''}))),
  })).digest('hex')
}

function repairPlan(request, { verificationKind, recovery, repairMaxCalls }) {
  const job = request.jobs[0]?.[0]
  const limit = repairMaxCalls ?? request.maxCalls
  if (verificationKind !== 'tests' || recovery || request.mode !== 'single' ||
      request.write !== true || request.demo !== false || request.review || request.context ||
      request.material || request.autoSkills || request.skills?.length ||
      request.jobs.length !== 1 || request.jobs[0].length !== 1 || job?.id !== 'single' ||
      job.write !== true || job.selector || job.autoSkill || job.autoSkills || job.isManualSkill ||
      !Array.isArray(job.skills) || job.skills.length || job.provider?.protocol !== 'cli' ||
      !Array.isArray(job.provider.cmd) || !job.provider.cmd.length ||
      (limit != null && (!Number.isSafeInteger(limit) || limit < 2 || limit > 100)))
    throw Error('--repair-once 仅支持显式写入的单人本机 CLI 测试任务，须预留两次调用，不能带历史、附件或技能')
  // Copy the already-authorized route, not a fresh provider lookup. Never feed
  // test output, previous model text, role overrides or logs into repair.
  return {
    mode: 'single', write: true, demo: false, prompt: request.prompt,
    tokenBudget: request.tokenBudget, timeout: request.timeout,
    jobs: [[{
      id: 'single', write: true, provider: structuredClone(job.provider), model: job.model, skills: [],
      task: '本地 npm test 未通过。只在原任务范围内修复一次。不要修改测试、配置或依赖，不自行运行测试；由独立检查重新验证。',
    }]],
  }
}

export async function executeTask(request, {
  id, accepted, warn, taskHome, verificationKind, recovery, repairOnce = false, repairMaxCalls,
  afterVerification, ...options
}) {
  if (typeof repairOnce !== 'boolean') throw Error('--repair-once 需要明确的开关')
  const repairRequest = repairOnce ? repairPlan(request, { verificationKind, recovery, repairMaxCalls }) : null
  const { mode, write, demo, jobs } = request
  if (afterVerification != null && (typeof afterVerification !== 'function' || repairOnce || recovery || demo ||
      mode !== 'single' || jobs.length !== 1 || jobs[0].length !== 1))
    throw Error('独立复核只支持一次性单人任务，不能与恢复或修复共用')
  const stages = new Map(jobs.flatMap((stage, i) => stage.map((job) => [job.id, i + 1])))
  const store = createTaskStore(options.cwd, { home: taskHome })
  let resumeLedger
  if (recovery) {
    if (write || demo || request.review || request.material || mode === 'meeting' || request.context ||
        jobs.flat().some(job => job.selector || job.write || !resumable.has(job.provider.protocol)))
      throw Error('试验性续跑只支持无附件、无历史、无审批的一次性只读 API 任务；不支持会议或本机 CLI')
    resumeLedger = store.openResume({ ...recovery, fingerprint: resumeFingerprint(request) })
  }
  const task = store.begin({ id, mode, write, demo, calls: stages.size + Number(repairOnce) + Number(!!afterVerification) })
  let state = 'failed', stage = 0, cleanupUnconfirmed = false, memberCleanupUnconfirmed = false
  let localCheck, independentCheck
  const completed = new Set(), counters = new Map(), warnings = new Set()
  const reused = new Set(), attempts = new Set()
  function notice(message) {
    if (!message || warnings.has(message)) return
    warnings.add(message)
    warn?.(message)
  }
  // The parent is read-only for isolated writers. Each child checkout owns a
  // different task ID and remains reserved until its own manual review.
  const isolatedStop = request.workerTrees &&
    '成员停止未确认，各隔离工作树仍保留写锁。请分别在各工作树运行 ty tasks，核对本机进程和文件改动后，再用对应子任务编号执行 ty tasks review 完整编号 --confirm。'
  function onMemberCleanupUnconfirmed() {
    memberCleanupUnconfirmed = true
    cleanupUnconfirmed = true
    notice(isolatedStop || (write ? '成员停止未确认，写锁仍需在原项目核对后手动解除' : '成员停止未确认，请核对本机进程'))
  }
  function metrics() {
    const totals = [...attempts].map(id => counters.get(id)).filter(Number.isSafeInteger)
    return {
      stage, completed: completed.size, attempts: attempts.size, reused: reused.size,
      reported: totals.length, total: totals.length ? totals.reduce((a, b) => a + b, 0) : null,
    }
  }
  try {
    options.signal.throwIfAborted()
    if (request.workerTrees) {
      await request.workerTrees.acquire()
      options.signal.throwIfAborted()
    }
    const scope = repairRequest ? captureScope(options.cwd) : undefined
    if (repairRequest && !scope)
      throw Error('--repair-once 需要项目中已有可核对的 package.json 和测试命令，未启动任务')
    if (!request.advanced) accepted?.()
    notice(task.warning)
    const run = request.advanced ? executeAdvanced : execute
    await run(request, {
      ...options,
      accepted, runId: task.id, taskHome,
      resumeLedger,
      onAttempt(id) {
        attempts.add(id)
        options.onAttempt?.(id)
        stage = stages.get(id)
        notice(task.update(metrics()))
      },
      onCleanupUnconfirmed: onMemberCleanupUnconfirmed,
      send(event) {
        if (event.id && stages.has(event.id)) {
          if (event.reused) reused.add(event.id)
          if (Object.hasOwn(event, 'tokens')) counters.set(event.id, event.tokens)
          if (event.state === 'done') completed.add(event.id)
          const next = stages.get(event.id)
          if ((demo && stage !== next) || event.state === 'done' || event.state === 'failed') {
            stage = next
            notice(task.update(metrics()))
          }
        }
        options.send(event)
      },
    })
    options.signal.throwIfAborted()
    // Keep the project writer reserved during explicitly requested verification.
    // The task state records execution; verification is a separate result.
    const verify = () => verifyTask(options.cwd, {
      kind: verificationKind, write, demo, state: 'done', signal: options.signal,
      onCleanupUnconfirmed() {
        cleanupUnconfirmed = true
        notice('验证进程停止未确认，写锁仍需在原项目核对后手动解除')
      },
    })
    let repairStarted = false
    let verification = repairRequest
      ? await verifyWithRepair({
          cwd: options.cwd, signal: options.signal, scope, verify,
          eligible() {
            const spent = counters.get('single')
            const original = request.jobs[0]?.[0]
            const pinned = repairRequest.jobs[0][0]
            return !warnings.size && original?.write === true && original.model === pinned.model &&
              isDeepStrictEqual(original.provider, pinned.provider) &&
              (!repairRequest.tokenBudget || (Number.isSafeInteger(spent) && spent >= 0 && spent < repairRequest.tokenBudget))
          },
          async repair() {
            // Same task reservation and same adapter timeout. Suppress every
            // repair event except counters; the original deliverable is final.
            await execute(repairRequest, {
              cwd: options.cwd, signal: options.signal, services: options.services, runner: options.runner,
              onCleanupUnconfirmed: onMemberCleanupUnconfirmed,
              onAttempt() {
                const warning = task.update({ ...metrics(), stage: 2 })
                if (warning) {
                  notice(warning)
                  throw Error('无法确认写入任务记录')
                }
                stage = 2
                repairStarted = true
                attempts.add('repair')
                options.onAttempt?.('repair')
              },
              send(event) {
                if (Object.hasOwn(event, 'tokens')) counters.set('repair', event.tokens)
                if (event.state === 'done') completed.add('repair')
              },
            })
            notice(task.update(metrics()))
            return { total: counters.get('repair') ?? null }
          },
        })
      : verificationKind && await verify()
    if (memberCleanupUnconfirmed) throw Error('成员停止未确认')
    options.signal.throwIfAborted()
    if (verification?.repair) {
      // A helper can enter repair() but stop before dispatch (e.g. journal
      // unavailable). Only the adapter boundary is an executor attempt.
      if (!repairStarted && verification.repair.attempts)
        verification = { ...verification, repair: { ...verification.repair, attempts: 0 } }
      // Preserve a reported subtotal even if the adapter failed afterward.
      if (repairStarted && !verification.repair.usage)
        verification = { ...verification, repair: { ...verification.repair, usage: { total: counters.get('repair') ?? null } } }
    }
    localCheck = verification?.state
    if (afterVerification) {
      let attempted = false
      const report = await afterVerification(verification, () => {
        if (attempted || warnings.size || options.signal.aborted) throw Error('复核未启动')
        const warning = task.update({ ...metrics(), stage: stages.size + 1 })
        if (warning) {
          notice(warning)
          throw Error('复核未启动')
        }
        stage = stages.size + 1
        attempts.add('independentReview')
        attempted = true
      })
      independentCheck = report
      if (attempted) {
        const total = report?.usage?.total
        counters.set('independentReview', Number.isSafeInteger(total) && total >= 0 ? total : null)
        if (report?.state === 'reviewed') completed.add('independentReview')
        notice(task.update(metrics()))
      }
    }
    options.signal.throwIfAborted()
    state = 'done'
    return verification
  } catch (error) {
    if ((recovery || request.advanced) && error.name === 'UnconfirmedRun') {
      state = 'unconfirmed'
      if (write && attempts.has('final')) {
        cleanupUnconfirmed = true
        notice('交付写入结果无法确认，检查文件和执行进程后再解除写锁')
      }
    }
    if (error.name === 'TeamPaused') state = 'paused'
    if (!memberCleanupUnconfirmed) throw error
    const uncertainty = Error(isolatedStop || (write ? '成员停止未确认；核对本机进程后再解除写锁。' : '成员停止未确认；请核对本机进程。'))
    uncertainty.name = 'UnconfirmedStop'
    throw uncertainty
  } finally {
    request.workerTrees?.finish(cleanupUnconfirmed ? 'interrupted' : options.signal.aborted ? 'stopped' : state,notice)
    notice(task.finish({
      ...metrics(), state: cleanupUnconfirmed ? (write ? 'interrupted' : 'failed') :
        options.signal.aborted ? 'stopped' : write && state==='unconfirmed' ? 'failed' : state,
      verification: localCheck, independentReview: independentCheck?.state, reviewVerdict: independentCheck?.verdict,
    }))
  }
}
