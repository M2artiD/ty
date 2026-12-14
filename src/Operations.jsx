// @failureMode fail-closed
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Activity, CircleCheck, ClipboardList, FileDiff, Gauge, RefreshCw, X, CircleAlert, ChevronRight } from 'lucide-react'
import { modeNames as modes, roleName } from '../workflow.mjs'
import './operations.css'

const tabs = {
  tasks: [ClipboardList, '任务中心'],
  limits: [Gauge, '运行限制'],
  changes: [FileDiff, '项目改动'],
  doctor: [Activity, '环境诊断'],
}
const states = {
  running: '执行中', failed: '失败', stopped: '已停止', interrupted: '异常中断', unconfirmed: '回执未确认',
  reviewed: '已核对', done: '执行已完成', paused: '已暂停', ok: '通过', warn: '请留意', error: '不可用',
}
const format = (n) => n == null ? '—' : n.toLocaleString('zh-CN')
const fields = [
  ['maxCalls', '单轮调用次数', 100, '含自动选技能，启动前检查'],
  ['tokenBudget', '阶段间 Token 阈值（非账单上限）', 1000000000, '已达阈值或总数未知时，不启动下一阶段'],
  ['timeout', '单成员超时（秒）', 3600, '留空沿用启动设置，默认 600 秒'],
]
function ExecutionPreview({ s }) {
  const plan = s.executionPreview
  if (!plan?.stages?.length) return <p>当前配置每轮预计 {format(s.calls)} 次成员调用，暂无阶段明细。</p>
  const picks = plan.stages.flatMap(stage => stage.members).filter(member => member.selector).length
  return <section className="opPreview" data-testid="execution-preview" aria-label="执行前预览">
    <div className="opMeta">
      <h3>执行前预览</h3>
      <b>{modes[s.mode]} · {format(plan.stages.length)} 阶段 · {format(plan.calls)} 项{plan.demo ? '（离线）' : ''}</b>
    </div>
    <div className="opMeta">
      <small>会话历史 {format(plan.contextLength)} / {format(plan.contextLimit)} 字符</small>
      {picks > 0 && <small>含自动选技能 {format(picks)} 项</small>}
    </div>
    <ol aria-label="默认执行顺序">
      {plan.stages.map(({members}, index) => <li className="opStage" key={index}>
        <span>阶段 {index + 1}{members.length > 1 ? ' · 并行' : ''}</span>
        <div>{members.map(({role, provider, model}) => <div className="opRoute" key={role}>
          <span>{roleName(s.mode, role)}</span>
          <code>{provider || '服务未标明'} · {model || '模型未标明'}</code>
        </div>)}</div>
      </li>)}
    </ol>
    <small>当前生效：调用上限 {plan.maxCalls == null ? '未设置' : format(plan.maxCalls)} · 阶段间 Token 阈值 {plan.tokenBudget == null ? '未设置' : format(plan.tokenBudget)}</small>
    {plan.maxCalls != null && plan.calls > plan.maxCalls &&
      <small data-state="warn">预计调用超过当前上限，请核对成员和自动选技能设置。</small>}
    <small>仅预览默认配置，不调用模型，也不检查账号或技能是否就绪。点名账号、临时会议和附件引用不计入此预览。</small>
    {plan.demo && <small>离线试运行不发送会话历史。</small>}
  </section>
}

function Limits({ s, request, disabled }) {
  // The control API replaces all limits. Only draft fields the user actually edits;
  // otherwise a newer snapshot from another window could be silently overwritten.
  const [draft, setDraft] = useState({})
  const [result, report] = useState(null)
  // A second window can independently commit the same value. Retire that edit
  // so a later change never resurrects an already satisfied draft.
  useEffect(() => {
    setDraft(prev => {
      const entries = Object.entries(prev)
      const pending = entries.filter(([key, field]) => field.value !== String(s.limits?.[key] ?? ''))
      return pending.length === entries.length ? prev : Object.fromEntries(pending)
    })
  }, [s.limits])
  const live = key => String(s.limits?.[key] ?? '')
  const value = key => draft[key]?.value ?? live(key)
  const conflicts = fields.filter(([key]) => draft[key] && draft[key].base !== live(key) && value(key) !== live(key))
  const dirty = fields.some(([key]) => value(key) !== live(key))
  const blocked = disabled || !dirty || conflicts.length > 0
  const notice = result?.error || (result?.limits
    ? fields.every(([key]) => String(result.limits[key] ?? '') === live(key))
      ? '本次会话的项目限制已更新。'
      : '当前限制和上次保存结果不同，请核对生效值。'
    : dirty ? '修改尚未应用。预览显示当前生效值。' : '终端设置的上限始终有效。')

  function edit(key, next) {
    const updates = { ...draft }
    if (next === live(key)) delete updates[key]
    else updates[key] = { value: next, base: draft[key]?.base ?? live(key) }
    setDraft(updates)
    report(null)
  }
  function adoptLatest() {
    const updates = { ...draft }
    for (const [key] of conflicts) delete updates[key]
    setDraft(updates)
    report(null)
  }
  async function apply(e) {
    e.preventDefault()
    if (blocked) return
    const limits = Object.fromEntries(fields.filter(([key]) => value(key)).map(([key]) => [key, Number(value(key))]))
    try {
      report(await request('limits', { limits }))
      setDraft({})
    } catch (e) { report({ error: e.message }) }
  }
  return <form onSubmit={apply} className="opLimits">
    <ExecutionPreview s={s} />
    <p>历史长度按字符计，不是 Token 数。Token 阈值只在阶段间生效，执行中的并发和最后一批仍可能超出。</p>
    {fields.map(([key, name, limit, note]) => <label key={key}>
      <span>{name}<small>{note}</small></span>
      <input disabled={disabled} type="number" step="1" min="1" max={s.ceilings?.[key] || limit}
        value={value(key)} placeholder={String(s.ceilings?.[key] ?? (key === 'timeout' ? 600 : '不设上限'))}
        onChange={e => edit(key, e.target.value)} />
    </label>)}
    {conflicts.length > 0 && <div className="opActions">
      <small role="alert">下列限制已在别处修改：{conflicts.map(([key, name]) => name + ' → ' + (live(key) || '未设置')).join('、')}。请采用最新值后再编辑，其他修改会保留。</small>
      <button type="button" disabled={disabled} onClick={adoptLatest}>采用最新值</button>
    </div>}
    <div className="opFooter"><small role="status">{notice}</small>
      <button className="main" disabled={blocked} type="submit">应用限制</button>
    </div>
  </form>
}
const checks = { passed: '通过', failed: '未通过', unverified: '未确认' }
const opinions = { reviewed: '结论未记录', skipped: '未执行', unconfirmed: '未确认',
  no_issue_seen: '未发现明显问题', needs_changes: '建议修改', inconclusive: '证据不足' }

// A successful process exit isn't an acceptance decision. Preserve the execution
// state in the ledger, but surface adverse receipts in the first line of the card.
function taskBadge(row, waiting, opinion) {
  if (waiting) return [waiting, 'warn']
  if (row.state !== 'done') return [states[row.state] || '未知', row.state]
  if (row.verification === 'failed') return ['执行已结束 · 本地验收未通过', 'error']
  if (opinion && opinion !== 'no_issue_seen')
    return ['执行已结束 · 复核' + (opinions[opinion] || '未确认'), 'warn']
  if (row.verification === 'unverified') return ['执行已结束 · 本地验收未确认', 'warn']
  if (row.verification === 'passed') return ['执行已结束 · 本地验收通过', 'ok']
  return [states.done, 'done']
}

function taskUsage(row) {
  if (row.demo) return ''
  if (row.attempts === 0) return ' · 无新调用'
  if (row.total == null) return ' · 用量未上报'
  return (row.reported < row.attempts ? ' · 部分上报 ' : ' · 已报 ') + format(row.total) + ' tok'
}

// Filter only the loaded ledger snapshot. Neither a filter nor an automatic
// refresh may change the task's state or turn a stale receipt into a new one.
const taskFilters = { all: '全部', running: '执行中', attention: '需关注' }
const attentionTones = new Set(['failed', 'error', 'warn', 'interrupted', 'unconfirmed', 'paused'])

function Tasks({ rows, s, jump, reedit, stale }) {
  const [filter, setFilter] = useState('all')
  const entries = rows.map(row => {
    const turn = s.turns.find(t => t.id === row.id)
    const running = row.state === 'running'
    const live = running && s.busy && turn && turn === s.turns.at(-1)
    const waiting = live && s.stopping ? '等待停止确认' : live && turn.state === 'waiting' ? '等待审批' : ''
    const opinion = row.independentReview === 'reviewed' ? row.reviewVerdict || 'reviewed' : row.independentReview
    const [label, tone] = taskBadge(row, waiting, opinion)
    return { row, turn, opinion, label, tone, running, attention: attentionTones.has(tone) }
  })
  const groups = {
    all: entries,
    running: entries.filter(entry => entry.running),
    attention: entries.filter(entry => entry.attention),
  }

  return <>
    {(rows.length > 0 || filter !== 'all') && <div className="opFilters" role="group" aria-label="筛选任务">
      {Object.entries(taskFilters).map(([key, name]) => (
        <button key={key} type="button" aria-pressed={key === filter} onClick={() => setFilter(key)}>
          {name} <span>{groups[key].length}</span>
        </button>
      ))}
    </div>}
    {!rows.length && !stale && <p className="opEmpty">当前项目暂无记录</p>}
    {rows.length > 0 && !groups[filter].length && <p className="opEmpty" role="status">
      {stale ? '上次读取的记录' : '已加载的记录'}中没有“{taskFilters[filter]}”任务。
      <button type="button" onClick={() => setFilter('all')}>查看全部</button>
    </p>}
    {groups[filter].map(({ row, turn, opinion, label, tone }) => {
      const canEdit = !stale && turn && ['failed','stopped'].includes(turn.state) && !s.busy && !s.write
      return <article className="opRow" key={row.id}>
        <div className="opMeta">
          <b>{modes[row.mode]} · {row.demo ? '演示' : row.write ? '写入' : '只读'}</b>
          <span className="opBadge" data-state={stale ? 'warn' : tone}>{stale ? '上次：' : ''}{label}</span>
        </div>
        <div className="opMeta opCounts"><small>{new Date(row.started).toLocaleString('zh-CN',{hour12:false})}</small>
          <small>{row.stage > 0 && '阶段 ' + row.stage + ' · '}完成 {row.completed}/{row.calls}{taskUsage(row)}</small></div>
        {row.attempts != null && !row.demo && <small>本次尝试 {row.attempts} 项 · 复用 {row.reused} 项 · 用量上报 {row.reported}/{row.attempts} 项</small>}
        {row.state === 'unconfirmed' && <p role="alert">无法确认上次请求的结果或用量。未自动重发，请先核对上游记录。</p>}
        {(row.verification || row.independentReview) && <div className="opReceipts">
          {row.verification && <span>本地验收：{checks[row.verification] || '未知'}</span>}
          {opinion && <span>文字复核：{opinions[opinion] || '未知'}</span>}
        </div>}
        <div className="opMeta opIdentity"><code title={row.id}>{row.id}</code>
          <div className="opActions">
            {canEdit && <button onClick={() => reedit(turn)}>重编任务</button>}
            {turn && <button onClick={() => jump(turn.id)}>查看<ChevronRight/></button>}
          </div>
        </div>
        {!stale && row.write && row.state === 'interrupted' && <p role="alert">写锁仍保留。先核对进程与文件改动，再在原工作区终端确认。<code>ty tasks review {row.id} --confirm</code></p>}
      </article>
    })}
    <small className="opLegend">最多显示本项目 50 条记录，只保存状态与统计。执行时自动刷新，可查看当前会话的发言。</small>
  </>
}

export function Operations({ s, initial, close, request, disabled, jump, reedit }) {
  const dialog = useRef()
  const [tab, select] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const [refresh, bump] = useState(0)
  const latest = useRef(request)
  latest.current = request
  const activeTask = tab === 'tasks' && !!s.busy
  // Close before React detaches the dialog so the browser can restore its opener.
  useLayoutEffect(() => {
    const desk = dialog.current
    desk.showModal()
    return () => desk.close()
  }, [])
  useEffect(() => {
    let alive = true, timer, retry = 2000
    if (tab === 'limits') return
    async function read(initial) {
      if (initial) setBusy(true)
      let delay = 0
      try {
        const data = await latest.current(tab)
        if (!alive) return
        if (tab === 'tasks') {
          // A failed SQLite lookup also returns items: []; it is not an empty project.
          if (data?.warning || !Array.isArray(data?.items)) throw Error(data?.warning || '任务记录格式异常')
          if (activeTask || data.items.some(row => row.state === 'running')) delay = 2000
          retry = 2000
        }
        setError('')
        setResult(data)
      } catch (e) {
        if (!alive) return
        // Only retry the read-only task list GET, never a control action.
        if (tab === 'tasks') {
          delay = retry
          retry = Math.min(30000, retry * 2)
        }
        setError('未能更新，显示的记录可能已过期。' + e.message + (delay ? `（${delay / 1000} 秒后重新读取）` : ''))
      } finally {
        if (alive) {
          setBusy(false)
          if (delay) timer = setTimeout(() => read(false), delay)
        }
      }
    }
    read(true)
    return () => { alive = false; clearTimeout(timer) }
  }, [tab, refresh, activeTask])
  const data = result
  return <dialog className="opDesk" aria-label="项目控制台" ref={dialog} onCancel={close} onClick={e => e.target === dialog.current && close()}>
    <div className="dialogInner">
      <header><b>项目控制台</b><small title={s.project}>{s.project}</small>
        {tab !== 'limits' && <button disabled={busy || disabled} aria-label="刷新当前页" title="刷新当前页" onClick={() => bump(refresh+1)}><RefreshCw/></button>}
        <button aria-label="关闭项目控制台" onClick={close}><X/></button>
      </header>
      <nav aria-label="控制台页面">{Object.entries(tabs).map(([key, [Icon, name]]) =>
        <button key={key} aria-pressed={key === tab} disabled={busy} onClick={() => { if (key !== tab) { setError(''); setResult(null); select(key) } }}>
          <Icon/>{name}</button>
      )}</nav>
      <div className="opBody" key={tab}>
        {busy && <p role="status">正在读取本机状态…</p>}
        {(error || data?.warning) && <p role="alert">{error || data.warning}</p>}
        {tab === 'tasks' && data?.items && <Tasks rows={data.items} stale={!!error} {...{s, jump, reedit}} />}
        {tab === 'limits' && <Limits key={s.workspace?.id} {...{s, request}} disabled={disabled || s.busy || s.write} />}
        {tab === 'doctor' && data?.checks && <>
          <p>只检查本机配置，不登录账号、不发送推理请求。未启用的可选功能不影响其他任务。</p>
          {data.checks.map((check) => <div className="opCheck" key={check.name}>
            <span data-state={check.state}>{check.state === 'ok' ? <CircleCheck/> : <CircleAlert/>}{states[check.state]}</span>
            <b>{check.name}</b><small>{check.detail}</small></div>)}
        </>}
        {tab === 'changes' && data && <>
          <p>当前目录的 Git 状态可能包含任务前的修改。数字分别表示新增行和删除行，未展示文件内容。</p>
          {!data.repo ? <p>{data.files || '当前目录没有可读取的 Git 仓库。'}</p> :
            [['文件状态',data.files],['未暂存',data.diff],['已暂存',data.staged]].map(([label,text]) =>
              <section key={label}><b>{label}</b><pre>{text || '无变更'}</pre></section>)}
        </>}
      </div>
    </div>
  </dialog>
}
