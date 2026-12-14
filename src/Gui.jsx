// @failureMode fail-closed
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react'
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
import { Layers, Image, Link2 } from 'lucide-react'
import { AdvancedPanel, previewAdvanced } from './Advanced'
import { advancedNames, advancedLine, advancedCommand, parseAdvanced, isTaskLine } from '../server/advanced-plan.mjs'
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
import { callPlan, downloadMarkdown, imeKey, submitKey, transcriptAnswer } from './client'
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
const mentionPrefix = /^\s*@([\p{Script=Han}\w-]*)$/u
const fmt = (n) => (Number.isFinite(n) ? n.toLocaleString('zh-CN') : '—')
const rate = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—')
const label = (mode, id) =>
  id.startsWith('pick_') ? roleName(mode, id.slice(5)).split(' · ')[0] + ' · 选择技能' : roleName(mode, id)
const codeReviewDraft = '审查代码。能读取本机项目的成员请查看相关模块；不能读取的成员只根据我提供的材料评审，缺少证据时请指出。按严重程度列出问题、位置和修改建议。'
const modeHints = {
  single: '直接与一位成员对话',
  swarm: '拆分任务，协作后汇总',
  meeting: '多方讨论，形成结论',
  parallel: '分别作答，对照不同方案',
}
const examples = [
  [CodeXml, '审查代码', codeReviewDraft, '按严重程度梳理问题和建议'],
  [Bug, '排查错误', '帮我分析以下报错的根因，并给出最小修复和验证步骤。\n\n错误信息：', '定位根因，给出修复和验证步骤'],
  [ListChecks, '规划任务', '将以下任务拆成可独立执行的步骤，列出依赖和验收条件。\n\n目标：', '拆解步骤、依赖与验收条件'],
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
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} aria-label={title} onCancel={close} onClick={(e) => e.target === ref.current && close()}>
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
function historyScope(s) {
  const loaded = s.turns.length
  const total = Math.max(loaded, Number.isSafeInteger(s.turnCount) ? s.turnCount : loaded)
  const omitted = total - loaded
  const clipped = s.turns.some(t => Object.values(t.nodes).some(n => n.outputClipped === true))
  return { loaded, total, omitted, clipped }
}
function historyText(s) {
  const { loaded, total, omitted, clipped } = historyScope(s)
  return [
    '# ty 最近对话',
    '导出范围：已载入 ' + loaded + ' / ' + total + ' 轮。',
    ...(omitted ? ['较早的 ' + omitted + ' 轮未包含在此文件中。'] : []),
    ...(clipped ? ['以下有输出仅包含控制台截取的片段，不是完整原文。'] : []),
    ...s.turns.flatMap((t) => [
      '## ' + (t.demo ? '[演示] ' : '') + t.prompt,
      ...(t.error ? ['本轮未完成 · ' + t.error] : []),
      ...Object.entries(t.nodes)
        .filter(([, n]) => n.text || n.error || n.skillChoice)
        .map(
          ([id, n]) =>
            '### ' +
            (n.label || label(t.mode, id)) +
            ' · ' +
            n.provider +
            '\n\n' +
            (n.autoSkill ? '自动加载 · ' + n.autoSkill + '\n\n' : '') +
            [n.skillChoice || transcriptAnswer(n), n.error && '错误：' + n.error].filter(Boolean).join('\n\n'),
        ),
      ...t.notes.map((n) => '@' + n.target + ' ' + n.text),
    ]),
  ].join('\n\n')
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
  skillRequest,
  connectionIssue,
  retryConnection,
}) {
  const [panel, setPanel] = useState(false)
  const dismissPanel = useRef(null)
  const panelOrigin = useRef(null)
  const openPanel = () => {
    panelOrigin.current = document.activeElement
    setPanel(true)
  }
  useLayoutEffect(() => {
    if (panel) {
      dismissPanel.current?.focus({ preventScroll: true })
    } else if (panelOrigin.current) {
      // Don't override a deliberate focus transfer to a draft or another dialog.
      if (document.activeElement === document.body) panelOrigin.current.focus({ preventScroll: true })
      panelOrigin.current = null
    }
  }, [panel])
  const [modal, setModal] = useState(null)
  const draftKey = s.workspace?.id
  const [advanced,selectAdvanced]=useState(()=>drafts.get(draftKey)?.advanced || null)
  const [resumeWanted,wantResume]=useState(null)
  const chooseAdvanced=plan=>{
    drafts.set(draftKey,{...drafts.get(draftKey),advanced:plan})
    selectAdvanced(plan)
  }
  const openAdvanced=turn=>{
    let typedResume
    if(!turn?.flow && advancedCommand(text)){
      try { typedResume = parseAdvanced(text).options.resume } catch {}
    }
    wantResume(turn?.flow?.teamId || typedResume || null)
    setModal('advanced')
  }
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
  const [mentionChoice, setMentionChoice] = useState(null)
  const selectedMention = useRef(null)
  const mention = text.match(mentionPrefix)?.[1]?.toLowerCase()
  const matchId = mention === 'ag' ? 'agy' : mention
  const mentionItems = s.providers.filter(
    (p) => (p.ready || p.auth === 'unknown') && (!mention || p.id.startsWith(matchId)),
  )
  const showMentions = mentionOpen && mention !== undefined && !!mentionItems.length &&
    !advanced && !s.busy && !s.write && !busyRequest && !modal && !appearance.editor
  // Store the ID, never a row number: live provider snapshots may reorder this list.
  const mentionIndex = showMentions ? mentionItems.findIndex((p) => p.id === mentionChoice) : -1
  useEffect(() => {
    selectedMention.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [mentionChoice, mentionIndex])
  const pickMention = (provider) => {
    const next = text.slice(0, text.indexOf('@')) + '@' + provider.id + ' '
    if (next.length > 32000) return toast('加入点名后超过长度限制，请缩短草稿。')
    setText(next)
    setMentionOpen(false)
    field.current?.focus()
  }
  useEffect(() => {
    const esc = (e) => {
      if (e.key === 'Escape' && !imeKey(e) && !modal && !appearance.editor) {
        setPanel(false)
        setMentionOpen(false)
        setShowTerminal(false)
      }
    }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [modal, appearance.editor])
  const modePicker = (
    <div className="modeRow" role="group" aria-label="协作模式">
      {choices.map((k) => {
        const Icon = modeIcons[k]
        return (
          <button
            key={k}
            aria-pressed={!advanced && !s.advancedDefault && s.mode === k}
            disabled={s.busy || busyRequest || !online || s.write}
            onClick={async () => {
              if (await send('/mode ' + k)) chooseAdvanced(null)
            }}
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
  const resumeId=advanced?.options.resume
  const value = meeting ? note : resumeId ? '/teamwork --resume '+resumeId : text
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
    if (area && !CSS.supports('field-sizing', 'content')) {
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
  const special=!s.busy && previewAdvanced(text,advanced,s)
  const once = !special && taskShortcut(text)
  const direct = !s.busy && !special && route(once ? once.prompt : text, s.providers)
  // Directing a task to the already configured account keeps its selected
  // model. Changing account drops that model, just as terminal.run does.
  const mentionId = direct && direct.id !== s.config.single.provider ? direct.id : undefined
  const running = s.busy && ['running', 'waiting'].includes(last?.state) ? last : null
  const previewMode = direct ? 'single' : once?.mode || s.mode
  const preview = running && !running.flow
    ? { ...s, mode: running.mode, brief: !!running.brief, extra: !!running.nodes.extra,
        calls: Object.keys(running.nodes).length, config: { ...s.config, ...running.nodes } }
    : s.busy || previewMode === s.mode
      ? s
      : { ...s, mode: previewMode, brief: previewMode === 'meeting' && s.meetingBrief }
  if (!s.busy && preview !== s) preview.calls = callPlan(preview).calls
  const previewLabel = preview.mode === 'meeting' ? (preview.brief ? '轻量会议' : '完整会议') : modes[preview.mode]
  const recipients = special?.participants || graph(preview.mode, preview.extra, preview.brief).flat()
    .map((role) => ({ role, id: direct?.id || s.config[role].provider }))
  const audience = [...new Set(recipients.map((r) => r.id))]
  const isCommand = text.trimStart().startsWith('/') && !once && !special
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
  const historyOption = special ? true : omitHistory(audience)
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
    if(special?.error) return toast(special.error)
    if(special?.mode==='teamwork' && (batch.length || references.length))return toast('长期协作不接受附件或引用，请先移除。')
    if(advanced && !meeting && text.trimStart().startsWith('/'))return toast('已选择高级模式。请直接输入目标，或先退出本次选择。')
    const line = meeting
      ? '/note @' + target + ' ' + (note.trim() || '请参考补充附件。')
      : advanced ? advancedLine(advanced.mode,advanced.options,resumeId?'':messageWithFiles(text,batch))
        : messageWithFiles(text, batch)
    if (
      !meeting &&
      (batch.length || references.length) &&
      (line.startsWith('!') || !isTaskLine(line))
    ) {
      return files.setError('控制指令不能携带附件或对话引用，请先移除或改为普通任务。')
    }
    if (meeting && !targets.includes(target)) return
    if (await send(line, batch, draftFiles.setError, meeting ? [] : references, historyOption)) {
      draftFiles.clear()
      if(!meeting) chooseAdvanced(null)
      if (!meeting) setReferences([])
      fill('')
      setShowTerminal(false)
      setMentionOpen(false)
      field.current?.focus()
    }
  }
  const composerKey = (e) => {
    if (imeKey(e.nativeEvent)) return
    if (showMentions && !e.altKey && !e.shiftKey && e.currentTarget.selectionStart === text.length) {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
      if (step && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        const count = mentionItems.length
        const start = mentionIndex < 0 && step < 0 ? 0 : mentionIndex
        setMentionChoice(mentionItems[(start + step + count) % count].id)
        return
      }
      // Only an explicit keyboard selection consumes Enter; otherwise it still adds a line.
      if (e.key === 'Enter' && mentionIndex >= 0) {
        e.preventDefault()
        if (!e.repeat) pickMention(mentionItems[mentionIndex])
        return
      }
    }
    submitKey(e, submit)
  }
  const gateStatus = s.gate === 'write' ? '等待终端确认写入' : terminalGate ? '等待终端确认计划' : '等待计划确认'
  const exportScope = historyScope(s)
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
        <main {...area} inert={panel}>
          {s.turns.length ? (
            <ChatStream {...{ s, send, copy, disabled, Approval, approvalTurn, openTurn, openHandoff,openAdvanced }} />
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
                  <button className="introSettings" title="会话设置" aria-label="会话设置" onClick={openPanel}>
                    <SlidersHorizontal /><span>会话设置</span>
                  </button>
                </div>
                <div className="launchGrid">
                  <div className="launchModes">
                    <div className="launchHeading">
                      <b>协作模式</b>
                      <span>{advanced || s.advancedDefault ? '已选择高级执行' : modeHints[s.mode]}</span>
                    </div>
                    <div className="introModes">{modePicker}</div>
                    <button className="avEntry" onClick={() => openAdvanced()} disabled={locked}>
                      <Layers />高级执行<small>蜂群 2.0 · 深度复核 · 编排 · 长期协作</small><ChevronRight />
                    </button>
                    <div className="sessionHubs">
                      <button className="skillHub" title="管理全员与角色技能" onClick={() => setModal('skills')}>
                        <BookOpen /> 技能管理 <span>{skillSummary}</span>
                        <ChevronRight />
                      </button>
                      {handoffButton}
                    </div>
                  </div>
                  <div className="launchDrafts">
                    <div className="launchHeading">
                      <b>示例草稿</b>
                      <span>只填入，不自动发送</span>
                    </div>
                    <div className="ideas">
                      {examples.map(([Icon, name, prompt, hint]) => (
                        <button
                          key={name}
                          aria-label={name}
                          title={hint}
                          disabled={locked}
                          onClick={() => {
                            if (value.trim()) return toast('草稿已有文字，清空后才能套用示例。')
                            fill(prompt)
                            field.current.focus()
                          }}
                        >
                          <Icon />
                          {name}
                          <small>{hint}</small>
                          <ArrowUpRight />
                        </button>
                      ))}
                    </div>
                  </div>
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
            {!s.busy && special && <div className="avPicked">
              <button disabled={locked} onClick={()=>openAdvanced()}><Layers/>{advancedNames[special.mode] || '高级执行'}</button>
              <small>{special.error || (special.resuming?'按原团队接续，已完成步骤不重发':
                '最多 '+special.calls+' 次 · 仅本轮 · '+audienceLabel)}
                {special.mode==='teamwork' && ' · 目标与产出明文保存'}</small>
              <button disabled={locked} aria-label="退出高级执行" onClick={()=>{
                if(advanced) chooseAdvanced(null)
                else if(special.typed) setText(parseAdvanced(text).prompt)
                else if(special.error) setText(text.replace(/^\s*\S+\s*/,''))
                else send('/mode '+s.mode)
              }}><X/></button>
            </div>}
            <div className="composerFrame">
              {/* Anchor choices to the editor, not to variable-height setup warnings above it. */}
              {showMentions && (
                <div className="commands mentions">
                  <span id="mention-help">↑↓ 选择 · Enter 填入 · Esc 收起</span>
                  <div id="mention-list" role="listbox" aria-label="点名成员">
                    {mentionItems.map((p) => (
                      <button
                        key={p.id}
                        id={'mention-option-' + p.id}
                        ref={p.id === mentionChoice ? selectedMention : null}
                        role="option"
                        aria-selected={p.id === mentionChoice}
                        tabIndex={-1}
                        onClick={() => pickMention(p)}
                      >
                        <Logo id={p.id} /><span>@{p.id}</span><small>{p.name}</small>
                      </button>
                    ))}
                  </div>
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
              <div className="composer">
                <div className="composeEditor">
                  <textarea
                    ref={field}
                    rows={1}
                    aria-keyshortcuts="Control+Enter Meta+Enter"
                    value={value}
                    readOnly={!!resumeId && !meeting}
                    aria-label={meeting ? '会议补充' : '发送给终端'}
                    aria-autocomplete={showMentions ? 'list' : undefined}
                    aria-controls={showMentions ? 'mention-list' : undefined}
                    aria-describedby={showMentions ? 'mention-help' : undefined}
                    aria-activedescendant={mentionIndex >= 0 ? 'mention-option-' + mentionChoice : undefined}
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
                              : advanced ? '输入任务目标…' : '输入任务，@点名 /命令'
                    }
                    onChange={(e) => {
                      fill(e.target.value)
                      if (!meeting) {
                        setShowTerminal(e.target.value === '/')
                        setMentionChoice(null)
                        setMentionOpen(mentionPrefix.test(e.target.value))
                      }
                    }}
                    onKeyDown={composerKey}
                  />
                  <div className="corner">
                    {s.codexPreset && !s.busy && !s.write && !isCommand && !special && (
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
                    <button className="connection" title="复制本机控制台地址"
                      aria-label={status + ' · 复制本机控制台地址'} onClick={() => copy(location.origin)}>
                      <Link2 aria-hidden="true" />
                      <em className={online ? '' : 'off'} />
                      {status}
                    </button>
                    <span className="originTag">
                      {isCommand ? '本机指令' : (s.demo ? '离线试运行' : '真实调用') + ' · ' +
                        (running?.flow ? '最多 '+(running.flow.remainingCalls ?? running.flow.max)+' 次' :
                          special ? special.calls != null?'最多 '+special.calls+' 次':'高级执行' : preview.calls + ' 次成员调用')}
                    </span>
                    <button className="imageButton" title="外观与背景" onClick={() => appearance.open()}>
                      <Image />
                    </button>
                  </div>
                </div>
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
                {!s.busy && !special && !isCommand && !!(value.trim() || files.items.length || references.length) && (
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
                    advancedMode: special?.mode || running?.flow && running.mode,
                    openAdvanced,
                  }}
                  toggleCommands={() => {
                    setMentionOpen(false)
                    setShowTerminal(!showTerminal)
                  }}
                  togglePanel={openPanel}
                  open={setModal}
                />
              </div>
            </div>
          </div>
        </main>
        {panel && (
          <>
            <div className="cover" onClick={() => setPanel(false)} />
            <aside role="dialog" aria-modal="true" aria-label="控制面板">
              <div className="row panelTitle">
                <b>控制面板</b>
                <button ref={dismissPanel} className="dismiss" title="收起" onClick={() => setPanel(false)}>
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
                  aria-describedby={exportScope.omitted || exportScope.clipped ? 'ty-export-scope' : undefined}
                  disabled={!last}
                  onClick={() => downloadMarkdown('ty-session', historyText(s))}
                >
                  <Download />
                  导出
                </button>
              </div>
              {(exportScope.omitted > 0 || exportScope.clipped) && (
                <p id="ty-export-scope" role="note">
                  导出仅含已载入 {exportScope.loaded} / {exportScope.total} 轮{exportScope.clipped ? '，部分输出已截取' : ''}。
                </p>
              )}
              {modePicker}
              <button className="avEntry" disabled={locked} onClick={()=>openAdvanced()}><Layers/>高级执行<small>四种模式</small><ChevronRight/></button>
              <div className="opLaunchers" role="group" aria-label="项目与运行管理">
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
      {modal==='advanced' && <AdvancedPanel s={s}
        selected={advanced || (special?.typed ? special.def : null)}
        draftIssue={special?.error || (text.trimStart().startsWith('/') && !special?.typed ? '请先保留或清空已有指令。' : null)}
        close={close} request={controlAction}
        disabled={locked} hasDraft={!!((special?.resuming ? special.def.prompt : text.trim()) || files.items.length || references.length)} resumeWanted={resumeWanted}
        apply={plan=>{
          if(advancedCommand(text)) {
            try { setText(parseAdvanced(text).prompt) } catch {return toast('请先检查已有指令格式。')}
          } else if(text.trim().startsWith('/')) return toast('请先保留或清空已有指令。')
          chooseAdvanced(plan)
          setPanel(false)
          close()
          requestAnimationFrame(()=>field.current?.focus())
        }}/>}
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
                chooseAdvanced(null)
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
          request={skillRequest}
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
  const serviceChanged = () => Object.assign(Error('本机服务已更换，请复制草稿后刷新页面。'), { replaced: true })
  const refresh = async (cancelled = () => false) => {
    const result = await fetch('/api/gui', { signal: AbortSignal.timeout(12000) }).then((r) => r.json())
    if (cancelled()) return
    if (!result?.state || !result.token || !result.streamId) throw Error('没有收到会话')
    if (token.current && token.current !== result.token) throw serviceChanged()
    token.current = result.token
    if (!current.current || current.current.revision <= result.state.revision) {
      current.current = result.state
      set(result.state)
    }
    return result.streamId
  }
  useEffect(() => {
    let events, timerId, cancelled = false, failures = 0
    function disconnected(error) {
      if (cancelled) return
      events?.close()
      events = null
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
        const streamId = await refresh(() => cancelled)
        if (cancelled) return
        const source = new EventSource('/api/events')
        events = source
        source.onmessage = (e) => {
          if (cancelled || events !== source) return
          if (e.lastEventId !== streamId) return disconnected(serviceChanged())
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
        source.onerror = () => { if (events === source) disconnected() }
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
        onRecovered: () => toast('原任务已受理，未重复发送。'),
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
  const skillRequest = async (data) => {
    if (!online) throw Error('本机终端未连接')
    const project=s.workspace.id
    const res=await fetch('/api/skills',{
      method:'POST',
      headers:{'x-ty-gui':token.current,'x-ty-project':project,'content-type':'application/json'},
      body:JSON.stringify(data),
      signal:AbortSignal.timeout(15000),
    })
    const result=await res.json()
    if (!res.ok || current.current?.workspace?.id!==project) throw Error(result.error||'请重新打开技能管理')
    return result
  }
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
          skillRequest,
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
