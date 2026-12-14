// @failureMode fail-closed
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  Clock,
  Download,
  FileUp,
  GitBranch,
  Layers,
  Network,
  Pause,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react'
import {
  advancedNames,
  advancedPreview,
  compileAdvanced,
  sampleFlow,
  parseAdvanced,
  advancedCommand,
  teamKey,
} from '../server/advanced-plan.mjs'
import './advanced.css'
import { downloadMarkdown } from './client'

const cards = {
  'swarm-plus': [
    Network,
    '动态蜂群',
    'Swarm 2.0',
    '协调员拆分目标，成员按依赖领取任务并共享留言。独立核验通过后才交付。',
  ],
  boost: [
    Sparkles,
    '深度复核',
    'Boost',
    '候选稿先经反例审查，再由独立成员核验。两方都通过即可提前结束，有意见则带反馈修订。',
  ],
  'run-workflow': [
    GitBranch,
    '流程编排',
    'Workflow',
    '按依赖分批执行，每批最多 3 人。分支只读取判断节点的结论，复核循环有固定上限。',
  ],
  teamwork: [
    UsersRound,
    '长期协作',
    'Teamwork',
    '总监督拆分里程碑，项目经理分工。每个里程碑都经批评、挑战和审计三方一致通过，再进入下一阶段。',
  ],
}
const roleNames = { plan: '规划 / 监督', build: '执行', review: '审查', extra: '探索', final: '整合' }
const states = {
  running: '执行中',
  paused: '已暂停',
  stopped: '已停止',
  interrupted: '异常中断',
  uncertain: '回执不明',
  failed: '失败',
  done: '已完成',
  blocked: '未通过',
  unconfirmed: '未确认',
  waiting: '等待审批',
}
const judgements = { pass: '通过', revise: '需修订', blocked: '阻断' }
const defaults = {
  'swarm-plus': { workers: 2, tasks: 4 },
  boost: { rounds: 3, focus: 'auto' },
  'run-workflow': { flow: sampleFlow() },
  teamwork: { workers: 2, milestones: 3, rounds: 2, pauseAfter: 0, interval: 0 },
}
const json = (data) => JSON.stringify(data, null, 2)
export function previewAdvanced(text, selected, s) {
  try {
    // Keep the explicit mode and its exit button visible until the user
    // resolves the conflict. Never reinterpret the unsent command as a goal.
    if (selected && text.trimStart().startsWith('/'))
      return { mode: selected.mode, error: '已选择高级模式。请直接输入目标，或先退出本次选择。' }
    const typed = advancedCommand(text)
    if (!typed && text.trimStart().startsWith('/')) return null
    const def = typed ? parseAdvanced(text) : selected
    if (!def && (!s.advancedDefault || text.trimStart().startsWith('@'))) return null
    const mode = def?.mode || s.advancedDefault.mode
    if (def?.options?.resume !== undefined && !def.resumeMeta) {
      if (!teamKey(def.options.resume)) throw Error('接续需要有效的团队编号')
      if (def.prompt || Object.keys(def.options).some((key) => !['resume', 'pauseAfter', 'retry', 'routes'].includes(key)))
        throw Error('接续不能更改原目标或团队规模，请核对待发送的指令。')
      return { mode, typed, def, resuming: true, participants: [], calls: null }
    }
    const meta = def?.resumeMeta
    const plan = def
      ? compileAdvanced(
          mode,
          meta
            ? {
                workers: meta.workers,
                milestones: meta.milestones,
                rounds: meta.rounds,
                routes: def.options.routes,
              }
            : def.options,
          s.extra,
        )
      : s.advancedDefault
    const preview = advancedPreview(plan, s)
    return { mode, typed, def, plan, ...preview, calls: meta?.remainingCalls ?? preview.calls }
  } catch (e) {
    return { error: e.message }
  }
}
function download(flow) {
  const href = URL.createObjectURL(new Blob([json(flow)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = href
  a.download = 'ty-workflow.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 1500)
}

function FlowEditor({ source, edit, plan }) {
  const [raw, toggle] = useState(false)
  const [index, select] = useState(0)
  const [problem, report] = useState('')
  const file = useRef()
  let nodes
  try {
    const flow = JSON.parse(source)
    if (
      Array.isArray(flow?.nodes) &&
      flow.nodes.length <= 16 &&
      flow.nodes.every(
        (n) =>
          n &&
          typeof n === 'object' &&
          typeof n.id === 'string' &&
          typeof n.task === 'string' &&
          (!n.needs || (Array.isArray(n.needs) && n.needs.every((k) => typeof k === 'string'))) &&
          (!n.when || typeof n.when.node === 'string'),
      )
    )
      nodes = flow.nodes
  } catch {}
  const pos = nodes?.[index] ? index : 0
  const current = nodes?.[pos]
  const change = (next) => edit(json({ ...JSON.parse(source), nodes: next }))
  const update = (patch) => change(nodes.map((n, i) => (i === pos ? { ...n, ...patch } : n)))
  const terminal = current?.id === 'final'
  function add() {
    let i = 1
    while (nodes.some((n) => n.id === 'task' + i)) i++
    const id = 'task' + i
    const list = nodes.map((n) => (n.id === 'final' ? { ...n, needs: [...(n.needs || []), id] } : n))
    list.push({ id, role: 'build', task: '请说明这一步的具体产出。', needs: [] })
    change(list)
    select(list.length - 1)
  }
  function remove() {
    change(
      nodes
        .filter((_, i) => i !== pos)
        .map((n) => ({
          ...n,
          needs: (n.needs || []).filter((k) => k !== current.id),
          when: n.when?.node === current.id ? undefined : n.when,
        })),
    )
    select(0)
  }
  async function load(e) {
    const chosen = e.target.files?.[0]
    e.target.value = ''
    if (!chosen) return
    try {
      if (!/\.json$/i.test(chosen.name) || chosen.size > 96000) throw Error()
      const data = JSON.parse(await chosen.text())
      compileAdvanced('run-workflow', { flow: data })
      edit(json(data))
      select(0)
      report('')
    } catch (err) {
      report('无法导入，已保留原配置。请检查版本、节点和依赖。')
    }
  }
  return (
    <div className="avGraph">
      <div className="avTools">
        <button onClick={() => toggle(!raw)}>{raw ? '图形编辑' : 'JSON 编辑'}</button>
        <button onClick={() => file.current.click()}>
          <FileUp />
          导入
        </button>
        <input type="file" accept=".json" aria-label="导入流程文件" hidden ref={file} onChange={load} />
        <button disabled={!plan} onClick={() => download(plan.spec.flow)}>
          <Download />
          导出
        </button>
        <button
          title="恢复示例"
          onClick={() => {
            edit(json(sampleFlow()))
            select(0)
            report('')
          }}
        >
          <RotateCcw />
          示例
        </button>
      </div>
      {problem && <p role="alert">{problem}</p>}
      {raw || !current ? (
        <textarea
          className="avSource"
          value={source}
          spellCheck={false}
          aria-label="流程 JSON"
          onChange={(e) => edit(e.target.value)}
          maxLength={40000}
        />
      ) : (
        <>
          <div className="avChips">
            {nodes.map((n, i) => (
              <button key={i} onClick={() => select(i)} aria-pressed={pos === i}>
                {n.id || '未命名'}
              </button>
            ))}
            <button onClick={add} disabled={nodes.length >= 16}>
              <Plus />
              节点
            </button>
          </div>
          <div className="avFields">
            <label>
              节点 ID
              <input
                disabled={terminal}
                value={current.id}
                maxLength={32}
                onChange={(e) => {
                  const id = e.target.value
                  if (id === 'final' || nodes.some((n, i) => i !== pos && n.id === id)) return
                  change(
                    nodes.map((n, i) =>
                      i === pos
                        ? { ...n, id }
                        : {
                            ...n,
                            needs: n.needs?.map((k) => (k === current.id ? id : k)),
                            when: n.when?.node === current.id ? { ...n.when, node: id } : n.when,
                          },
                    ),
                  )
                }}
              />
            </label>
            <label>
              执行角色
              <select
                disabled={terminal}
                value={String(current.role)}
                onChange={(e) => update({ role: e.target.value })}
              >
                {Object.entries(roleNames)
                  .filter(([id]) => terminal === (id === 'final'))
                  .map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              输出类型
              <select
                value={String(current.kind || 'text')}
                onChange={(e) => update({ kind: e.target.value, rounds: undefined })}
              >
                <option value="text">文本</option>
                <option value="json">JSON 对象</option>
                {!terminal && <option value="gate">判断分支</option>}
              </select>
            </label>
            {!terminal && current.kind !== 'gate' && (
              <label>
                复核循环
                <select
                  value={String(current.rounds || 0)}
                  onChange={(e) => update({ rounds: Number(e.target.value) || undefined })}
                >
                  {[0, 1, 2, 3, 4].map((i) => (
                    <option key={i} value={i}>
                      {i ? '最多 ' + i + ' 轮' : '不复核'}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <label>
            节点任务
            <textarea
              rows="3"
              value={current.task}
              maxLength={1500}
              onChange={(e) => update({ task: e.target.value })}
            />
          </label>
          <small>直接依赖 · 点击切换</small>
          <div className="avChips">
            {nodes
              .filter((n) => n.id !== 'final' && n !== current)
              .map((n, i) => {
                const set = new Set(current.needs || [])
                const active = set.has(n.id)
                return (
                  <button
                    key={i}
                    aria-pressed={active}
                    onClick={() => {
                      if (active) set.delete(n.id)
                      else set.add(n.id)
                      update({
                        needs: [...set],
                        when: set.has(current.when?.node) ? current.when : undefined,
                      })
                    }}
                  >
                    {active && <Check />}
                    {n.id}
                  </button>
                )
              })}
            {!terminal && (
              <button className="avRemove" onClick={remove}>
                <Trash2 />
                移除节点
              </button>
            )}
          </div>
          {!terminal && (
            <label>
              运行条件
              <select
                value={current.when ? current.when.node + ':' + current.when.verdict : ''}
                onChange={(e) => {
                  const [node, verdict] = e.target.value.split(':')
                  update({ when: node ? { node, verdict } : undefined })
                }}
              >
                <option value="">依赖就绪后执行</option>
                {nodes
                  .filter((n) => n.kind === 'gate' && current.needs?.includes(n.id))
                  .flatMap((n) =>
                    ['pass', 'revise'].map((v) => (
                      <option key={n.id + v} value={n.id + ':' + v}>
                        {n.id} · {judgements[v]}
                      </option>
                    )),
                  )}
              </select>
            </label>
          )}
        </>
      )}
      <small>只导入节点配置，不执行脚本或自动发送。导出包含节点任务文字，请先检查内容。</small>
    </div>
  )
}

const canResume = (row, s) =>
  ['paused', 'interrupted', 'stopped', 'uncertain'].includes(row.state) && row.demo === s.demo

function MissionList({ request, s, resume, choose, resumeWanted, unavailable }) {
  const [rows, show] = useState([])
  const [error, report] = useState('')
  const [detail, setDetail] = useState(null)
  const [pending, loading] = useState(false)
  async function view(id, step) {
    loading(true)
    report('')
    try {
      const result = await request('team-report', { id, step })
      if (result.id !== id) throw Error('记录已变化，请重新读取')
      setDetail(result)
    } catch (e) {
      report(e.message)
    } finally {
      loading(false)
    }
  }
  useEffect(() => {
    let live = true
    request('team-runs')
      .then((r) => {
        if (!live) return
        show(r.items)
        if (!resumeWanted) return
        const found = r.items.find((item) => item.id === resumeWanted)
        if (found && canResume(found, s)) choose(found)
        else unavailable('当前列表未找到可接续的任务，请核对编号、项目、状态和演示模式。')
      })
      .catch((e) => {
        if (!live) return
        report(e.message)
        if (resumeWanted) unavailable('无法核对接续记录，请关闭后重试。')
      })
    return () => {
      live = false
    }
  }, [])
  const selected = detail?.entries.find((entry) => entry.text)
  return (
    <section className="avArchive">
      <h4>本项目的长期任务</h4>
      {error ? <p role="alert">{error}</p> : !rows.length ? <small>还没有已保存的任务</small> : null}
      <div className="avRuns">
        {rows.map((row) => {
          const can = canResume(row, s)
          return (
            <div className="avRecord" key={row.id}>
              <button
                disabled={!can || pending}
                aria-pressed={resume?.id === row.id}
                title={row.id}
                onClick={() => choose(row)}
              >
                <span>
                  <b>
                    {row.demo ? '演示' : '真实'} · {states[row.state]} · {row.completed}/{row.milestones}
                  </b>
                  <small>
                    {row.id.slice(0, 8)} · {new Date(row.updated).toLocaleString()}
                  </small>
                </span>
                {can ? '接续' : row.demo !== s.demo ? '模式不同' : ''}
              </button>
              <button disabled={pending} onClick={() => view(row.id)}>
                查看产出
              </button>
            </div>
          )
        })}
      </div>
      {detail && (
        <section className="avReport">
          <div className="avTools">
            <b>阶段产出 · {detail.id.slice(0, 8)}</b>
            <button onClick={() => setDetail(null)}>收起</button>
          </div>
          <small>仅本机读取 · 任务文字和结果可能含隐私，导出前请核对。</small>
          <pre>{detail.goal}</pre>
          <select
            aria-label="已保存的阶段"
            disabled={pending}
            value={selected?.id || ''}
            onChange={(e) => view(detail.id, e.target.value)}
          >
            <option disabled value="">
              选择已完成的步骤
            </option>
            {detail.entries.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          {selected && (
            <>
              <pre data-testid="team-output">{selected.text}</pre>
              <button
                onClick={() =>
                  downloadMarkdown(
                    'team-' + detail.id.slice(0, 8) + '-' + selected.id,
                    '# ' + selected.label + (detail.demo ? ' · 离线演示' : '') + '\n\n' + selected.text,
                  )
                }
              >
                <Download />
                导出当前步骤
              </button>
            </>
          )}
        </section>
      )}
    </section>
  )
}

export function AdvancedPanel({ s, selected, close, apply, request, disabled, hasDraft, resumeWanted, draftIssue }) {
  const dialog = useRef()
  const body = useRef()
  const memberHeading = useRef()
  const storageBox = useRef()
  const [mode, switchTo] = useState(resumeWanted ? 'teamwork' : selected?.mode || 'swarm-plus')
  const [config, setConfig] = useState(() => {
    const all = structuredClone(defaults)
    if (s.extra) all['swarm-plus'].workers = all.teamwork.workers = 3
    if (selected?.options.resume)
      all.teamwork.pauseAfter = selected.options.pauseAfter ?? 0
    else if (selected) all[selected.mode] = { ...all[selected.mode], ...selected.options }
    return all
  })
  const [source, edit] = useState(() => json(config['run-workflow'].flow))
  const [routes, route] = useState(selected?.options.routes || {})
  // A pending or stale resume target is not a new Teamwork job. Recheck
  // the local record on every open, including a previously applied draft.
  const [lookup, setLookup] = useState(resumeWanted || selected?.options.resume || null)
  const [lookupError, unavailable] = useState('')
  const [resume, choose] = useState(null)
  const [retry, setRetry] = useState(false)
  const [goals, goalsText] = useState(selected?.options?.goals?.join('\n') || '')
  const [consent, agree] = useState(false)
  useLayoutEffect(() => {
    const panel = dialog.current
    panel.showModal()
    // Close before React detaches the dialog so the browser restores the opener.
    return () => panel.close()
  }, [])
  useEffect(() => {
    body.current.scrollTop = 0
  }, [mode])
  const opt = config[mode]
  const update = (patch) => setConfig({ ...config, [mode]: { ...opt, ...patch } })
  const team = mode === 'teamwork'
  const restore = team && resume
  const resuming = team && (lookup || restore)
  const selectRun = (row) => {
    setLookup(null)
    unavailable('')
    choose(row)
    setRetry(false)
    agree(false)
  }
  const names = goals
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
  const resumeData = restore
    ? { milestones: resume.milestones, workers: resume.workers, rounds: resume.rounds, pauseAfter: opt.pauseAfter }
    : null
  let plan, estimate, issue, options
  try {
    if (team && lookup) throw Error(lookupError || '正在核对本项目的接续记录…')
    const draft = { ...opt }
    delete draft.routes
    if (mode === 'run-workflow') draft.flow = JSON.parse(source)
    if (team) {
      if (names.length) {
        draft.goals = names
        draft.milestones = names.length
      } else delete draft.goals
    }
    plan = compileAdvanced(mode, restore ? resumeData : draft, s.extra)
    const assigned = Object.fromEntries(
      Object.entries(routes).filter(
        ([key, v]) => plan.roles.includes(key) && v && v !== s.config[key].provider,
      ),
    )
    plan.routes = assigned
    options = restore
      ? { resume: resume.id, pauseAfter: draft.pauseAfter, ...(retry && { retry: true }) }
      : draft
    if (Object.keys(assigned).length) options.routes = assigned
    estimate = advancedPreview(plan, s)
    if (estimate.calls > (s.limits?.maxCalls || 100))
      issue = '最多需要 ' + estimate.calls + ' 次调用，超出当前上限。请减小规模或调整运行限制。'
    if (restore && hasDraft) issue = '请先保留并清空输入内容，再接续原任务。'
    if (restore && resume.uncertain && !retry) issue = '有未确认调用。请先核对上游结果与费用。'
    if (restore && resume.uncertain && (!resume.retryAllowed || s.limits?.tokenBudget))
      issue = '交付结果或预算无法确认，禁止重复发送。可查看已完成的阶段产出。'
    if (restore && resume.demo !== s.demo) issue = '请先选择与原任务一致的演示或真实模式。'
  } catch (e) {
    issue = e instanceof SyntaxError ? '请检查 JSON 语法。' : e.message
  }
  if (draftIssue) issue = draftIssue
  const number = (name, label, min, max) => (
    <label>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={opt[name] ?? ''}
        onChange={(e) => update({ [name]: e.target.value === '' ? '' : Number(e.target.value) })}
      />
    </label>
  )
  const [Icon, title, en, help] = cards[mode]
  const callLimit = restore ? resume.remainingCalls : estimate?.calls
  const needsConsent = team && !consent
  const limitLabel = resuming ? '接续最多新增' : s.demo ? '最多模拟' : '最多调用'
  function reviewSettings() {
    // Navigation only: the user must still check the consent box explicitly.
    const target = needsConsent ? storageBox.current : memberHeading.current
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: needsConsent ? 'center' : 'start' })
  }
  return (
    <dialog className="tyAdvanced" ref={dialog} onCancel={close} aria-labelledby="advanced-title">
      <header>
        <Layers />
        <h2 id="advanced-title">高级执行</h2>
        <span className="avEnvironment" data-demo={s.demo}>
          {s.demo ? '离线演示' : '真实调用'}
        </span>
        <button title="关闭高级执行" onClick={close}>
          <X />
        </button>
      </header>
      <nav aria-label="高级执行模式">
        {Object.entries(cards).map(([key, [Symbol, name, tag]]) => (
          <button
            key={key}
            aria-pressed={key === mode}
            onClick={() => {
              switchTo(key)
              setRetry(false)
              agree(false)
            }}
          >
            <Symbol />
            <span>
              <b>{name}</b>
              <small>{tag}</small>
            </span>
          </button>
        ))}
      </nav>
      <div className="avBody" ref={body}>
        <section>
          <h3>
            <Icon />
            {title} <small>/{mode}</small>
          </h3>
          <p>{help}</p>
          <div className="avFields">
            {(mode === 'swarm-plus' || (team && !resuming)) && (
              <label>
                并发成员
                <select value={opt.workers} onChange={(e) => update({ workers: Number(e.target.value) })}>
                  <option value="2">2 位</option>
                  <option value="3">3 位</option>
                </select>
              </label>
            )}
            {mode === 'swarm-plus' && number('tasks', '子任务上限', opt.workers, 9)}
            {mode === 'boost' && (
              <>
                <label>
                  初稿方向
                  <select value={opt.focus} onChange={(e) => update({ focus: e.target.value })}>
                    <option value="auto">根据任务判断</option>
                    <option value="code">代码与测试</option>
                    <option value="research">调研与证据</option>
                  </select>
                </label>
                {number('rounds', '最大复核轮数', 1, 8)}
              </>
            )}
            {team && (
              <>
                {!resuming && number('rounds', '每阶段最多几轮', 1, 4)}
                {!resuming && !names.length && number('milestones', '自动规划的里程碑数', 1, 8)}
                {number('pauseAfter', '每几项暂停 · 0 连续', 0, 8)}
                {!resuming && number('interval', '阶段间隔（秒）', 0, 86400)}
              </>
            )}
          </div>
          {mode === 'swarm-plus' && (
            <label className="avConsent">
              <input
                type="checkbox"
                checked={!!opt.exchange}
                onChange={(e) => update({ exchange: e.target.checked })}
              />
              留言互答 · 核验前每席只读回应一次，最多增加 {opt.workers || 2} 次调用
            </label>
          )}
          {team && (
            <>
              {resuming ? (
                <div className="avResume">
                  {restore && (
                    <b>
                      接回 {resume.id.slice(0, 8)} · 已完成 {resume.completed}/{resume.milestones}
                    </b>
                  )}
                  <button disabled={!!lookup && !lookupError} onClick={() => selectRun(null)}>
                    改为新任务
                  </button>
                  <p>
                    使用原目标和里程碑，按相同成员、模型、技能及审批策略接续。仅重用已确认的步骤。
                    若原任务手选了技能，重启后请先在技能管理重新选回。
                  </p>
                  {!!resume?.uncertain && resume.retryAllowed && !s.limits?.tokenBudget && (
                    <label className="avConsent">
                      <input type="checkbox" checked={retry} onChange={(e) => setRetry(e.target.checked)} />
                      允许重试未确认的只读调用，可能重复计费。交付节点及有 Token 阈值时禁止重试。
                    </label>
                  )}
                </div>
              ) : (
                <label>
                  自定里程碑 · 每行一项，留空由监督员规划
                  <textarea
                    value={goals}
                    rows={3}
                    maxLength={2808}
                    placeholder={'梳理需求与验收标准\n实现方案和风险复核'}
                    onChange={(e) => goalsText(e.target.value)}
                  />
                </label>
              )}
              <MissionList
                {...{ request, s, resume, unavailable }}
                resumeWanted={lookup}
                choose={selectRun}
              />
            </>
          )}
          {mode === 'run-workflow' && <FlowEditor {...{ source, edit, plan }} />}
          {plan && (
            <section className="avStages">
              <h4>
                执行顺序{' '}
                <small>
                  {mode === 'swarm-plus'
                    ? '同排为并行上限，实际按拆分结果和依赖领取'
                    : '同排并行，按条件跳过未使用的步骤'}
                </small>
              </h4>
              {!!estimate?.picks && (
                <small>调度前先为 {estimate.picks} 个角色各选一次技能，每批最多 3 人。</small>
              )}
              {plan.stages.map((wave, i) => (
                <div key={i}>
                  <small>{i + 1}</small>
                  <span>
                    {wave.map((n) => (
                      <b key={n.id}>{n.label}</b>
                    ))}
                  </span>
                </div>
              ))}
            </section>
          )}
        </section>
        <section className="avReview">
          <h3 ref={memberHeading} tabIndex={-1}>本轮成员</h3>
          <p>默认沿用已有角色设置。临时更换账号将使用该账号默认模型，仅本次生效。</p>
          {estimate?.participants.map(({ role, id, model, pick }) => (
            <label key={role}>
              <span className="avAssignment">
                <span>
                  {roleNames[role]}
                  {pick ? ' · 自动选技能' : ''}
                </span>
                <small>{model || '服务默认模型'}</small>
              </span>
              <select
                aria-label={roleNames[role] + '账号'}
                value={id}
                onChange={(e) => route({ ...routes, [role]: e.target.value })}
              >
                {s.providers
                  .filter((p) => s.demo || p.ready || p.auth === 'unknown' || p.id === id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      @{p.id}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          <div className="avCost">
            <span>{resuming ? '接续最多新增' : '调用上限'}</span>
            <b>{callLimit ?? '—'} 次</b>
            {!resuming && (
              <small>
                含 {estimate?.picks || 0} 次技能选择 · {s.demo ? '不计用量' : '按实际执行结算'}
              </small>
            )}
            {restore && (
              <small>
                原任务已尝试 {resume.attempts} 次，已确认 {resume.confirmed} 项。接续跳过已确认步骤。
              </small>
            )}
            {restore && resume.waitingUntil > Date.now() && (
              <small>下阶段 {new Date(resume.waitingUntil).toLocaleString()}</small>
            )}
          </div>
          <p>
            仅本轮输入 ·
            主界面只读。参与成员会收到任务和分配材料，后续成员可查看依赖成果。角色独立不保证账号不同。
          </p>
          {team && (
            <label className="avConsent avStorage">
              <input ref={storageBox} type="checkbox" checked={consent} onChange={(e) => agree(e.target.checked)} />
              我了解目标与阶段产出明文保存在本机，不带入附件和历史。间隔等待需要本机服务保持运行。
            </label>
          )}
        </section>
      </div>
      <footer>
        {issue ? (
          <span role="alert">{issue}</span>
        ) : (
          <>
            <div className="avEstimate">
              <b aria-live="polite">
                {limitLabel} {callLimit ?? '—'} 次
              </b>
              <small>{needsConsent ? '请先确认本地存储' : '选用后，点击发送才执行'}</small>
            </div>
            <button type="button" className="avReviewLink" onClick={reviewSettings}>
              {needsConsent ? '查看存储说明' : '核对本轮成员'}
              <ChevronRight />
            </button>
          </>
        )}
        <button
          className="avPrimary"
          disabled={disabled || !!issue || !plan || (team && !consent)}
          onClick={() => apply({ mode, options, ...(restore && { resumeMeta: resume }) })}
        >
          {resuming ? '带入接续任务' : '选用此模式'}
          <ArrowRight />
        </button>
      </footer>
    </dialog>
  )
}

// Present only explicit, validated dispatch and review records as such.
// Other JSON (including a workflow's requested final JSON) remains user output.
export function advancedReply(t, id, node) {
  if (!t.flow || node.state !== 'done' || !node.text) return null
  const map = t.mode === 'teamwork' && id === 'plan'
  const split =
    (t.mode === 'swarm-plus' && id === 'plan') || (t.mode === 'teamwork' && /^manager\d+$/.test(id))
  if (!map && !split && !node.verdict) return null
  try {
    const obj = JSON.parse(node.text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'))
    let content
    if (node.verdict && obj.verdict === node.verdict && typeof obj.feedback === 'string') {
      content = <p>{obj.feedback}</p>
    } else {
      const entries = map ? obj.milestones : obj.tasks
      if (!Array.isArray(entries) || !entries.length || entries.length > 9) return null
      content = (
        <ol>
          {entries.map((entry, index) => {
            const task = typeof entry === 'string' ? entry : entry.task
            if (typeof task !== 'string') throw Error()
            const after = Array.isArray(entry.needs) && entry.needs.length ? entry.needs.join('、') : ''
            return (
              <li key={index}>
                {task}
                {after && <small> · 依赖 {after}</small>}
              </li>
            )
          })}
        </ol>
      )
    }
    return (
      <div className="avReply">
        {content}
        <details>
          <summary>查看原始 JSON</summary>
          <pre>{node.text}</pre>
        </details>
      </div>
    )
  } catch {
    return null
  }
}

export function AdvancedTrace({ turn: t, s, send, disabled, openAdvanced }) {
  const f = t.flow
  const rows = Object.entries(t.nodes).filter(([, n]) => n.started)
  const team = t.mode === 'teamwork'
  const active = s.busy && t.state === 'running'
  const done = rows.filter(([, n]) => n.state === 'done').length
  return (
    <div className="avTrace" data-mode={t.mode}>
      <div>
        <b>
          <Layers />
          {advancedNames[t.mode]}
        </b>
        <span>{active && s.pausing ? '等待暂停' : states[f.state] || states[t.state] || '执行中'}</span>
      </div>
      <div>
        <small>
          已完成 {done} 项 · {t.demo ? '模拟' : '新增'} {f.fresh || 0} · 复用 {f.reused || 0} · 全程预留{' '}
          {f.max} 次{f.remainingCalls != null && ' · 本次接续最多新增 ' + f.remainingCalls + ' 次'}
        </small>
        {team && (
          <small>
            里程碑 {f.completed || 0}/{f.milestones}
          </small>
        )}
      </div>
      {team && (
        <>
          <code>{f.teamId}</code>
          {f.goal && <p>{f.goal}</p>}
          {active && f.due > Date.now() && (
            <p>
              <Clock /> 下阶段 {new Date(f.due).toLocaleString()}
            </p>
          )}
          {active && !t.nodes.final?.started && (
            <button disabled={disabled || s.pausing || s.stopping} onClick={() => send('/pause')}>
              <Pause />
              本批结束后暂停
            </button>
          )}
          {['paused', 'stopped', 'unconfirmed'].includes(t.state) && (
            <button disabled={disabled || s.busy} onClick={() => openAdvanced(t)}>
              <RotateCcw />
              查看接续选项
            </button>
          )}
        </>
      )}
      <details>
        <summary>
          {t.mode === 'swarm-plus' ? '共享留言板' : '阶段记录'} · {rows.length}
        </summary>
        {rows.map(([id, n]) => (
          <div className="avMessage" key={id}>
            <b>
              {n.label} · @{n.provider}
            </b>{' '}
            {n.verdict && <span data-verdict={n.verdict}>{judgements[n.verdict]}</span>}
            <p>{(n.text || n.error || n.skillChoice || states[n.state] || '').slice(0, 380)}</p>
          </div>
        ))}
      </details>
    </div>
  )
}
