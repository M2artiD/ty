import React, { useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import {
  ArrowDown,
  Copy,
  ChevronRight,
  Gauge,
  Database,
  PieChart,
  PanelRight,
  Send,
  ChevronDown,
  BookOpen,
  Terminal,
  FolderOpen,
  ArrowLeftRight,
} from 'lucide-react'
import { roleName, roleId, executionGraph, graph, modes } from '../workflow.mjs'
import { summarizeUsage } from '../usage.mjs'
import { answerCopyLabel, partialAnswer, transcriptAnswer } from './client'
import { Faces, UserPicture } from './Appearance'
import { AttachButton, SentFiles } from './Attachments'
import { advancedReply, AdvancedTrace } from './Advanced'
import { Layers } from 'lucide-react'

const labels = {
  codex: 'Codex (CLI)',
  claude: 'Claude',
  anthropic: 'Claude API',
  openai: 'OpenAI',
  agy: 'Antigravity',
  gemini: 'Gemini',
  qwen: '通义千问',
  deepseek: 'DeepSeek',
  grok: 'Grok',
  custom: '自定义接口',
  ollama: 'Ollama',
  kimi: 'Kimi',
  glm: '智谱 GLM',
  openrouter: 'OpenRouter',
}
const statuses = { done: '已完成', failed: '失败', stopped: '已中断', unconfirmed: '回执未确认', running: '正在执行', queued: '等待中' }
const formatter = new Intl.DateTimeFormat('zh-CN', {
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
const time = (t) => (t ? formatter.format(t) : '')
const elapsed = (n) =>
  n.started ? Math.round(Math.max(0, (n.ended || Date.now()) - n.started) / 1000) + 's' : ''
const who = (n) => n.provider.split('-')[0]
const display = (n) =>
  (labels[who(n)] || who(n)) +
  (n.provider.includes('-') ? ' · ' + n.provider.slice(n.provider.indexOf('-') + 1) : '')
const model = (n) => n.actualModel || n.model || '默认模型'
const named = (turn, id) =>
  id.startsWith('pick_')
    ? roleName(turn.mode, id.slice(5)).split(' · ')[0] + ' · 选择技能'
    : roleName(turn.mode, id)
const num = (n) =>
  Number.isFinite(n) ? Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(n) : '—'
const tokens = (n) =>
  !Number.isFinite(n)
    ? '—'
    : n >= 1e9
      ? num(n / 1e9) + 'B'
      : n >= 1e6
        ? num(n / 1e6) + 'M'
        : n >= 1e3
          ? num(n / 1e3) + 'k'
          : num(n)
const mdParts = {
  img: ({ alt }) => <span>{alt}</span>,
  a: ({ href, children }) =>
    /^https?:\/\//.test(href) ? (
      <a target="_blank" rel="noreferrer" href={href}>
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
}
export function tone(n) {
  const p = who(n)
  if (['claude', 'anthropic', 'kimi'].includes(p)) return 'amber'
  if (['gemini', 'agy', 'qwen', 'glm'].includes(p)) return 'violet'
  if (['openai', 'codex'].includes(p)) return 'ice'
  return 'mint'
}
export function Portrait({ n, role, active = false, interactive = false, preview = false }) {
  const icon = <span aria-hidden="true" className={'portrait ' + tone(n) + (active ? ' pulsing' : '')} />
  return preview ? (
    icon
  ) : (
    <Faces n={n} role={role} interactive={interactive}>
      {icon}
    </Faces>
  )
}
function Stamp({ n, t, id, at }) {
  const role = n.label || named(t, id)
  const seq = t.flow ? [] : executionGraph(t.mode, !!t.nodes.extra, t.brief)
  const phase = seq.findIndex((stage) => stage.includes(id))
  const stats = summarizeUsage([n])
  const emblem = { ice: '❖', amber: '✳', violet: '✦', mint: '❈' }[tone(n)]
  return (
    <div className="stamp">
      <b>
        <i aria-hidden="true">{emblem}</i>
        {display(n)}
      </b>
      <span className="modelTag" title={model(n)}>
        {model(n)}
      </span>
      {t.mode !== 'single' && (
        <span className="phaseTag">
          {phase >= 0 && seq.length > 1 ? '↳ 第 ' + (phase + 1) + '/' + seq.length + ' 段 · ' : ''}
          {n.phase ? '第 '+n.phase+' 批 · ':''}
          {role}
        </span>
      )}
      {id.startsWith('pick_') && t.mode === 'single' && <span className="phaseTag">{role}</span>}
      {n.skillChoice && (
        <span className="tySkillStamp" data-skill-choice={n.skillChoice} title={n.skillChoice}>
          <BookOpen />
          {t.demo ? '离线预览 · 未加载' : n.skillChoice}
        </span>
      )}
      {n.verdict && <span className="avVerdict" data-verdict={n.verdict}>
        {{pass:'通过',revise:'需修订',blocked:'阻断'}[n.verdict]}</span>}
      {n.reused && <span className="tySkillStamp">已复用</span>}
      {n.autoSkill && (
        <span className="tySkillStamp" data-auto-skill={n.autoSkill} title={'自动加载 · ' + n.autoSkill}>
          <BookOpen />
          {n.autoSkill}
        </span>
      )}
      {n.started && (
        <span className="elapsed">
          {stats.total != null && !t.demo
            ? tokens(stats.total) + ' tok · ' + num(stats.rate) + ' tok/s · '
            : ''}
          本段 {elapsed(n)}
        </span>
      )}
      <time>{time(at)}</time>
      {n.state !== 'done' && <small className={'nodeState ' + n.state}>{statuses[n.state]}</small>}
    </div>
  )
}

function Operation({ op }) {
  const terminal = op.kind === 'terminal'
  const lines = op.text.split('\n')
  const command = lines[0].replace(/^\$\s*/, '')
  const code = op.code
  const status = code == null ? '' : code === 0 ? '✓ 0' : '✕ ' + code
  return (
    <details className="operation">
      <summary>
        <span className="opKind">{terminal ? '终端' : op.kind === 'tool' ? '工具' : '记录'}</span>
        <code>{command}</code>
        {status && <span className={'exitMark ' + (code ? 'bad' : '')}>{status}</span>}
        <time>{time(op.at)}</time>
        <ChevronRight />
      </summary>
      <pre>
        {terminal ? '$ ' + command + (lines.length > 1 ? '\n\n' + lines.slice(1).join('\n') : '') : op.text}
      </pre>
    </details>
  )
}

function ActionBlock({ items, n }) {
  if (!items.length && n.state !== 'running') return null
  if (items.length === 1 && items[0].kind !== 'log' && n.state !== 'running')
    return <Operation op={items[0]} />
  return (
    <details className="activity">
      <summary>
        <span>
          {n.state === 'running'
            ? '正在执行'
            : n.state === 'done'
              ? '已完成 ' + items.length + ' 个步骤'
              : statuses[n.state]}{' '}
          ({items.length} 项操作){n.state === 'running' ? '…' : ''}
        </span>
        <time>{time(items.at(-1)?.at || n.started)}</time>
        <span className="expand">展开</span>
        <ChevronRight />
      </summary>
      <div className="nestedOps">
        {items.length
          ? items.map((op, k) =>
              op.kind === 'log' ? (
                <div className="logEntry" key={k}>
                  <time>{time(op.at)}</time>
                  <span>{op.text}</span>
                </div>
              ) : (
                <Operation key={k} op={op} />
              ),
            )
          : '正在等待首条操作记录…'}
      </div>
    </details>
  )
}

function EventRow({ id, n, t, copy, actions, showAnswer, at }) {
  const [fold, setFold] = useState(false)
  const incomplete = partialAnswer(n)
  const answeredAt = time(n.ended || actions.at(-1)?.at || n.started)
  return (
    <article className={'streamEvent ' + tone(n)} data-owner={id}>
      <Portrait n={n} role={n.role || id} active={n.state === 'running'} interactive />
      <div className="eventBody">
        <div className="eventHeading">
          <Stamp {...{ id, n, t, at }} />
          {showAnswer && n.text && (
            <div className="rowTools">
              <button
                title={answerCopyLabel(n)}
                aria-label={answerCopyLabel(n)}
                onClick={() => copy(transcriptAnswer(n))}
              >
                <Copy />
                <span>{incomplete ? answerCopyLabel(n) : '复制'}</span>
              </button>
              <button
                title={fold ? '展开回答' : '收起回答'}
                aria-expanded={!fold}
                onClick={() => setFold(!fold)}
              >
                <ChevronDown className={fold ? '' : 'up'} />
              </button>
            </div>
          )}
        </div>
        {!n.skillChoice && (actions.length || (!n.selector && n.state === 'running')) ? (
          <ActionBlock items={actions} n={n} />
        ) : null}
        {showAnswer && !fold && n.text && (
          <div className="bubble">
            {incomplete && n.state !== 'running' && (
              <small className="fragmentNotice">
                {n.state === 'done' && !n.error ? '仅显示截取的片段' : '未完成片段，不是最终回答'}
              </small>
            )}
            <div className="markdown">
              {advancedReply(t,id,n) || (n.text.length > 24000 || n.text.split('\n', 601).length > 600 ? (
                <pre>{n.text}</pre>
              ) : (
                <Markdown components={mdParts}>{n.text}</Markdown>
              ))}
            </div>
            {answeredAt !== time(at) && <time>{answeredAt}</time>}
          </div>
        )}
        {showAnswer && n.error && (
          <div className="bubble failure">
            {n.error}
            <time>{time(n.ended)}</time>
          </div>
        )}
      </div>
    </article>
  )
}

// Replay public actions by timestamp. Only adjacent actions belonging to the
// same invocation are grouped; later replies stay after interleaving workers.
export function eventRows(t) {
  const events = []
  for (const [id, n] of Object.entries(t.nodes)) {
    if (!n.started || ['skipped', 'queued'].includes(n.state)) continue
    if (n.skillChoice) {
      events.push({ id, n, at: n.ended || n.started, answer: true })
      continue
    }
    const list = n.actions?.length
      ? n.actions
      : (n.logs || []).map((text) => ({ text, kind: 'log', at: n.started }))
    for (const a of list) events.push({ id, n, at: a.at || n.started, action: a })
    events.push({ id, n, at: n.ended || list.at(-1)?.at || n.started, answer: true })
  }
  for (const note of t.notes) events.push({ note, at: note.at || t.ended || t.started })
  events.sort((a, b) => a.at - b.at)
  const rows = []
  for (const e of events) {
    if (e.note) {
      rows.push(e)
      continue
    }
    let last = rows.at(-1)
    if (last?.id !== e.id) {
      last = { id: e.id, n: e.n, at: e.at, actions: [], showAnswer: false }
      rows.push(last)
    }
    if (e.action) last.actions.push(e.action)
    if (e.answer) last.showAnswer = true
  }
  return rows.filter(
    (r) =>
      r.note ||
      r.actions.length ||
      (r.showAnswer && (r.n.skillChoice || r.n.text || r.n.error || r.n.state !== 'done')),
  )
}

export function ChatStream({ s, copy, send, disabled, Approval, approvalTurn, openTurn, openHandoff,openAdvanced }) {
  const box = useRef()
  const pin = useRef(true)
  const [scrolled, setScrolled] = useState(false)
  const last = s.turns.at(-1)
  useEffect(() => {
    pin.current = true
  }, [last?.id])
  useEffect(() => {
    if (pin.current) box.current.scrollTop = box.current.scrollHeight
  }, [s])
  useEffect(() => {
    // A narrower window or a taller composer can reflow the transcript
    // without a scroll event. Only follow the tail for a pinned reader.
    const el = box.current
    const observer = new ResizeObserver(() => {
      if (pin.current) el.scrollTop = el.scrollHeight
      else if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) {
        pin.current = true
        setScrolled(false)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <>
      <div
        className="stream"
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget
          pin.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
          setScrolled(!pin.current)
        }}
      >
        {s.turnCount > s.turns.length && <div className="hint">显示最近 {s.turns.length} 轮对话</div>}
        {s.turns.map((t) => (
          <section key={t.id} id={'turn-' + t.id} className="turn">
            <div className="myMessage">
              <div className="user">
                {t.demo && <small>离线试运行</small>}
                {t.prompt}
                {!!t.sources?.length && (
                  <small className="tySources">引用 · {t.sources.map((ref) => ref.label).join('、')}</small>
                )}
                {t.handoffId && <small className="tySources">已保存蜂群交接 · {t.handoffId.slice(0, 8)}</small>}
                <SentFiles items={t.attachments} />
                <time>{time(t.started)}</time>
              </div>
              <UserPicture />
            </div>
            {eventRows(t).map((row, i) =>
              row.note ? (
                <div key={'note-' + i} className="note">
                  @{row.note.target} · {row.note.text}
                  <SentFiles items={row.note.attachments} />
                </div>
              ) : (
                <EventRow key={row.id + '-' + i} {...row} t={t} copy={copy} />
              ),
            )}
            {t.flow && <AdvancedTrace {...{turn:t,s,send,disabled,openAdvanced}}/>}
            {t === approvalTurn && t.gate && !['done', 'stopped', 'failed'].includes(t.state) && (
              <Approval key={t.gate} turn={t} {...{ send, disabled }} />
            )}
            {t.error && <div className="error">{t.error}</div>}
            {s.bridge && ['done', 'stopped', 'failed'].includes(t.state) && (
              <div className="tyTurnHandoff">
                <button
                  className="saveTrace"
                  disabled={disabled || s.busy || s.write}
                  title={t.handoffId ? '查看已保存的交接单' : '把本轮任务、可见产出和操作摘要保存在本机'}
                  onClick={() => openTurn(t)}
                >
                  <ArrowLeftRight />
                  {t.handoffId ? '查看交接单' : '保存本轮交接'}
                </button>
                {last?.id === t.id && <button onClick={openHandoff}>接续其他对话</button>}
              </div>
            )}
          </section>
        ))}
      </div>
      {scrolled && (
        <button
          className="latest"
          onClick={() => {
            pin.current = true
            box.current.scrollTop = box.current.scrollHeight
            setScrolled(false)
          }}
        >
          <ArrowDown />
          最新消息
        </button>
      )}
    </>
  )
}

export function ComposeTray({
  s,
  terminalGate,
  online,
  meeting,
  disabled,
  locked,
  submit,
  value,
  target,
  targets,
  setTarget,
  send,
  open,
  files,
  toggleCommands,
  togglePanel,
  panel,
  mentionId,
  temporaryMode,
  advancedMode, openAdvanced,
}) {
  const team = graph(s.mode, s.extra, s.brief).flat()
  const active = team[0]
  const selected = mentionId || s.config[active].provider
  const info = s.providers.find((p) => p.id === selected)
  const u = s.usage
  const ratio =
    u.input > 0 && u.cached != null && u.counts.input === u.counts.cached
      ? Math.min(100, (100 * u.cached) / u.input)
      : null
  const ctx = Math.min(100, Math.round((s.contextLength * 100) / 15000))
  const roster = [
    ['AG', 'agy'],
    ['CL', 'claude'],
    ['CX', 'codex'],
  ]
  return (
    <div className="tray">
      <div className="trayLeft">
        {meeting ? (
          <select aria-label="发言对象" value={target} onChange={(e) => setTarget(e.target.value)}>
            {!targets.includes(target) && (
              <option disabled value={target}>
                请选择
              </option>
            )}
            {targets.map((k) => (
              <option key={k} value={k}>
                @{k}
              </option>
            ))}
          </select>
        ) : (
          <button
            className="chooseAgent"
            disabled={locked}
            title={advancedMode ? '选择高级执行模式' : temporaryMode ? '查看临时分工' : '切换成员与模型'}
            onClick={() => advancedMode ? openAdvanced() : temporaryMode ? open('scope') :
              (s.mode === 'single' && !mentionId ? open('role:' + active) : togglePanel())}
          >
            {advancedMode ? '高级执行' : s.mode === 'single' || mentionId
              ? display({ provider: selected }) +
                ' · ' +
                (mentionId ? info?.model || '默认' : s.config[active].model || info?.model || '默认')
              : modes[s.mode] + ' · ' + s.calls + ' 次'}
            <ChevronDown />
          </button>
        )}
        {s.workspace && (
          <button
            className="trayIcon workspaceButton"
            title={'切换工作区或打开终端 · ' + s.workspace.path}
            aria-label="管理工作区"
            onClick={() => open('workspace')}
          >
            <FolderOpen />
            <span>{s.project}</span>
          </button>
        )}
        <button className="trayIcon" title="控制面板" aria-pressed={panel} onClick={togglePanel}>
          <PanelRight />
        </button>
        <button className="trayIcon desktopAction" disabled={locked} title="高级执行模式" onClick={()=>openAdvanced()}>
          <Layers/>
        </button>
        <button
          className="trayIcon desktopAction"
          aria-pressed={!!s.autoSkills}
          title="本机技能"
          onClick={() => open('skills')}
        >
          <BookOpen />
        </button>
        <button
          className="trayIcon desktopAction"
          disabled={locked}
          title="快捷命令"
          onClick={toggleCommands}
        >
          <Terminal />
        </button>
        <AttachButton scope="composer" disabled={meeting ? disabled || s.write : locked} draft={files} />
      </div>
      <div className="trayCenter">
        <button className="meterPill" title="已上报输出 Token ÷ 端到端有效耗时" onClick={togglePanel}>
          <Gauge />
          <b>{num(u.rate)}</b> tok/s
        </button>
        <button
          className="meterPill cache"
          onClick={togglePanel}
          title={'已上报 ' + u.reported + '/' + u.calls + ' 次调用 · 缓存读取 / 输入'}
        >
          <Database />
          {tokens(u.total)} tok · 缓存 <strong>{ratio == null ? '—' : num(ratio) + '%'}</strong>
        </button>
        <button
          className="meterPill"
          onClick={togglePanel}
          title={'CLI 会话历史 ' + s.contextLength + ' / 15,000 字符'}
        >
          <PieChart />
          上下文 <b>{ctx}%</b>
        </button>
        <span className="providerLights">
          {roster.map(([alias, id]) => {
            const p = s.providers.find((p) => p.id === id)
            const running = Object.values(s.turns.at(-1)?.nodes || {}).some(
              (n) => who(n) === id && n.state === 'running',
            )
            return (
              <span key={id} title={(p?.name || alias) + ' · ' + (p?.blockedReason || '仅表示 CLI 检测状态，未查询订阅额度')}>
                {alias}{' '}
                <b className={running ? 'inUse' : p?.ready ? 'present' : ''}>
                  {running ? '运行中' : p?.blockedReason ? '受限' : p?.ready ? '已检测' : '未检测'}
                </b>
              </span>
            )
          })}
        </span>
      </div>
      <div className="trayEnd">
        {s.busy && (
          <button
            className="interrupt"
            data-testid={terminalGate ? 'terminal-cancel' : undefined}
            aria-describedby={terminalGate ? 'terminal-gate' : undefined}
            disabled={disabled || s.stopping}
            onClick={() => send('/stop')}
          >
            {s.stopping ? '等待停止确认' : terminalGate ? '取消本轮' : '中断'}
          </button>
        )}
        {/* Keep the disabled submit target in place: a second click must not cancel this run. */}
        {!s.busy && <kbd className="sendShortcut" aria-hidden="true">Ctrl + Enter</kbd>}
        <button
          className="orangeSend"
          title={meeting ? '发言 · Ctrl + Enter' : '提交 · Ctrl + Enter'}
          disabled={
            disabled ||
            (!value.trim() && !files.items.length) ||
            s.write ||
            (s.busy && !meeting) ||
            (meeting && !targets.includes(target))
          }
          onClick={submit}
        >
          <Send />
          {meeting ? '发言' : s.demo ? '试运行' : '发送'}
        </button>
      </div>
    </div>
  )
}
