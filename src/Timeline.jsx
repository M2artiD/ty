import React, { useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import {
  BookOpen,
  Copy,
  Terminal,
  Check,
  Clock3,
  TriangleAlert,
  RotateCcw,
  ChevronDown,
  FlaskConical,
} from 'lucide-react'
import { roles, roleName, roleId } from '../workflow.mjs'
import { MeetingHeader, MeetingNotes } from './Meeting'
import { MemberUsage, TurnUsage } from './Usage'
import { Bot, Logo } from './Visuals'
import { post, live, transcriptAnswer, answerCopyLabel } from './client'

const states = {
  running: '运行中',
  done: '已完成',
  failed: '失败',
  queued: '等待中',
  stopped: '已中断',
  skipped: '已跳过',
}
const seconds = (a, b) => (Math.max(0, (b || Date.now()) - a) / 1000).toFixed(1) + 's'
function Gate({ turn, toast }) {
  const [plan, setPlan] = useState(turn.gate)
  const [pending, setPending] = useState(false)
  return (
    <div className="gate">
      <strong>{turn.mode === 'meeting' ? '确认议程后开始讨论' : '确认规划后继续'}</strong>
      <textarea rows={5} maxLength={64000} value={plan} onChange={(e) => setPlan(e.target.value)} />
      <button
        className="primary"
        disabled={!plan.trim() || pending || turn.reconnecting}
        onClick={() => {
          setPending(true)
          post('approve', { id: turn.id, plan }).catch((e) => {
            setPending(false)
            toast(e.message)
          })
        }}
      >
        <Check />
        确认并继续
      </button>
    </div>
  )
}
const safeComponents = {
  img: ({ alt }) => <span>{alt}</span>,
  a: ({ href, children }) =>
    /^https?:\/\//.test(href) ? (
      <a target="_blank" rel="noopener noreferrer" href={href}>
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
}
function Reply({ id, node: n, providers, mode, toast, demo }) {
  const [fold, setFold] = useState(false)
  const copy = () =>
    navigator.clipboard
      .writeText(transcriptAnswer(n))
      .then(() => toast('已' + answerCopyLabel(n)))
      .catch(() => toast('未能访问剪贴板'))
  if (n.selector) {
    return (
      <div className="skillDecision" data-picker={id}>
        <BookOpen />
        <b>{roleName(mode, id)}</b>
        <span className={'state ' + n.state}>{states[n.state]}</span>
        {n.skillChoice && <strong>{demo ? '离线预览 · 未选技能' : n.skillChoice}</strong>}
        <span>@{n.provider}</span>
        {!demo && <MemberUsage node={n} />}
        {n.error && <span className="warning">{n.error}</span>}
      </div>
    )
  }
  return (
    <article className={'reply ' + roles[roleId(id)].color}>
      <Bot color={roles[roleId(id)].color} compact />
      <div className="answer">
        <div className="who">
          <b>{roleName(mode, id)}</b>
          {n.autoSkill && <span className="loadedSkill">自动加载 · {n.autoSkill}</span>}
          <Logo id={n.provider} size={16} />
          {providers.find((p) => p.id === n.provider)?.name || n.provider}
          {n.actualModel || n.model ? ' · ' + (n.actualModel || n.model) : ''}
          <span className={'state ' + n.state}>{states[n.state]}</span>
          {n.started && <span>{seconds(n.started, n.ended)}</span>}
          {!demo && <MemberUsage node={n} />}
          {n.text && (
            <>
              <button className="icon" onClick={copy} title={answerCopyLabel(n)} aria-label={answerCopyLabel(n)}>
                <Copy />
              </button>
              <button
                className="icon"
                onClick={() => setFold(!fold)}
                title={fold ? '展开回答' : '收起回答'}
                aria-expanded={!fold}
              >
                <ChevronDown className={fold ? '' : 'up'} />
              </button>
            </>
          )}
        </div>
        {!fold && (
          <>
            {n.logs.length > 0 && (
              <details>
                <summary>
                  <Terminal />
                  {n.logs.length} 项操作
                  <ChevronDown />
                </summary>
                <pre>{n.logs.join('\n\n')}</pre>
              </details>
            )}
            {n.text && (
              <div className="md">
                {n.text.length > 24000 || n.text.split('\n', 601).length > 600 ? (
                  <pre className="longReply">{n.text}</pre>
                ) : (
                  <Markdown components={safeComponents}>{n.text}</Markdown>
                )}
              </div>
            )}
          </>
        )}
        {n.error && (
          <p className="warning">
            <TriangleAlert /> {n.error}
          </p>
        )}
      </div>
    </article>
  )
}

export function Timeline({ session, providers, toast, fill }) {
  const ref = useRef()
  const pinned = useRef(true)
  const [, tick] = useState(0)
  const last = session.turns.at(-1)
  const running = live(last)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => tick((v) => v + 1), 1000)
    return () => clearInterval(timer)
  }, [running])
  useEffect(() => {
    pinned.current = true
  }, [last?.id])
  useEffect(() => {
    if (pinned.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [last])
  return (
    <div
      ref={ref}
      className="timeline"
      onScroll={(e) => {
        const box = e.currentTarget
        pinned.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80
      }}
    >
      <div className="thread">
        {session.turns.map((t) => (
          <section key={t.id}>
            <div className="userMsg">
              {t.demo && (
                <div className="demo">
                  <FlaskConical />
                  离线试运行 · 模拟输出
                </div>
              )}
              {t.prompt}
            </div>
            {t.mode === 'meeting' && <MeetingHeader turn={t} />}
            {Object.entries(t.nodes).map(([id, node]) =>
              t.mode === 'meeting' && ['queued', 'skipped'].includes(node.state) ? null : (
                <div key={id} className="turnEvent" id={t.id + '-' + id}>
                  <Reply {...{ id, node, providers, mode: t.mode, toast, demo: t.demo }} />
                </div>
              ),
            )}
            {t.mode === 'meeting' && <MeetingNotes notes={t.notes} />}
            {t.gate && <Gate turn={t} toast={toast} />}
            {t.taskWarning && <p className="warning">{t.taskWarning}</p>}
            {t.error && <p className="warning">{t.error}</p>}
            <TurnUsage turn={t} />
            {!live(t) && (
              <div className="end">
                <Clock3 />
                {seconds(t.started, t.ended)}
                <span>{t.write ? '已允许写入' : t.demo ? '离线示例' : '只读'}</span>
                <button disabled={running} onClick={() => fill(t.prompt)}>
                  <RotateCcw />
                  重新编辑
                </button>
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
