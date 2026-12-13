// @failureMode fail-soft
import React from 'react'
import { ChevronRight } from 'lucide-react'
import './usage-groups.css'

const fmt = (value) => Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('zh-CN') : '—'

export function UsageGroups({ groups, truncated }) {
  if (!Array.isArray(groups) || !groups.length) return null
  return (
    <details className="tyUsageGroups">
      <summary>服务与模型用量<ChevronRight aria-hidden="true" /></summary>
      <p>仅当前项目、本次会话。账号别名不代表已核实的身份。优先显示上报模型，否则显示配置名。Token 小计不代表账单。</p>
      <ul>
        {groups.map(({ provider, model, calls, reported, total }, i) => (
          <li key={i}>
            <div><bdi>{provider || '未知服务'}</bdi> · <bdi>{model || '未指定模型'}</bdi></div>
            <div className="tyGroupCount">
              <small>已上报 {fmt(reported)} / {fmt(calls)} 项</small>
              <strong>{total == null ? '未上报' : fmt(total) + ' Token'}</strong>
            </div>
          </li>
        ))}
      </ul>
      {Number.isSafeInteger(truncated) && truncated > 0 && <p>另有 {fmt(truncated)} 组未展示</p>}
    </details>
  )
}
