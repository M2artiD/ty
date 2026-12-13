// @failureMode fail-closed
import React, { useState, useRef } from 'react'
import { Send, Square, Check, MessagesSquare, Download } from 'lucide-react'
import { executionGraph, roleName } from '../workflow.mjs'
import { post, downloadMarkdown } from './client'

const names = { all: '全体成员', build: '执行者', review: '审查员', extra: '探索者', final: '纪要员' }
const titles = ['议程', '提案', '互评', '回应', '纪要']

export function MeetingComposer({ turn, toast }) {
  const [text, setText] = useState('')
  const [target, setTarget] = useState('all')
  const [pending, setPending] = useState(false)
  const retry = useRef(null)
  const extras = !!turn.nodes.extra
  const count = turn.notes?.length || 0
  const targets = Object.keys(names).filter(
    (k) => (k !== 'extra' || extras) && !turn.nodes[(turn.brief ? 'critique_' : 'reply_') + k]?.started,
  )
  const mention = /^\s*@(all|build|review|extra|final)(?:\s+|$)/i.exec(text)
  const to = mention?.[1].toLowerCase() || target
  const allowed = targets.includes(to)
  const body = text.slice(mention?.[0].length || 0).trim()
  async function speak() {
    if (pending || !allowed || !body || count >= 8) return
    const last = retry.current
    const data =
      last && last.target === to && last.text === body
        ? last
        : { id: turn.id, target: to, text: body, noteId: crypto.randomUUID() }
    retry.current = data
    setPending(true)
    try {
      await post('note', data)
      setText('')
      setTarget('all')
      retry.current = null
      toast('补充已上板，下一阶段生效')
    } catch (e) {
      toast(e.message)
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="composer meetingComposer">
      <textarea
        aria-label="会中发言"
        rows={2}
        value={text}
        maxLength={1000}
        disabled={pending || count >= 8}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            speak()
          }
        }}
        placeholder={
          count >= 8
            ? '本场发言已达上限'
            : turn.demo
              ? '试运行会记录补充，示例回答固定不变'
              : '给成员补充要求，从下一阶段起传入…'
        }
      />
      <div className="composeButtons">
        <select
          aria-label="发言对象"
          value={to}
          onChange={(e) => {
            setTarget(e.target.value)
            if (mention) setText(body)
          }}
        >
          {!allowed && (
            <option value={to} disabled>
              不可用
            </option>
          )}
          {targets.map((k) => (
            <option key={k} value={k}>
              @{names[k]}
            </option>
          ))}
        </select>
        <small>
          {allowed ? '公开记录 · 纪要员可见' : '请重选发言对象'} · {count}/8
        </small>
        <div className="push" />
        <button className="stop" onClick={() => post('stop', { id: turn.id }).catch((e) => toast(e.message))}>
          <Square />
          中断
        </button>
        <button
          className="primary"
          disabled={pending || !allowed || !body || count >= 8 || turn.reconnecting}
          onClick={speak}
        >
          <Send />
          发言
        </button>
      </div>
    </div>
  )
}

function minutes(t) {
  const lines = [
    '# ' + (t.demo ? '[试运行] ' : '') + (t.brief ? '轻量会议纪要' : '会议纪要'),
    t.prompt,
    ...(t.nodes.plan ? ['## 主持议程', t.nodes.plan.text] : []),
    '## 结论与交付',
    t.nodes.final.text,
  ]
  if (t.notes?.length) lines.push('## 会中补充', ...t.notes.map((n) => '@' + n.target + ' ' + n.text))
  for (const [id, n] of Object.entries(t.nodes)) {
    if (!n.selector && !['plan', 'final'].includes(id))
      lines.push('## ' + roleName('meeting', id) + ' · ' + n.provider, n.text)
  }
  downloadMarkdown('圆桌会议-' + t.id.slice(0, 8), lines.join('\n\n'))
}
export function MeetingHeader({ turn: t }) {
  const stages = executionGraph('meeting', !!t.nodes.extra, t.brief)
  const labels = t.brief ? ['提案', '互评', '纪要'] : titles
  return (
    <div className="meetingHeader">
      <div className="boardTitle">
        <MessagesSquare />
        <b>{t.brief ? '轻量会议记录' : '会议记录'}</b>
        <small>
          {Object.values(t.nodes).filter((n) => n.state === 'done').length} / {Object.keys(t.nodes).length}
        </small>
        {t.state === 'done' && (
          <button onClick={() => minutes(t)}>
            <Download />
            导出纪要
          </button>
        )}
      </div>
      <div className="phaseSteps">
        {stages.map((stage, i) => {
          const nodes = stage.map((k) => t.nodes[k])
          const selecting = stage.find((key) => t.nodes['pick_' + key]?.state === 'running')
          const ready = nodes.every((n) => n.state === 'done') && !(i === 0 && t.gate)
          const active = selecting || nodes.some((n) => n.state === 'running') || (i === 0 && t.gate)
          const focus = selecting ? 'pick_' + selecting : stage.find((key) => t.nodes[key].started)
          return (
            <button
              key={i}
              disabled={!focus}
              className={ready ? 'finished' : active ? 'current' : ''}
              onClick={() => document.getElementById(t.id + '-' + focus)?.scrollIntoView({ block: 'start' })}
            >
              {ready ? <Check /> : <i>{i + 1}</i>}
              {labels[i]}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function MeetingNotes({ notes }) {
  return notes?.length ? (
    <div className="boardNotes">
      {notes.map((n) => (
        <p key={n.noteId}>
          <b>我 → {names[n.target]}</b>
          {n.text}
        </p>
      ))}
    </div>
  ) : null
}
