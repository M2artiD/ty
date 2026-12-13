// @failureMode fail-closed
import React from 'react'

const statuses = {
  ok: '额度可查',
  limited: '额度受限',
  partial: '部分可查',
  'signed-out': '未登录',
  unsupported: '不支持查询',
  unavailable: '查询失败',
}

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

export function accountTime(ms) {
  return Number.isFinite(ms) && ms > 0 && ms < 8.64e15 ? dateFormat.format(ms) : ''
}

function windowName(duration) {
  if (!Number.isFinite(duration) || duration <= 0) return '周期未知'
  if (duration % 1440 === 0) return duration / 1440 + ' 天'
  if (duration % 60 === 0) return duration / 60 + ' 小时'
  return duration + ' 分钟'
}

function QuotaWindow({ period }) {
  const { usedPercent, windowMinutes, resetAt } = period
  const remaining = Number.isFinite(usedPercent) && usedPercent >= 0 ? Math.max(0, 100 - usedPercent) : null
  const reset = accountTime(resetAt)
  const title = windowName(windowMinutes)
  return (
    <div className="crWindow">
      <div className="crLine">
        <span>{title}</span>
        <strong data-remaining={remaining ?? 'unknown'}>
          剩余{' '}
          {remaining === null
            ? '未知'
            : remaining > 0 && remaining < 0.1
              ? '<0.1%'
              : +remaining.toFixed(1) + '%'}
        </strong>
      </div>
      <progress
        aria-label={title + '剩余额度'}
        value={remaining ?? 0}
        max={100}
        hidden={remaining === null}
        className={remaining <= 10 ? 'crLow' : ''}
      />
      <small>{reset ? reset + ' 重置' : '重置时间未知'}</small>
    </div>
  )
}

export function HealthBadge({ health }) {
  if (!health) return null
  return (
    <span className="crHealthBadge" data-health-state={health.state}>
      {statuses[health.state] || '状态未知'}
    </span>
  )
}

export function AccountHealth({ health }) {
  if (!health) return null
  const { auth, plan, credits, windows, checkedAt } = health
  const kind =
    auth === 'chatgpt'
      ? 'ChatGPT'
      : auth === 'apiKey'
        ? 'API Key'
        : auth === 'other'
          ? '其他登录'
          : '类型未知'
  const checked = accountTime(checkedAt)
  return (
    <div className="crHealth">
      <div className="crLine crFacts">
        <span>{kind}</span>
        {auth === 'chatgpt' && (
          <b className="crPlan" data-codex-plan>
            {plan?.replaceAll('_', ' ') || '套餐未知'}
          </b>
        )}
        {credits?.unlimited === true ? (
          <span>点数不限</span>
        ) : Number.isFinite(credits?.balance) ? (
          <span>剩余点数 {credits.balance.toLocaleString('zh-CN', { maximumFractionDigits: 6 })}</span>
        ) : null}
        <span className="crChecked">{checked ? '上次检测 ' + checked : '检测时间未知'}</span>
      </div>
      {windows?.length ? (
        <div className="crQuotas">
          {windows.map((period, i) => (
            <QuotaWindow key={i} period={period} />
          ))}
        </div>
      ) : (
        <small>{auth === 'apiKey' ? 'API 计费请查看供应商控制台' : '未获取到额度窗口，剩余比例未知'}</small>
      )}
    </div>
  )
}
