// @failureMode fail-soft
// Keep missing counters distinct from zero, including old sessions with only a total.
import React, { useEffect, useState } from 'react'
import { Activity, ArrowDownLeft, ArrowUpRight, ChevronDown, Gauge } from 'lucide-react'
import { summarizeUsage } from '../usage.mjs'
import { Logo } from './Visuals'
import './usage.css'

const quantity = new Intl.NumberFormat('zh-CN')
const speed = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const labels = {
  total: 'Token 总量',
  rate: '平均输出速度',
  input: '输入',
  output: '输出',
  cached: '缓存读取',
  cacheWrite: '缓存写入',
  reasoning: '推理',
}
const breakdown = ['input', 'output', 'cached', 'cacheWrite', 'reasoning']
const rateHint = '输出 Token 数除以对应调用的实际耗时。包含等待和工具执行，并行重叠时间只算一次。'

function format(stats, field) {
  const n = stats[field]
  if (!Number.isFinite(n)) return '—'
  if (field !== 'rate') return quantity.format(n)
  return n > 0 && n < 0.01 ? '<0.01' : speed.format(n)
}

function fieldHint(stats, field) {
  return labels[field] + ' · ' + stats.counts[field] + '/' + stats.calls + ' 次调用有数据'
}

function InlineUsage({ stats }) {
  return (
    <>
      <span title={fieldHint(stats, 'total')}>{format(stats, 'total')} tok</span>
      <span className="usageIn" title={fieldHint(stats, 'input')}>
        <ArrowDownLeft aria-hidden="true" />
        输入 {format(stats, 'input')}
      </span>
      <span className="usageOut" title={fieldHint(stats, 'output')}>
        <ArrowUpRight aria-hidden="true" />
        输出 {format(stats, 'output')}
      </span>
      <span className="usageSpeed" title={fieldHint(stats, 'rate') + '。' + rateHint}>
        <Gauge aria-hidden="true" />
        {format(stats, 'rate')} tok/s
      </span>
    </>
  )
}

export function MemberUsage({ node }) {
  if (node.started == null && !node.usage && node.tokens == null) return null
  const stats = summarizeUsage([node])
  if (stats.total == null && stats.output == null && stats.input == null)
    return <span>{node.state === 'running' ? '等待用量' : '用量未上报'}</span>
  return (
    <span className="usageInline">
      <InlineUsage stats={stats} />
    </span>
  )
}

export function TurnUsage({ turn }) {
  if (turn.demo) return null
  const stats = summarizeUsage(Object.values(turn.nodes))
  if (!stats.calls) return null
  return (
    <div className="usageInline usageTurn">
      <strong>
        <Activity aria-hidden="true" />
        本轮用量
      </strong>
      <InlineUsage stats={stats} />
      <span className="usageCoverage">
        已上报 {stats.reported}/{stats.calls} 次
      </span>
    </div>
  )
}

function Metrics({ stats }) {
  return (
    <dl className="usageMetrics">
      {breakdown.map((field) => (
        <div key={field} title={fieldHint(stats, field)}>
          <dt>{labels[field]}</dt>
          <dd>{format(stats, field)}</dd>
          {stats.counts[field] > 0 && stats.counts[field] < stats.calls && (
            <small>
              {stats.counts[field]}/{stats.calls} 次
            </small>
          )}
        </div>
      ))}
    </dl>
  )
}

function UsageGroups({ nodes }) {
  const [by, setBy] = useState('account')
  const groups = new Map()
  for (const n of nodes) {
    const provider = n.provider || '未知账号'
    const key = by === 'account' ? '@' + provider : n.model || provider.split('-')[0] + ' 默认模型'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(n)
  }
  const rows = [...groups]
    .map(([name, items]) => ({ name, stats: summarizeUsage(items) }))
    .sort((a, b) => (b.stats.total ?? -1) - (a.stats.total ?? -1))
  return (
    <div className="usageGroups">
      <div className="usageSwitch" role="group" aria-label="分组方式">
        <button aria-pressed={by === 'account'} onClick={() => setBy('account')}>
          按账号
        </button>
        <button aria-pressed={by === 'model'} onClick={() => setBy('model')}>
          按模型
        </button>
      </div>
      <div className="usageGrid usageLabels">
        <span>{by === 'account' ? '账号' : '模型'}</span>
        <span>已上报</span>
        <span>Token</span>
        <span>tok/s</span>
      </div>
      {rows.map(({ name, stats }) => (
        <details key={by + ':' + name}>
          <summary className="usageGrid">
            <span className="usageName">
              {by === 'account' && <Logo id={name.slice(1)} size={17} />}
              <span>{name}</span>
            </span>
            <span>
              {stats.reported}/{stats.calls}
            </span>
            <b title={fieldHint(stats, 'total')}>{format(stats, 'total')}</b>
            <span className="usageSpeed" title={fieldHint(stats, 'rate')}>
              {format(stats, 'rate')}
            </span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <Metrics stats={stats} />
        </details>
      ))}
    </div>
  )
}

export function UsagePanel({ sessions, session }) {
  const [all, setAll] = useState(false)
  const turns = (all ? sessions : [session]).flatMap((s) => s.turns).filter((t) => !t.demo)
  const nodes = turns
    .flatMap((t) => Object.values(t.nodes))
    .filter((n) => n.started != null || n.usage || n.tokens != null)
  const running = nodes.some((n) => n.state === 'running' && n.usage?.output != null)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => tick((t) => t + 1), 1000)
    return () => clearInterval(timer)
  }, [running])
  const stats = summarizeUsage(nodes)
  return (
    <div className="usagePanel">
      <div className="usageScope">
        <div className="usageSwitch" role="group" aria-label="统计范围">
          <button aria-pressed={!all} onClick={() => setAll(false)}>
            当前会话
          </button>
          <button aria-pressed={all} onClick={() => setAll(true)}>
            全部会话
          </button>
        </div>
        <small>本浏览器 · 当前项目 · 排除试运行</small>
      </div>
      {!stats.calls ? (
        <div className="usageEmpty">
          <Activity />
          <b>暂无真实调用记录</b>
          <span>模型返回用量后，这里会显示输入、输出和速度。</span>
        </div>
      ) : (
        <>
          <div className="usageSummary">
            <div>
              <span>已上报 Token 总量</span>
              <strong>{format(stats, 'total')}</strong>
              <small>
                已上报 {stats.reported}/{stats.calls} 次调用
              </small>
            </div>
            <div>
              <span>平均输出速度</span>
              <strong>
                {format(stats, 'rate')} <small>tok/s</small>
              </strong>
              <small>
                可计算 {stats.counts.rate}/{stats.calls} 次调用
              </small>
            </div>
          </div>
          <Metrics stats={stats} />
          <UsageGroups nodes={nodes} />
          <p>只汇总已上报的数据，缺失项显示为「—」。输入包含缓存读取与写入，输出包含推理，均不重复相加。</p>
          <p>速度按端到端耗时计算。{rateHint}</p>
        </>
      )}
    </div>
  )
}
