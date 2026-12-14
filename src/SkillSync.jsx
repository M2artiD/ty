// @failureMode fail-closed
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Check, FolderSync, RefreshCw, X } from 'lucide-react'
import './skill-sync.css'

export const origins = {
  agent: '共享',
  agents: '分发',
  claude: 'Claude Code',
  codex: 'Codex',
  'codex-system': '内置',
  gemini: 'Gemini',
}
const time = (n) => new Date(n).toLocaleTimeString('zh-CN', { hour12: false })

export function useSkillInventory(request) {
  const api = useRef(request)
  api.current = request
  const [inventory, setInventory] = useState(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState('')
  const [checked, setChecked] = useState(0)
  const seq = useRef(0)
  const refresh = useCallback(async () => {
    if (!api.current) return
    const id = ++seq.current
    setLoading(true)
    try {
      const result = await api.current({ action: 'scan' })
      if (id !== seq.current) return
      if (!Array.isArray(result.skills)) throw Error('未收到技能清单')
      setInventory(result)
      setFailed('')
      setChecked(Date.now())
    } catch (err) {
      if (id === seq.current) setFailed(err.message || '刷新失败，请重试')
    } finally {
      if (id === seq.current) setLoading(false)
    }
  }, [])
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== 'hidden') refresh()
    }
    check()
    const timer = setInterval(check, 12000)
    addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      seq.current++
      clearInterval(timer)
      removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [refresh])
  return { inventory, loading, failed, refresh, checked, request }
}

function SyncDialog({ status, disabled, close }) {
  const dialog = useRef(null)
  const [plan, setPlan] = useState(null)
  const [selected, setSelected] = useState('')
  const [ack, setAck] = useState(false)
  const [pending, setPending] = useState('')
  const waiting = !!pending
  const applying = pending === 'sync' && !!plan
  const [message, notify] = useState('')
  const [error, fail] = useState('')
  const { inventory, request, refresh, failed } = status
  const { items = [], linked = 0, local = 0 } = inventory?.sync || {}
  const current = plan && items.find((x) => x.source === plan.source && x.name === plan.name)
  // The scan only observes the card; the server still checks the entire package stamp on apply.
  const stale =
    !!plan &&
    (plan.invalid ||
      !current ||
      !!current.reason ||
      current.updatedAt !== plan.updatedAt ||
      plan.managed !== inventory?.sync?.managed ||
      !!failed)
  useEffect(() => {
    // Even if a later scan looks identical, never silently restore earlier consent.
    if (stale && !plan.invalid) {
      setAck(false)
      setPlan({ ...plan, invalid: true })
    }
  }, [plan, stale])
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  async function run(item, apply = false) {
    if (waiting || (apply && (!ack || disabled || stale || failed))) return
    fail('')
    notify('')
    setPending(apply ? 'sync' : 'preview')
    try {
      const { name, source } = item
      if (!apply) {
        const result = await request({ action: 'preview', source, name })
        if (!dialog.current?.open) return
        setSelected('SKILL.md')
        setPlan({ ...result, updatedAt: item.updatedAt })
        setAck(false)
        dialog.current.scrollTop = 0
      } else {
        const { stamp, ticket } = item
        const result = await request({ action: 'sync', source, name, stamp, ticket, confirmed: true })
        setPlan(null)
        notify('已同步 ' + result.name + '。备份位置 ~/.hiveflow/skill-backups/' + result.backupId)
        await refresh()
      }
    } catch (e) {
      fail(e.message || '同步未完成，请重新预览')
      if (apply) {
        setPlan(null)
        await refresh()
      }
    } finally {
      setPending('')
    }
  }
  const warning = error || failed || inventory?.sync?.error
  return (
    <dialog
      className="tySync"
      ref={dialog}
      aria-labelledby="syncHeading"
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.stopPropagation()
        e.preventDefault()
        if (!applying) close()
      }}
    >
      <div className="syncHead">
        <FolderSync />
        <h2 id="syncHeading">{plan ? '确认共享内容' : '从 CC 和 Codex 同步'}</h2>
        <button
          type="button"
          title="关闭同步窗口"
          aria-label="关闭同步窗口"
          disabled={applying}
          onClick={close}
        >
          <X />
        </button>
      </div>
      {warning && <p role="alert">{warning}</p>}
      {pending === 'preview' && <p role="status">正在读取预览，关闭窗口可取消。</p>}
      {message && (
        <p className="syncOK" role="status">
          {message}
        </p>
      )}
      {plan ? (
        <div className="syncPlan">
          <div className="syncRoute">
            {origins[plan.source]} <ArrowRight /> <strong>{plan.name}</strong>
          </div>
          <ul>
            {plan.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <label>
            查看同步内容 · {plan.files.length} 个文件
            <select aria-label="预览文件" value={selected} onChange={(e) => setSelected(e.target.value)}>
              {plan.files.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.path}
                </option>
              ))}
            </select>
          </label>
          <pre key={selected} lang="und" dir="auto">
            {plan.files.find((f) => f.path === selected)?.text}
          </pre>
          <label className="syncConfirm">
            <input
              type="checkbox"
              checked={ack}
              disabled={waiting || stale}
              onChange={(e) => setAck(e.target.checked)}
            />
            我已核对内容和来源，同意备份原目录、迁移到共享库并允许其他客户端发现
            {plan.managed ? '及自动选择此技能' : ''}。
          </label>
          {stale && <p role="alert">技能已变化或无法核对，请返回列表重新预览。</p>}
          <div className="syncActions">
            <button
              type="button"
              disabled={waiting}
              onClick={() => {
                setPlan(null)
                fail('')
              }}
            >
              返回列表
            </button>
            <button
              type="button"
              data-skill-sync="apply"
              className="syncPrimary"
              disabled={!ack || disabled || !!failed || waiting || stale}
              onClick={() => run(plan, true)}
            >
              <Check />
              {waiting ? '正在同步…' : '确认同步到 .agents'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <p>
            只列出新发现的本机技能和同名冲突。同步后由 .agent 维护，.agents
            通过同名链接读取。每项独立确认，不执行技能脚本。
          </p>
          <div className="syncStats">
            <span>待预览 {items.filter((x) => !x.reason).length}</span>
            <span>需核对 {items.filter((x) => x.reason).length}</span>
            <span>已有链接 {linked}</span>
            <span>保留专用 {local}</span>
          </div>
          <div className="syncRows">
            {items.map((item) => (
              <div key={item.source + ':' + item.name} className="syncRow">
                <div>
                  <strong>{item.name}</strong>
                  <small>
                    {origins[item.source]} · {item.reason || '新技能'}
                  </small>
                </div>
                <button
                  type="button"
                  disabled={!!item.reason || waiting || !!failed}
                  data-skill-preview={item.name}
                  onClick={() => run(item)}
                >
                  预览
                  <ArrowRight />
                </button>
              </div>
            ))}
            {!items.length && !warning && <p className="syncEmpty">暂无需要合并的技能</p>}
          </div>
          <p>系统内置、原生适配器和专用别名保留在原处。同名冲突不会按文件时间覆盖。</p>
          <div className="syncActions">
            <button type="button" disabled={waiting || status.loading} onClick={refresh}>
              <RefreshCw />
              重新扫描
            </button>
            <button type="button" className="syncPrimary" onClick={close}>
              {pending === 'preview' ? '取消预览' : '完成'}
            </button>
          </div>
        </>
      )}
    </dialog>
  )
}

export function SkillSyncBar({ status, disabled = false }) {
  const [open, setOpen] = useState(false)
  const { inventory, refresh, loading, checked, failed, request } = status
  if (!request) return null
  const n = inventory?.sync?.items?.length || 0
  return (
    <>
      <div className="tySyncBar">
        <small>
          {failed ? '上次刷新失败' : checked ? '自动刷新 · ' + time(checked) : '正在查找本机技能…'}
        </small>
        <button
          type="button"
          title="立即刷新技能列表"
          data-skill-sync="refresh"
          disabled={loading}
          onClick={refresh}
        >
          <RefreshCw />
          刷新
        </button>
        <button
          type="button"
          data-skill-sync="open"
          disabled={!inventory?.sync}
          onClick={() => setOpen(true)}
        >
          <FolderSync />
          同步到 .agents{n > 0 && <b>{n}</b>}
        </button>
      </div>
      {failed && (
        <p role="alert" className="tyAutoProblem">
          {failed}
        </p>
      )}
      {open &&
        createPortal(
          <SyncDialog status={status} disabled={disabled} close={() => setOpen(false)} />,
          document.body,
        )}
    </>
  )
}
