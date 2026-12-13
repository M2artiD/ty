import React from 'react'
import {
  ChevronDown,
  Plus,
  Minus,
  Network,
  Columns2,
  MessageSquare,
  SlidersHorizontal,
  PanelTopOpen,
  MessagesSquare,
} from 'lucide-react'
import { roles, modes, roleName, graph } from '../workflow.mjs'
import { Bot, Logo } from './Visuals'

const icons = { swarm: Network, meeting: MessagesSquare, parallel: Columns2, single: MessageSquare }
export function Toolbar({ session, patch, edit, busy, showMap, toggleMap }) {
  return (
    <div className="toolbar">
      <div className="segments">
        {Object.entries(modes).map(([key, label]) => {
          const Icon = icons[key]
          return (
            <button
              key={key}
              type="button"
              disabled={busy}
              aria-pressed={session.mode === key}
              onClick={() => {
                patch({ mode: key, ...(key === 'meeting' && session.brief ? { review: false } : {}) })
                if (!showMap && key !== session.mode) toggleMap()
              }}
            >
              <Icon />
              {label}
            </button>
          )
        })}
      </div>
      <div className="rightTools">
        {session.turns.length > 0 && (
          <button className="subtle" onClick={toggleMap}>
            <PanelTopOpen />
            {showMap ? '返回对话' : '查看编排'}
          </button>
        )}
        <button aria-label="调整分工" className="subtle" disabled={busy} onClick={() => edit('roles')}>
          <SlidersHorizontal />
          <span>调整分工</span>
        </button>
      </div>
    </div>
  )
}

function Wires({ extra }) {
  const targets = extra ? [16.67, 50, 83.33] : [25, 75]
  return (
    <svg className="wires" viewBox="0 0 1000 400" preserveAspectRatio="none" fill="none" aria-hidden="true">
      <defs>
        {['#ff9557', '#54d7af', '#fb83c4'].map((color, i) => (
          <linearGradient key={i} id={'wire' + i} gradientUnits="userSpaceOnUse" x1="0" x2="1000">
            <stop stopColor="#9a77ff" offset=".2" />
            <stop stopColor={color} offset=".41" />
            <stop stopColor={color} offset=".59" />
            <stop stopColor="#589cff" offset=".8" />
          </linearGradient>
        ))}
      </defs>
      {targets.map((target, i) => {
        const y = target * 4
        const d = 'M150 200H235 C365 200 277 ' + y + ' 408 ' + y + 'H592 C723 ' + y + ' 635 200 765 200 H850'
        return (
          <g key={i}>
            <path
              d={d}
              stroke={'url(#wire' + i + ')'}
              strokeWidth="1.7"
              opacity=".78"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={d}
              stroke="#ebe4ff"
              strokeWidth="2.7"
              strokeLinecap="round"
              strokeDasharray="2 100"
              pathLength="102"
              className="flow"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        )
      })}
    </svg>
  )
}

export default function Canvas({ session, providers, edit, patch, busy }) {
  const { mode, config, extra, brief } = session
  const node = (id) => {
    const { provider, model } = config[id]
    const p = providers.find((p) => p.id === provider)
    return (
      <div className={'nodeWrap ' + roles[id].color} key={id}>
        <button disabled={busy} onClick={() => edit('role', id)} className="node" title="点击修改模型与分工">
          <Bot color={roles[id].color} />
          <div className="nodeBody">
            <strong>
              {mode === 'meeting'
                ? id === 'final'
                  ? '纪要员'
                  : id === 'plan'
                    ? '主持人'
                    : roles[id].name
                : roleName(mode, id)}
            </strong>
            <div className="provider">
              <Logo id={provider} />
              <span title={p?.name || provider}>{p?.alias || model || p?.name || provider}</span>
              <ChevronDown size={14} />
            </div>
            {!p?.ready && <i title="尚未接入" className="missing" />}
          </div>
          {mode === 'swarm' && id !== 'plan' && <span className="socket in" />}
          {mode === 'swarm' && id !== 'final' && <span className="socket out" />}
        </button>
      </div>
    )
  }
  if (mode === 'meeting')
    return (
      <div className={'meetingMap' + (extra ? ' plusOne' : '') + (brief ? ' brief' : '')}>
        <div className="roundTable">
          <div className="ring" />
          <div className="center">
            <MessagesSquare />
            <b>{brief ? '轻量会议' : '圆桌会议'}</b>
            <small>{brief ? '提案 · 互评 · 纪要' : '提案 · 互评 · 回应'}</small>
          </div>
          {graph(mode, extra, brief)
            .flat()
            .map((id) => (
              <div className={'seat seat-' + id} key={id}>
                {node(id)}
              </div>
            ))}
        </div>
        <div className="meetingOptions">
          <div className="meetingSize" role="group" aria-label="会议流程">
            <button
              disabled={busy}
              aria-pressed={!brief}
              onClick={() => patch({ brief: false })}
              title="主持议程、提案、互评、回应、纪要"
            >
              完整 <span>{extra ? 11 : 8} 次</span>
            </button>
            <button
              disabled={busy}
              aria-pressed={!!brief}
              onClick={() => patch({ brief: true, review: false })}
              title="跳过议程确认和回应，保留提案、互评、纪要"
            >
              轻量 <span>{extra ? 7 : 5} 次</span>
            </button>
          </div>
          <button className="invite" disabled={busy} onClick={() => patch({ extra: !extra })}>
            {extra ? <Minus /> : <Plus />}
            {extra ? '移除探索者' : '邀请探索者'}
          </button>
        </div>
      </div>
    )
  return (
    <div className={'map ' + mode + (extra ? ' expanded' : '')}>
      {mode === 'swarm' ? (
        <>
          <div className="stage">{node('plan')}</div>
          <div className="stage middle">{graph(mode, extra)[1].map(node)}</div>
          <div className="stage">{node('final')}</div>
          <Wires extra={extra} />
        </>
      ) : (
        graph(mode, extra).flat().map(node)
      )}
      {mode !== 'single' && (
        <button
          disabled={busy}
          className="addNode"
          aria-label={extra ? '移除额外成员' : '添加并行成员'}
          title={extra ? '移除额外成员' : '添加并行成员'}
          onClick={() => patch({ extra: !extra })}
        >
          {extra ? <Minus /> : <Plus />}
        </button>
      )}
    </div>
  )
}
