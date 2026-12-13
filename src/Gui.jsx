// @failureMode fail-closed
import React, { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  FolderOpen,
  SlidersHorizontal,
  Check,
  Download,
  Gauge,
  UsersRound,
  GitBranch,
  MessageSquare,
  MessagesSquare,
  Columns2,
  Plus,
  X,
  ChevronRight,
  CodeXml,
  Bug,
  ListChecks,
  BookOpen,
  Terminal,
  ArrowUpRight,
  ArrowLeftRight,
  ClipboardList,
  KeyRound,
  FileDiff,
  ShieldCheck,
} from 'lucide-react'
import { ChatStream, ComposeTray, Portrait } from './ChatStream'
import library from './library.png'
import { AppearanceProvider, AppearanceSettings, useAppearance, usePicture } from './Appearance'
import { WorkspacePicker } from './WorkspacePicker'
import { CodexRoom } from './CodexRoom'
import { SkillManager } from './SkillManager'
import { HandoffDialog } from './HandoffDialog'
import {
  AttachButton,
  PendingFiles,
  encodeFiles,
  messageWithFiles,
  useFileArea,
  useFileDraft,
} from './Attachments'
import { modes, graph, roleName, instruction, autoSkillRoles, route, taskShortcut } from '../workflow.mjs'
import { Logo } from './Visuals'
import { callPlan, downloadMarkdown, transcriptAnswer } from './client'
import { submissions } from './submission'
import { Operations } from './Operations'
import { ServiceSettings } from './ServiceSettings'
import { MainWorkflowTeams } from './TeamPresets'
import { ProjectMemory } from './ProjectMemory'
import { UsageGroups } from './UsageGroups'

import './gui.css'
import './stream.css'

const modeIcons = { single: MessageSquare, meeting: MessagesSquare, swarm: GitBranch, parallel: Columns2 }
const choices = ['single', 'swarm', 'meeting', 'parallel']
const fmt = (n) => (Number.isFinite(n) ? n.toLocaleString('zh-CN') : '—')
const rate = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—')
const label = (mode, id) =>
  id.startsWith('pick_') ? roleName(mode, id.slice(5)).split(' · ')[0] + ' · 选择技能' : roleName(mode, id)
const codeReviewDraft = '审查代码。能读取本机项目的成员请查看相关模块；不能读取的成员只根据我提供的材料评审，缺少证据时请指出。按严重程度列出问题、位置和修改建议。'
const examples = [
  [CodeXml, '审查代码', codeReviewDraft],
  [Bug, '排查错误', '帮我分析以下报错的根因，并给出最小修复和验证步骤。\n\n错误信息：'],
  [ListChecks, '规划任务', '将以下任务拆成可独立执行的步骤，列出依赖和验收条件。\n\n目标：'],
]
function Sky() {
  const stars = Array.from({ length: 134 }, (_, i) => [
    (i * 1567) % 1400,
    ((i + 4) * 7871) % 635,
    i % 7 === 0 ? 1.55 : 0.88,
  ])
  return (
    <svg className="sky" viewBox="0 0 1400 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#0e1020" />
          <stop offset=".47" stopColor="#302957" />
          <stop offset=".72" stopColor="#9364ac" />
          <stop offset=".92" stopColor="#e986a2" />
        </linearGradient>
        <radialGradient id="light">
          <stop stopColor="#c3aeff" stopOpacity=".48" />
          <stop offset="1" stopColor="#b79cff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="moon" x2="0.3" y2="1">
          <stop stopColor="#fff4d7" />
          <stop offset="1" stopColor="#d1ade9" />
        </linearGradient>
        <linearGradient id="streak">
          <stop stopColor="#b2a7ff" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" stopOpacity=".8" />
        </linearGradient>
        <path
          id="pine"
          d="M0 0 -8 23 -4 22 -14 42 -8 39 -20 63 -13 59 -26 86 -14 80 -32 112 -3 106 -3 130 3 130 3 106 32 112 14 80 26 86 13 59 20 63 8 39 14 42 4 22 8 23Z"
        />
      </defs>
      <path fill="url(#sky)" d="M0 0H1400V900H0z" />
      <circle className="moon" cx="1075" cy="268" r="369" fill="url(#light)" />
      {stars.map(([x, y, r], i) => (
        <circle key={i} cx={x} cy={y} r={r} opacity={0.32 + (i % 5) * 0.12} fill="#fff" />
      ))}
      <g stroke="url(#streak)" strokeLinecap="round">
        <path d="M484 83l-184 78" transform="rotate(180 392 122)" />
        <path d="M733 205l131-55" />
      </g>
      <circle className="moon" cx="1075" cy="268" r="71" fill="url(#moon)" />
      <g className="moon" fill="#d7b8f1" opacity=".22">
        <path d="M784 314l169-17 64 2 61-7 62 6-103 6-19 4zM985 321l234-13 118 7-235 7z" />
      </g>
      <path
        fill="#70518f"
        d="M0 453 122 410 185 421 282 499 382 486 460 556 507 541 616 598 725 579 769 591 838 553 871 557 942 489 978 495 1079 403 1116 417 1173 378 1281 417 1400 340V900H0Z"
      />
      <path
        fill="#493e75"
        d="M0 368 130 474 231 463 314 540 349 528 400 554 493 580 560 632 659 651 762 622 847 626 966 565 1066 527 1170 460 1202 465 1278 411 1400 369V900H0Z"
      />
      <path
        fill="#302e57"
        d="M0 405 111 529 194 574 278 561 364 628 452 646 534 677 651 690 830 684 972 606 1027 613 1132 539 1242 488 1334 516 1400 467V900H0Z"
      />
      <path fill="#201e3b" d="M0 545Q191 626 360 689T700 737Q1062 681 1400 494V900H0Z" />
      {[0, 1].map((row) => (
        <g key={row} fill={row ? '#101221' : '#1d1c38'}>
          {Array.from({ length: 100 }, (_, i) => {
            const x = i * 14 + row * 8
            const scale = (0.12 + Math.abs(x - 690) / 1300) * (1 + ((i * 53) % 71) / 84) * (row ? 1.6 : 0.93)
            return (
              <use
                key={i}
                href="#pine"
                transform={
                  'translate(' +
                  x +
                  ' ' +
                  (742 + row * 89 - 170 * Math.pow(Math.abs(x - 680) / 700, 2) - scale * 84) +
                  ') scale(' +
                  scale +
                  ')'
                }
              />
            )
          })}
        </g>
      ))}
      <path fill="#101221" d="M0 679Q314 817 700 825T1400 612V900H0Z" />
    </svg>
  )
}

function Modal({ title, close, children }) {
  const ref = useRef()
  useEffect(() => {
    ref.current.showModal()
  }, [])
  return (
    <dialog ref={ref} onCancel={close} onClick={(e) => e.target === ref.current && close()}>
      <div className="dialogInner">
        <header>
          <b>{title}</b>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
function Toggle({ title, on, disabled, onClick }) {
  return (
    <button className="switch" role="switch" aria-checked={on} disabled={disabled} onClick={onClick}>
      <span>{title}</span>
      <i />
    </button>
  )
}
function Approval({ turn, send, disabled }) {
  const [draft, setDraft] = useState(turn.gate)
  const changed = draft !== turn.gate
  const error = !draft.trim() ? '计划不能为空。' : changed && draft.length > 31990 ? '修订内容不能超过 31990 个字符。' : ''
  return (
    <section className="approval" data-testid="plan-approval" aria-labelledby="plan-title">
      <b id="plan-title">审核只读计划</b>
      <div id="plan-help">可直接确认或先修改计划。确认后继续执行，不会授予写入权限。</div>
      <textarea
        aria-label="审核内容"
        aria-describedby={error ? 'plan-help plan-error' : 'plan-help'}
        aria-invalid={!!error}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={4}
      />
      {error && <div id="plan-error" role="alert">{error}</div>}
      <button
        className="main"
        data-testid="plan-approve"
        aria-describedby="plan-help"
        onClick={() => send(changed ? '/approve ' + draft : '/approve')}
        disabled={disabled || !!error}
      >
        <Check />
        确认并继续
      </button>
    </section>
  )
}
function historyText(s) {
  return s.turns
    .flatMap((t) => [
      '## ' + (t.demo ? '[演示] ' : '') + t.prompt,
      ...(t.error ? ['本轮未完成 · ' + t.error] : []),
      ...Object.entries(t.nodes)
        .filter(([, n]) => n.text || n.error || n.skillChoice)
        .map(
          ([id, n]) =>
            '### ' +
            label(t.mode, id) +
            ' · ' +
            n.provider +
            '\n\n' +
            (n.autoSkill ? '自动加载 · ' + n.autoSkill + '\n\n' : '') +
            [n.skillChoice || transcriptAnswer(n), n.error && '错误：' + n.error].filter(Boolean).join('\n\n'),
        ),
      ...t.notes.map((n) => '@' + n.target + ' ' + n.text),
    ])
    .join('\n\n')
}
function MemberEditor({ role, s, request, disabled, close }) {
  const member = s.config[role]
  const [provider, setProvider] = useState(member.provider)
  const [model, setModel] = useState(member.model)
  const [task, setTask] = useState(null)
  const [error, setError] = useState('')
  const [revision] = useState(s.revision)
  const stale = revision !== s.revision
  const invalidModel = !!model && !/^[a-z0-9][a-z0-9_./:@+-]*$/i.test(model)
  useEffect(() => {
    let alive = true
    request('role-current', { role }).then((data) => {
      if (typeof data?.task !== 'string') throw Error('未能读取职责，请重新打开成员设置。')
      if (alive) setTask(data.task)
    }).catch((e) => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [role])
  const options = s.providers.filter((p) => p.ready || p.id === provider || p.auth === 'unknown')
  const title = roleName(s.mode, role).split(' · ')[0]
  return (
    <Modal title={'配置' + title} close={close}>
      <label>
        服务和账号
        <select
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value)
            setModel('')
          }}
        >
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · @{p.id}
            </option>
          ))}
        </select>
      </label>
      <label>
        模型 ID
        <input
          value={model}
          maxLength={150}
          onChange={(e) => setModel(e.target.value)}
          placeholder="留空使用服务默认值"
        />
      </label>
      <label>
        角色职责（提示词）
        <textarea
          className="roleTask"
          rows={4}
          value={task ?? ''}
          disabled={task === null || disabled}
          maxLength={2000}
          onChange={(e) => setTask(e.target.value)}
          placeholder={task === null ? '正在读取…' : instruction(s.mode, role, s.brief)}
        />
      </label>
      <button disabled={!task || disabled} onClick={() => setTask('')}>恢复默认职责</button>
      <small> {task?.length ?? 0} / 2000</small>
      <p>留空使用默认职责。保存后从下一轮起生效，不会发送任务或授予写入权限。切换账号后请核对技能接收方。</p>
      {stale ? <p role="alert">终端配置已变化，请先复制草稿，重新打开成员设置。</p>
        : invalidModel ? <p role="alert">模型 ID 应以字母或数字开头，不能含空格。</p>
        : error && <p role="alert">{error}</p>}
      <button
        className="main"
        disabled={disabled || task === null || stale || invalidModel}
        onClick={async () => {
          setError('')
          try {
            await request('role-update', { role, provider, model, task })
            close()
          } catch (e) { setError(e.message) }
        }}
      >
        保存分工
      </button>
    </Modal>
  )
}
function Console({
  s,
  online,
  send,
  busyRequest,
  sendingFiles,
  notice,
  toast,
  workspaceAction,
  drafts,
  codexAction,
  bridgeAction,
  controlAction,
  connectionIssue,
  retryConnection,
}) {
  const [panel, setPanel] = useState(false)
  const [modal, setModal] = useState(null)
  const draftKey = s.workspace?.id
  const [historyChoice, setHistoryChoice] = useState(null)
  const files = useFileDraft(drafts, draftKey)
  const [references, updateReferences] = useState(() => drafts.get(draftKey)?.references || [])
  const setReferences = (refs) => {
    drafts.set(draftKey, { ...drafts.get(draftKey), references: refs })
    updateReferences(refs)
  }
  const addReference = (ref) => {
    const next = [...references.filter((r) => r.id !== ref.id), ref]
    if (next.length > 4 || next.reduce((n, r) => n + r.text.length, 0) > 12000)
      throw Error('最多可合并 4 份引用，合计不超过 12000 字。请再选短一些。')
    setReferences(next)
    setPanel(false)
    requestAnimationFrame(() => field.current?.focus())
  }
  const [initialTrace, setInitialTrace] = useState(null)
  const openHandoff = () => {
    if (!s.bridge) return toast('请重新启动 ty 以使用对话交接')
    setInitialTrace(null)
    setModal('handoff')
  }
  const openTurn = async (turn) => {
    try {
      const data = turn.handoffId
        ? await bridgeAction('trace', { id: turn.handoffId })
        : await bridgeAction('save', { turnId: turn.id })
      setInitialTrace(data)
      setModal('handoff')
    } catch (e) {
      toast(e.message)
    }
  }
  const handoffButton = (
    <button className="handoffHub" onClick={openHandoff} title="接续 Codex、Claude Code 对话和查看蜂群记录">
      <ArrowLeftRight />
      对话交接 <span>{s.bridge?.recording ? '自动留痕' : 'Codex / CC'}</span>
      <ChevronRight />
    </button>
  )
  const noteDrafts = useRef(new Map())
  const supplements = useFileDraft(noteDrafts.current, 'note')
  const [text, updateText] = useState(() => drafts.get(draftKey)?.text || '')
  const setText = (value) => {
    drafts.set(draftKey, { ...drafts.get(draftKey), text: value })
    updateText(value)
  }
  const [note, setNote] = useState('')
  const [target, setTarget] = useState('all')
  const appearance = useAppearance()
  const { theme } = appearance.prefs
  const dim = appearance.preview ?? appearance.prefs.dim
  const wall = usePicture('wallpaper')
  const [showTerminal, setShowTerminal] = useState(false)
  const [mentionOpen, setMentionOpen] = useState(false)
  const mention = text.match(/^\s*@([a-z0-9_\p{Script=Han}-]*)(?:\s|$)/iu)?.[1]?.toLowerCase()
  const matchId = mention === 'ag' ? 'agy' : mention
  const mentionItems = s.providers.filter(
    (p) => (p.ready || p.auth === 'unknown') && (!mention || p.id.startsWith(matchId)),
  )
  useEffect(() => {
    const esc = (e) => {
      if (e.key === 'Escape' && !modal && !appearance.editor) {
        setPanel(false)
        setMentionOpen(false)
        setShowTerminal(false)
      }
    }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [modal, appearance.editor])
  const modePicker = (
    <div className="modeRow">
      {choices.map((k) => {
        const Icon = modeIcons[k]
        return (
          <button
            key={k}
            aria-pressed={s.mode === k}
            disabled={s.busy || busyRequest || !online || s.write}
            onClick={() => send('/mode ' + k)}
          >
            <Icon />
            {modes[k]}
          </button>
        )
      })}
    </div>
  )

  const [, clock] = useState(0)
  const field = useRef()
  const close = () => setModal(null)
  const last = s.turns.at(-1)
  // Write permission is requested before the new turn appears in the stream.
  const terminalGate = s.gate === 'write' || (s.gate === 'plan' && !!(s.write || last?.write))
  const approvalTurn = s.busy && s.gate === 'plan' && !terminalGate ? last : null
  const meeting = s.busy && !terminalGate && last?.mode === 'meeting' && !last.nodes.final?.started
  const disabled = busyRequest || !online || s.workspace?.picking || !!s.accountPending
  const onAccount = (action, value) =>
    codexAction(
      action,
      action === 'save' ? value : action === 'probe' ? { account: value } : value ? { alias: value } : {},
    )
  const onMeet = (data) =>
    codexAction('meet', {
      ...data, ...(references.length && { reference: references }),
      isolated: omitHistory(data.team),
    }, files.items)
  const openRoom = () => {
    if (!Object.hasOwn(s, 'codexPreset')) return toast('请重新启动 ty，使用新版多账号会议')
    setModal('codex')
    if (
      !disabled &&
      !s.busy &&
      !s.write &&
      s.providers.some((p) => p.id.startsWith('codex-') && p.auth === 'unknown')
    )
      onAccount('checkAll').catch((e) => toast(e.message))
  }
  const roomButton = (
    <button className="openCodexRoom" onClick={openRoom} title="Codex 多账号与一键开会">
      <UsersRound />
      <span>
        <span className="roomProvider">Codex </span>多账号
      </span>
    </button>
  )
  const startPreset = async () => {
    if (
      !s.codexPreset ||
      (!text.trim() && !files.items.length) ||
      !s.codexPreset.team.every((id) =>
        s.providers.some(
          (p) =>
            p.id === id &&
            (s.demo ||
              (p.health?.state !== 'signed-out' &&
                (p.auth === 'unknown' || (p.ready && (p.auth === 'chatgpt' || p.id === 'codex'))))),
        ),
      )
    )
      return openRoom()
    try {
      await onMeet({ ...s.codexPreset, topic: messageWithFiles(text, files.items) })
      setReferences([])
      files.clear()
      setText('')
    } catch (e) {
      if (files.items.length) files.setError(e.message)
      toast(e.message)
    }
  }
  const openWorkspace = () =>
    s.workspace ? setModal('workspace') : toast('请重新启动 ty，使用新版工作区面板')
  useEffect(() => {
    document.title = s.project + ' · ty 控制台'
  }, [s.project])
  const locked = disabled || s.busy || s.write
  const draftFiles = meeting ? supplements : files
  const filesLocked = disabled || (s.busy && !meeting) || s.write
  const area = useFileArea(draftFiles, filesLocked || modal || appearance.editor)
  const value = meeting ? note : text
  const fill = meeting ? setNote : setText
  useEffect(() => {
    if (!s.busy) return
    const timer = setInterval(() => clock((n) => n + 1), 500)
    return () => clearInterval(timer)
  }, [s.busy])
  useEffect(() => {
    setNote('')
    setTarget('all')
    supplements.clear()
  }, [last?.id])
  useEffect(() => {
    const area = field.current
    if (area) {
      area.style.height = 'auto'
      area.style.height = Math.min(166, area.scrollHeight) + 'px'
    }
  }, [value])
  const copy = (text) =>
    navigator.clipboard
      .writeText(text)
      .then(() => toast('已复制'))
      .catch(() => toast('浏览器不允许访问剪贴板'))
  const team = graph(s.mode, s.extra, s.brief).flat()
  const autoRoles = autoSkillRoles(s.mode, s.extra, s.brief, s.config, s.skills, s.autoSkills)
  const presetExtra = s.codexPreset?.team.length === 3
  const presetBrief = !!s.codexPreset?.brief
  const { picks: presetPicks, calls: presetCalls } = callPlan({
    ...s,
    mode: 'meeting',
    extra: presetExtra,
    brief: presetBrief,
  })
  const once = taskShortcut(text)
  const direct = !s.busy && route(once ? once.prompt : text, s.providers)
  // Directing a task to the already configured account keeps its selected
  // model. Changing account drops that model, just as terminal.run does.
  const mentionId = direct && direct.id !== s.config.single.provider ? direct.id : undefined
  const running = s.busy && ['running', 'waiting'].includes(last?.state) ? last : null
  const previewMode = direct ? 'single' : once?.mode || s.mode
  const preview = running
    ? { ...s, mode: running.mode, brief: !!running.brief, extra: !!running.nodes.extra,
        calls: Object.keys(running.nodes).length, config: { ...s.config, ...running.nodes } }
    : s.busy || previewMode === s.mode
      ? s
      : { ...s, mode: previewMode, brief: previewMode === 'meeting' && s.meetingBrief }
  if (!s.busy && preview !== s) preview.calls = callPlan(preview).calls
  const previewLabel = preview.mode === 'meeting' ? (preview.brief ? '轻量会议' : '完整会议') : modes[preview.mode]
  const recipients = graph(preview.mode, preview.extra, preview.brief).flat()
    .map((role) => ({ role, id: direct?.id || s.config[role].provider }))
  const audience = [...new Set(recipients.map((r) => r.id))]
  const isCommand = text.trimStart().startsWith('/') && !once
  const missing = !isCommand && !s.busy && !s.demo && !s.write && audience.filter(id => {
    const provider = s.providers.find(item => item.id === id)
    return !provider?.ready && provider?.auth !== 'unknown'
  })
  const remoteReview = !s.demo && !s.busy && !meeting && text.trim().includes(codeReviewDraft) &&
    audience.some((id) => s.providers.find((p) => p.id === id)?.protocol !== 'cli')
  const previous = new Set(s.historyAudience || [])
  const keyFor = (ids) => JSON.stringify([s.revision, [...new Set(ids)].sort()])
  function omitHistory(ids) {
    if (s.demo || !s.contextLength) return true
    if (historyChoice?.key === keyFor(ids)) return historyChoice.omit
    return ids.some((id) => !previous.has(id)) ? true : undefined
  }
  const historyOption = omitHistory(audience)
  const isolated = historyOption === true
  const audienceLabel = audience.map((id) => '@' + id).join('、')
  const historyHint = s.contextLength && !s.demo && !isolated ? '历史 ' + fmt(s.contextLength) + ' 字符' : '仅本轮'
  const pinnedCount = new Set([...(s.skills || []), ...team.flatMap((id) => s.config[id].skills || [])]).size
  const skillSummary =
    (s.autoSkills ? '自动 ' + autoRoles.length + ' 位' : '自动关闭') +
    (pinnedCount ? ' · 手选 ' + pinnedCount + ' 项' : '')
  const usage = s.usage
  const targets = ['all', 'build', 'review', 'extra', 'final'].filter(
    (k) =>
      k === 'all' || (last?.nodes[k] && !last?.nodes[(last?.brief ? 'critique_' : 'reply_') + k]?.started),
  )
  const submit = async () => {
    const batch = draftFiles.items
    if (disabled || (!value.trim() && !batch.length) || s.write || (!meeting && s.busy)) return
    const line = meeting
      ? '/note @' + target + ' ' + (note.trim() || '请参考补充附件。')
      : messageWithFiles(text, batch)
    if (
      !meeting &&
      (batch.length || references.length) &&
      (line.startsWith('!') || (line.startsWith('/') && !/^\/(?:meeting|swarm|parallel|single)\s/.test(line)))
    ) {
      return files.setError('控制指令不能携带附件或对话引用，请先移除或改为普通任务。')
    }
    if (meeting && !targets.includes(target)) return
    if (await send(line, batch, draftFiles.setError, meeting ? [] : references, historyOption)) {
      draftFiles.clear()
      if (!meeting) setReferences([])
      fill('')
      setShowTerminal(false)
      setMentionOpen(false)
      field.current?.focus()
    }
  }
  const gateStatus = s.gate === 'write' ? '等待终端确认写入' : terminalGate ? '等待终端确认计划' : '等待计划确认'
  const status = s.stopping ? '已请求停止，等待确认' : s.gate ? gateStatus : s.busy ? '执行中' : online ? '终端已连接' : '正在重连'
  const progress = last && Object.values(last.nodes).filter((n) => n.state === 'done').length
  return (
    <div className={'app theme-' + theme + (panel ? ' withPanel' : '') + (s.turns.length ? ' hasTurns' : '')}>
      <div className="scene">
        {theme === 'library' ? <img className="library" src={library} alt="" /> : <Sky />}
        {theme === 'photo' && wall && <img src={wall} alt="" />}
        <div className="shade" style={{ background: 'rgba(7,9,19,' + dim / 100 + ')' }} />
      </div>
      <div className="layout">
        <main {...area}>
          {s.turns.length ? (
            <ChatStream {...{ s, send, copy, disabled, Approval, approvalTurn, openTurn, openHandoff }} />
          ) : (
            <section className="welcome">
              <div className="intro">
                <div className="introTitle">
                  <img src="/ty.svg" alt="ty" />
                  <strong>Team Yield</strong>
                  <button className="introProject" title={s.workspace?.path} onClick={openWorkspace}>
                    <FolderOpen />
                    <span>{s.project}</span>
                    <ChevronRight />
                  </button>
                  {roomButton}
                </div>
                <div className="introModes">{!panel && modePicker}</div>
                <div className="sessionHubs">
                  <button className="skillHub" title="管理全员与角色技能" onClick={() => setModal('skills')}>
                    <BookOpen /> 技能管理 <span>{skillSummary}</span>
                    <ChevronRight />
                  </button>
                  {handoffButton}
                </div>
                <div className="ideas">
                  {examples.map(([Icon, name, prompt]) => (
                    <button
                      key={name}
                      disabled={locked}
                      onClick={() => {
                        if (value.trim()) return toast('草稿已有文字，清空后才能套用示例。')
                        fill(prompt)
                        field.current.focus()
                      }}
                    >
                      <Icon />
                      {name}
                      <ArrowUpRight />
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}
          <div className="dock">
            {s.buildWarning && <div className="linkWarning" role="alert">{s.buildWarning}</div>}
            {connectionIssue && <div className="linkWarning" role="status">
              <span>{connectionIssue}</span>
              <button onClick={retryConnection}>重新连接</button>
            </div>}
            {s.bridge?.error && (
              <div role="alert" className="error">
                {s.bridge.error}
              </div>
            )}
            {s.problem && (
              <div className="error" role="alert">
                {s.problem}
              </div>
            )}
            {!!missing?.length && !connectionIssue && (
              <div className="setupHint" role="status">
                <span>尚未就绪 · {missing.map(id => '@' + id).join('、')}</span>
                <button disabled={locked} onClick={() => setModal('doctor')}>环境诊断</button>
                <button disabled={locked} onClick={() => setModal('services')}>配置 API</button>
                <button disabled={locked} onClick={() => send('/demo on')}>切到离线体验</button>
              </div>
            )}
            {terminalGate && (
              <div className="approval" role="status" data-testid="terminal-gate" id="terminal-gate">
                {s.gate === 'write' ? (
                  <>
                    <b>写入权限待确认</b>
                    <div>网页无法授予写入权限。请在发起本轮的同一终端核对项目目录，确认后输入 <code>/approve-write</code>。</div>
                  </>
                ) : (
                  <>
                    <b>写入任务的计划待确认</b>
                    <div>请在发起本轮的同一终端审核计划。输入 <code>/approve</code> 继续，或在命令后附上修订内容。</div>
                  </>
                )}
                <div>没有可用的原终端？请取消本轮。新终端不能接管这次确认。</div>
              </div>
            )}
            {!s.busy && !s.gate && s.write && (
              <div className="approval" role="status">
                下一轮已请求写入。要从网页发送只读任务，请先在同一终端输入 <code>/write off</code>。
              </div>
            )}
            {mentionOpen && !meeting && !!mentionItems.length && (
              <div className="commands mentions">
                {mentionItems.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      setText('@' + p.id + ' ')
                      setMentionOpen(false)
                      field.current.focus()
                    }}
                  >
                    <Logo id={p.id} />@{p.id} <small>{p.name}</small>
                  </button>
                ))}
              </div>
            )}
            {showTerminal && (
              <div className="commands">
                <button title="关闭命令列表" onClick={() => setShowTerminal(false)}>
                  <X />
                </button>
                {['/meeting ', '/parallel ', '/single ', '/team ', '/agent ', '/skill '].map((k) => (
                  <button
                    key={k}
                    onClick={() => {
                      if (text.trim() && text.trim() !== '/') {
                        if (!['/meeting ', '/parallel ', '/single '].includes(k)) {
                          return toast('草稿已有文字，请先保留草稿再使用设置指令。')
                        }
                        const next = k + (taskShortcut(text)?.prompt ?? text)
                        if (next.length > 32000) return toast('加入指令后超过长度限制，请缩短草稿。')
                        setText(next)
                      } else setText(k)
                      setShowTerminal(false)
                      field.current.focus()
                    }}
                  >
                    {k}
                  </button>
                ))}
              </div>
            )}
            <div className="composerFrame">
              <div className="composer">
                <textarea
                  ref={field}
                  rows={1}
                  value={value}
                  aria-label={meeting ? '会议补充' : '发送给终端'}
                  disabled={busyRequest || sendingFiles || s.write || (!meeting && s.busy)}
                  maxLength={meeting ? 1000 : 32000}
                  placeholder={
                    meeting
                      ? '给会议成员补充信息…'
                      : s.gate
                        ? gateStatus
                        : s.busy
                          ? '终端正在运行…'
                          : s.write
                            ? '请在终端处理本轮写入权限'
                            : '输入消息（Ctrl+Enter 发送，@ag/@claude/@codex/@gemini 点名）…'
                  }
                  onChange={(e) => {
                    fill(e.target.value)
                    if (!meeting) {
                      setShowTerminal(e.target.value === '/')
                      setMentionOpen(/^\s*@[\p{Script=Han}\w-]*$/u.test(e.target.value))
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setShowTerminal(false)
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      submit()
                    }
                  }}
                />
                {!meeting && references.length > 0 && (
                  <section className="draftRefs" aria-label="待发送的对话引用">
                    <div>
                      下次发送时与本轮成员共享 · {references.reduce((n, r) => n + r.text.length, 0)} / 12000 字
                    </div>
                    {references.map((ref) => (
                      <div className="draftRef" key={ref.id}>
                        <details>
                          <summary>
                            <ArrowLeftRight />
                            {ref.label} · {ref.text.length} 字
                          </summary>
                          <pre>{ref.text}</pre>
                        </details>
                        <button
                          disabled={disabled}
                          aria-label={'移除引用 ' + ref.label}
                          onClick={() => setReferences(references.filter((r) => r.id !== ref.id))}
                        >
                          <X />
                        </button>
                      </div>
                    ))}
                  </section>
                )}
                <PendingFiles
                  scope={meeting ? 'note' : 'composer'}
                  draft={draftFiles}
                  disabled={filesLocked}
                  loading={sendingFiles}
                />
                {remoteReview && (
                  <div className="codeReviewNotice" role="note" aria-label="审查代码所需材料">
                    <span>{files.items.length
                      ? 'API 成员只能看你附上的材料和本轮文字，不能浏览本机目录。'
                      : '当前阵容有 API 成员，不能直接看本机项目。请附上要审查的代码或贴出相关片段。'}</span>
                    {!files.items.length && <AttachButton scope="review" draft={files} disabled={filesLocked} />}
                  </div>
                )}
                {!s.busy && isCommand && <small className="commandHint">本机控制指令 · 不提交模型任务</small>}
                {!s.busy && !isCommand && !!(value.trim() || files.items.length || references.length) && (
                  <button className="sendScope" type="button" title="查看本轮接收方和历史范围"
                    disabled={locked} onClick={() => setModal('scope')}>
                    <ShieldCheck/>
                    <span>{s.demo ? '离线演示' : '真实调用'} · {previewLabel} · {preview.calls} 次 · {historyHint} · {audienceLabel}</span>
                    <ChevronRight/>
                  </button>
                )}
                <ComposeTray
                  {...{
                    s: preview,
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
                    files: draftFiles,
                    panel,
                    mentionId,
                    temporaryMode: previewMode !== s.mode,
                  }}
                  toggleCommands={() => {
                    setMentionOpen(false)
                    setShowTerminal(!showTerminal)
                  }}
                  togglePanel={() => setPanel(!panel)}
                  open={setModal}
                  themePick={() => appearance.open()}
                />
              </div>
              <div className="corner">
                {s.codexPreset && !s.busy && !s.write && !isCommand && (
                  <button
                    className="fastCodexMeeting"
                    disabled={disabled}
                    title={
                      (s.demo ? '试运行' : '真实调用') +
                      ' · ' +
                      presetCalls +
                      ' 次调用，含 ' +
                      presetPicks +
                      ' 次技能选择 · ' +
                      s.codexPreset.team.join(' / ')
                    }
                    onClick={startPreset}
                  >
                    <MessagesSquare />
                    一键开会
                    <span className="meetingCalls">{s.demo ? '演示 · ' : ''}{presetCalls} 次</span>
                  </button>
                )}
                <button className="connection" title="复制本机控制台地址" onClick={() => copy(location.origin)}>
                  <em className={online ? '' : 'off'} />
                  {status}
                  <span>{location.host}</span>
                </button>
                <span className="originTag">
                  {isCommand ? '本机指令' : (s.demo ? '离线试运行' : '真实调用') + ' · ' + preview.calls + ' 次成员调用'}
                </span>
              </div>
            </div>
          </div>
        </main>
        {panel && (
          <>
            <div className="cover" onClick={() => setPanel(false)} />
            <aside>
              <div className="row panelTitle">
                <b>控制面板</b>
                <button className="dismiss" title="收起" onClick={() => setPanel(false)}>
                  <X />
                </button>
                <button className="reset" title="新会话" disabled={locked} onClick={() => setModal('new')}>
                  <Plus />
                  新会话
                </button>
              </div>
              <div className="projectInfo">
                <button className="projectSwitch" title={s.workspace?.path} onClick={openWorkspace}>
                  <FolderOpen />
                  <span>{s.project}</span>
                  <ChevronRight />
                </button>
                <div className="push" />
                <button
                  title="导出最近对话"
                  disabled={!last}
                  onClick={() => downloadMarkdown('ty-session', historyText(s))}
                >
                  <Download />
                  导出
                </button>
              </div>
              {modePicker}
              <div className="opLaunchers">
                <button onClick={() => setModal('tasks')}><ClipboardList/>任务中心</button>
                <button onClick={() => setModal('limits')}><Gauge/>运行限制</button>
                <button disabled={locked} onClick={() => setModal('services')}><KeyRound/>模型与 API 账号</button>
                <button onClick={() => setModal('changes')}><FileDiff/>项目改动</button>
                <button disabled={locked || !s.workspace} onClick={() => setModal('teams')}><ClipboardList/>工作流与团队</button>
                <button disabled={locked || !s.workspace} onClick={() => setModal('memory')}><ClipboardList/>项目记忆</button>
              </div>
              {roomButton}
              {handoffButton}
              <div className="panelShortcuts">
                <button
                  title="快捷命令列表"
                  disabled={locked}
                  onClick={() => {
                    setShowTerminal(true)
                    setPanel(false)
                  }}
                >
                  <Terminal />
                  指令
                </button>
                <button title="选择技能" onClick={() => setModal('skills')}>
                  <BookOpen />
                  技能管理
                </button>
                <AttachButton scope="panel" disabled={locked} draft={files} onAdded={() => setPanel(false)} />
              </div>
              <section className="roster">
                <div className="row">
                  <h2>
                    <UsersRound />
                    协作成员
                  </h2>
                  <small>{team.length} 位</small>
                </div>
                {team.map((id) => (
                  <button
                    className="member"
                    key={id}
                    disabled={locked}
                    onClick={() => setModal('role:' + id)}
                  >
                    <Portrait n={s.config[id]} role={id} />
                    <div>
                      <b>
                        {roleName(s.mode, id).split(' · ')[0]}
                        {(s.autoSkills || pinnedCount > 0) && (
                          <small className="tyMemberSkill">
                            {s.skills?.length || s.config[id].skills?.length
                              ? '手选'
                              : autoRoles.includes(id)
                                ? '自动'
                                : '关闭'}
                          </small>
                        )}
                      </b>
                      <span>
                        <Logo id={s.config[id].provider} size={14} />
                        {s.config[id].provider}
                        {s.config[id].model ? ' · ' + s.config[id].model : ''}
                      </span>
                    </div>
                    <ChevronRight />
                  </button>
                ))}
              </section>
              <section>
                <h2>
                  <SlidersHorizontal />
                  运行设置
                </h2>
                <Toggle
                  title="离线试运行"
                  on={s.demo}
                  disabled={locked}
                  onClick={() => send('/demo ' + (s.demo ? 'off' : 'on'))}
                />
                {s.mode === 'meeting' && (
                  <Toggle
                    title="轻量会议"
                    on={s.brief}
                    disabled={locked}
                    onClick={() => send('/brief ' + (s.brief ? 'off' : 'on'))}
                  />
                )}
                {['meeting', 'swarm'].includes(s.mode) && (
                  <Toggle
                    title={s.mode === 'meeting' ? '确认议程' : '确认计划'}
                    on={s.review}
                    disabled={locked}
                    onClick={() => send('/plan ' + (s.review ? 'off' : 'on'))}
                  />
                )}
                {s.mode !== 'single' && (
                  <Toggle
                    title="邀请探索者"
                    on={s.extra}
                    disabled={locked}
                    onClick={() => send('/extra ' + (s.extra ? 'off' : 'on'))}
                  />
                )}
                {s.busy && last && (
                  <div className="progress">
                    {status} · {progress} / {Object.keys(last.nodes).length}
                    <progress max={Object.keys(last.nodes).length} value={progress} />
                  </div>
                )}
              </section>
              <section className="meter">
                <div className="row">
                  <h2>
                    <Gauge />
                    会话用量
                  </h2>
                  <small>{s.turnCount} 轮</small>
                </div>
                <div className="stats">
                  <div>
                    <small>已上报 Token 小计</small>
                    <b>{fmt(usage.total)}</b>
                  </div>
                  <div>
                    <small>输出速度</small>
                    <b>
                      {rate(usage.rate)} <small>tok/s</small>
                    </b>
                  </div>
                </div>
                {usage.calls > 0 && (
                  <div className="row">
                    <span>总量上报（不代表账单）</span>
                    <b>{fmt(usage.reported)} / {fmt(usage.calls)} 项</b>
                  </div>
                )}
                <div className="row">
                  <span>输入 / 输出</span>
                  <b>
                    {fmt(usage.input)} / {fmt(usage.output)}
                  </b>
                </div>
                <div className="row">
                  <span>缓存读取</span>
                  <b>{fmt(usage.cached)}</b>
                </div>
                <div className="row">
                  <span>推理 Token</span>
                  <b>{fmt(usage.reasoning)}</b>
                </div>
                <UsageGroups groups={s.usageGroups} truncated={s.usageGroupsTruncated} />
                <div className="row">
                  <span>上下文</span>
                  <b>{fmt(s.contextLength)} / 15,000 字符</b>
                </div>
                <progress max="15000" value={s.contextLength} />
                <button title="仅缩短模型输入，不删除历史对话和交接记录"
                  disabled={locked || s.contextLength <= 4000} onClick={() => send('/compact')}>
                  保留最近 4,000 字符
                </button>
              </section>
            </aside>
          </>
        )}
      </div>
      {['tasks','limits','changes','doctor'].includes(modal) && (
        <Operations s={s} initial={modal} close={close} request={controlAction} disabled={disabled}
          jump={(id) => {
            close()
            setPanel(false)
            requestAnimationFrame(() => document.getElementById('turn-' + id)?.scrollIntoView({ block: 'start' }))
          }}
          reedit={(t) => {
            if (text || files.items.length || references.length) {
              close()
              return toast('请先保留或清空当前草稿，再重编历史任务。')
            }
            setText(t.prompt)
            close()
            setPanel(false)
            toast('已带入任务文字。请重新核对成员、历史范围、附件和引用，不会自动重发。')
          }} />
      )}
      {modal === 'services' && <ServiceSettings s={s} close={close} request={controlAction} />}
      {modal === 'memory' && s.workspace && <ProjectMemory key={s.workspace.id} s={s} close={close} request={controlAction} disabled={locked} />}
      {modal === 'teams' && s.workspace && (
        <Modal title="工作流与团队" close={close}>
          <MainWorkflowTeams key={s.workspace.id} s={s} request={controlAction} close={close} disabled={locked} />
        </Modal>
      )}
      {modal === 'scope' && (
        <Modal title="本轮发送范围" close={close}>
          <div className="opAudience">
            <p>{previewLabel} · {preview.calls} 次成员调用 · {s.demo ? '离线演示，不会发送' : '只读任务'}</p>
            {once?.command === '/swarm' && !direct &&
              <p>/swarm 是会议旧别名。如需蜂群协作，请切换到「蜂群协作」或先输入 /mode swarm，再发送不带前缀的任务。</p>}
            {previewMode !== s.mode &&
              <p>本轮临时切换模式，不影响默认分工。如需编辑成员职责，请在控制面板切换到对应模式。</p>}
            {recipients.map(({role,id}) => <div key={role} className="row"><b>{roleName(preview.mode,role)}</b><span>@{id}</span></div>)}
            <p>{files.items.length} 份附件 · {references.length} 份对话引用。作答成员会收到本轮资料，后续阶段可看到上游回答。技能正文仅交给对应成员。</p>
            {!s.demo && !!s.contextLength && <>
              <Toggle title={'附带历史 · ' + fmt(s.contextLength) + ' 字符'} on={!isolated}
                onClick={() => setHistoryChoice({ key: keyFor(audience), omit: !isolated })}/>
              <p>只有本段历史每轮都参与的账号才默认继续共享。选「仅本轮」并成功后，后续从该轮接着聊，旧记录仍可查看。你主动附加的文件和引用仍会发送。</p>
            </>}
            {recipients.every(({id}) => s.providers.find((p) => p.id === id)?.protocol !== 'cli') &&
              <p>API 成员不能直接查看本机项目，审查代码前请附上相关文件。</p>}
            <button className="main" onClick={close}>返回草稿</button>
          </div>
        </Modal>
      )}
      {modal === 'handoff' && (
        <HandoffDialog
          s={s}
          initialTrace={initialTrace}
          close={() => {
            setInitialTrace(null)
            close()
          }}
          request={bridgeAction}
          onImport={addReference}
          toast={toast}
        />
      )}
      {modal === 'workspace' && s.workspace && (
        <WorkspacePicker workspace={s.workspace} close={close} onAction={workspaceAction} />
      )}
      {modal === 'codex' && (
        <CodexRoom
          {...{ s, close, onAccount, onMeet, files, sendingFiles }}
          initialTopic={text}
          references={references}
          onStarted={() => {
            files.clear()
            setReferences([])
            setText('')
            setPanel(false)
          }}
        />
      )}
      {appearance.editor && <AppearanceSettings s={s} Modal={Modal} Portrait={Portrait} />}
      {modal === 'new' && (
        <Modal title="开始新会话？" close={close}>
          <p>
            终端和网页会一起清空当前上下文、对话与统计。{files.items.length > 0 && '未发送的附件也会移除。'}
            如需保留，可先导出对话。
          </p>
          <button
            className="main"
            onClick={async () => {
              if (await send('/new')) {
                files.clear()
                setReferences([])
                close()
              }
            }}
          >
            确认新建
          </button>
        </Modal>
      )}
      {modal === 'skills' && (
        <SkillManager
          {...{ s: preview, close, disabled }}
          onAuto={(role, on) =>
            send('/auto-skills ' + (role === 'all' ? '' : role + ' ') + (on ? 'on' : 'off'))
          }
          onSkills={(role, names) => send('/set-skills ' + role + '=' + (names.join(',') || 'clear'))}
        />
      )}
      {modal?.startsWith('role:') && <MemberEditor role={modal.slice(5)} s={s} request={controlAction} disabled={locked} close={close} />}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </div>
  )
}
function App() {
  const linkClient = useRef(null)
  const [post] = useState(submissions)
  const [connectionIssue, setConnectionIssue] = useState('')
  const [retry, setRetry] = useState(0)
  const retryConnection = () => setRetry(n => n + 1)
  const drafts = useRef(new Map())
  const [s, set] = useState(null),
    [online, connected] = useState(false),
    [sendingFiles, setSendingFiles] = useState(false),
    [pending, block] = useState(false),
    [notice, message] = useState('')
  const token = useRef(''),
    lock = useRef(false),
    timer = useRef(),
    current = useRef(null)
  const toast = (text) => {
    message(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => message(''), 4000)
  }
  const refresh = async () => {
    const result = await fetch('/api/gui', { signal: AbortSignal.timeout(12000) }).then((r) => r.json())
    if (!result?.state || !result.token) throw Error('没有收到会话')
    if (token.current && token.current !== result.token)
      throw Object.assign(Error('本机服务已更换，请复制草稿后刷新页面。'), { replaced: true })
    token.current = result.token
    if (!current.current || current.current.revision <= result.state.revision) {
      current.current = result.state
      set(result.state)
    }
  }
  useEffect(() => {
    let events, timerId, cancelled = false, failures = 0
    function disconnected(error) {
      if (cancelled) return
      events?.close()
      clearTimeout(timerId)
      connected(false)
      if (error?.replaced) return setConnectionIssue(error.message)
      failures++
      if (failures > 5) {
        setConnectionIssue('无法接回原服务。请先保留草稿，再在原项目运行 ty 或 ty tasks 核对，勿重复发送。')
        return
      }
      setConnectionIssue('本机连接中断，正在重连。任务可能仍在运行，不会自动重发。')
      timerId = setTimeout(connect, Math.min(8000, 500 * 2 ** failures))
    }
    async function connect() {
      try {
        // Verify the original session before accepting events from a reused port.
        await refresh()
        if (cancelled) return
        events = new EventSource('/api/events')
        events.onmessage = (e) => {
          if (cancelled) return
          let state
          try { state = JSON.parse(e.data) } catch { return disconnected() }
          if (state.revision >= (current.current?.revision || 0)) {
            current.current = state
            set(state)
          }
          failures = 0
          setConnectionIssue('')
          connected(true)
        }
        events.onerror = disconnected
      } catch (e) { disconnected(e) }
    }
    connect()
    return () => {
      cancelled = true
      events?.close()
      clearTimeout(timerId)
      clearTimeout(timer.current)
    }
  }, [retry])
  async function request(endpoint, payload, files = []) {
    if (lock.current || !online) throw Error('请等待终端连接或上一次操作完成')
    lock.current = true
    block(true)
    setSendingFiles(!!files.length)
    try {
      if (files.length) {
        const attachments = await encodeFiles(files)
        if (current.current?.workspace?.id !== s.workspace?.id || current.current?.revision !== s.revision)
          throw Error('工作区或终端状态已变化，请核对附件后重新发送。')
        payload = { ...payload, attachments }
      }
      const result = await post({
        endpoint, payload, revision: s.revision, project: s.workspace.id, token: token.current,
      })
      await refresh().catch(() => toast('操作已受理，页面同步暂时失败。请勿重复发送。'))
      return result
    } finally {
      block(false)
      setSendingFiles(false)
      lock.current = false
    }
  }
  async function send(line, files = [], onFileError, references = [], isolated) {
    try {
      await request('command', { line, isolated, ...(references.length && { reference: references }) }, files)
      return true
    } catch (e) {
      if (files.length) onFileError?.(e.message)
      toast(e.message)
      return false
    }
  }
  const workspaceAction = (action, payload = {}) =>
    request('workspace', { workspace: { action, payload, source: s.workspace.id } })
  const bridgeAction = (action, params = {}) =>
    request('bridge', { bridge: { ...params, action, project: s.workspace.id } })
  const controlAction = async (action, params = {}) => {
    const project = s.workspace.id
    if (action !== 'tasks') return request('control', { control: { ...params, action, project } })
    if (!online) throw Error('本机终端未连接')
    const response = await fetch('/api/tasks', {
      headers: { 'x-ty-gui': token.current, 'x-ty-project': project },
      signal: AbortSignal.timeout(8000),
    })
    const data = await response.json()
    if (!response.ok || current.current?.workspace?.id !== project)
      throw Error(data.error || '无法核对当前项目')
    return data
  }
  const codexAction = (action, payload, files) => {
    if (action === 'link' || action === 'copy') {
      linkClient.current ??= Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('')
      payload = { ...payload, client: linkClient.current }
    }
    return request('codex', { ...payload, action, source: s.workspace.id }, files)
  }
  if (!s) return <div className="loading">{connectionIssue || notice || '正在连接 ty CLI…'}
    {connectionIssue && <button onClick={retryConnection}>重新连接</button>}
  </div>
  return (
    <AppearanceProvider token={token.current} toast={toast}>
      <Console
        key={s.workspace?.id}
        {...{
          s,
          online,
          send,
          busyRequest: pending,
          sendingFiles,
          notice,
          toast,
          workspaceAction,
          bridgeAction,
          controlAction,
          connectionIssue,
          retryConnection,
          codexAction,
          drafts: drafts.current,
        }}
      />
    </AppearanceProvider>
  )
}
createRoot(document.getElementById('root')).render(<App />)
