// @failureMode fail-closed
import { isAbsolute, resolve } from 'node:path'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { compileAdvanced, isAdvanced, teamKey } from './advanced-plan.mjs'
import { remainingTeamCalls, teamJournal } from './team-journal.mjs'

// File access is CLI-only. The web client can submit parsed data, never a path.
function readFlow(file, cwd) {
  try {
    const path = resolve(cwd, file)
    if (!file || !isAbsolute(path) || /^[\\/]{2}/.test(path) || !/\.json$/i.test(path)) throw Error()
    const info = lstatSync(path)
    if (!info.isFile() || info.nlink !== 1 || info.size > 96000 || realpathSync.native(path) !== path)
      throw Error()
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)))
  } catch {
    throw Error('请提供可读取的本机工作流 JSON 文件，最大 96000 字节，不接受链接')
  }
}

// Only the native terminal can name a local file. A web command can use the
// JSON selected via the browser's upload control, never a server-side path.
export function localWorkflow(line, cwd) {
  if (!/^\/run-workflow\s+--workflow(?:\s|$)/.test(line)) return null
  const match = /^\/run-workflow\s+--workflow\s+(?:"([^"]+)"|'([^']+)'|([^\s'"]+))\s+([\s\S]+)$/.exec(line)
  if (!match) throw Error('使用 /run-workflow --workflow "流程文件.json" 任务目标')
  const flow = readFlow(match[1] || match[2] || match[3], cwd)
  return { mode: 'run-workflow', options: { flow }, prompt: match[4].trim() }
}

export function cliAdvanced(v, cwd) {
  const mode =
    v.mode ??
    (v.workflow !== undefined ? 'run-workflow' : v['continue-team'] !== undefined ? 'teamwork' : undefined)
  const options = {}
  for (const k of ['workers', 'tasks', 'rounds', 'milestones', 'interval', 'pause-after']) {
    if (v[k] !== undefined) {
      if (!/^\d+$/.test(v[k])) throw Error('--' + k + ' 需要非负整数')
      options[k === 'pause-after' ? 'pauseAfter' : k] = Number(v[k])
    }
  }
  if (v.focus !== undefined) options.focus = v.focus
  if (v.exchange) options.exchange = true
  if (v.milestone !== undefined) options.goals = v.milestone
  if (v['continue-team'] !== undefined) options.resume = v['continue-team']
  if (v['retry-uncertain']) options.retry = true
  if (v.workflow !== undefined) options.flow = readFlow(v.workflow, cwd)
  if (!isAdvanced(mode)) {
    if (Object.keys(options).length) throw Error('高级参数需要指定对应的 --mode')
    return null
  }
  if (v.brief || v['checkpoint-run'] || v['continue-run'] || v.resume || v['repair-once'] || v['review-with'])
    throw Error('高级执行不能混用旧版断点、会话恢复、单轮复核或修复选项')
  return { mode, options }
}

export function prepareAdvanced(input, { cwd, home, extra, material, maxCalls, demo }) {
  let { mode, options, prompt } = input
  const resume = options.resume
  let stored
  if (mode === 'teamwork' && material) throw Error('Teamwork 会保存本机进度，不接受附件或对话引用，请先移除')
  if (resume !== undefined) {
    if (
      mode !== 'teamwork' ||
      !teamKey(resume) ||
      prompt ||
      Object.keys(options).some((k) => !['resume', 'pauseAfter', 'retry', 'routes'].includes(k))
    )
      throw Error('请仅使用 /teamwork --resume 编号 接回原目标，可额外指定暂停策略')
    stored = teamJournal(cwd, home).read(resume)
    if (stored.data.demo !== demo) throw Error('请先切换至与原任务一致的演示或真实模式')
    prompt = stored.data.prompt
    options = { ...stored.data.options, pauseAfter: options.pauseAfter ?? 0, routes: options.routes }
  }
  if (input.options.retry !== undefined && (!resume || input.options.retry !== true))
    throw Error('仅在接续时可主动重试未确认调用')
  const plan = compileAdvanced(mode, options, extra)
  if (!prompt.trim() || prompt.length > 32000 || !prompt.isWellFormed())
    throw Error('请填写 1–32000 字符的任务')
  plan.cap = maxCalls ?? 100
  if (resume)
    Object.assign(plan, {
      resume,
      digest: stored.digest,
      retry: input.options.retry === true,
      remainingCalls: remainingTeamCalls(stored.data, plan, plan.cap),
    })
  return { plan, prompt }
}
