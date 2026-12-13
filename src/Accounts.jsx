// @failureMode fail-closed
import React, { useState, useRef, useEffect } from 'react'
import { Download, FileUp, UserRoundPlus, Unplug, Check, UsersRound, Plus, RefreshCw } from 'lucide-react'
import { post } from './client'
import { Logo } from './Visuals'
import './accounts.css'

const example = [
  { provider: 'deepseek', name: '方案', apiKey: 'REPLACE_KEY_A', model: 'deepseek-flash' },
  { provider: 'deepseek', name: '审查', apiKey: 'REPLACE_KEY_B' },
  { provider: 'openai', name: '工作', apiKey: 'REPLACE_KEY_C', model: 'gpt-6.1-terra' },
]
function template() {
  const a = document.createElement('a')
  a.download = 'ty-accounts.example.json'
  a.href = URL.createObjectURL(new Blob([JSON.stringify(example, null, 2)], { type: 'application/json' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

const authLabels = {
  unknown: '待检查登录',
  checking: '正在检查登录…',
  login: '请在浏览器完成官方登录，最多等待 5 分钟',
  chatgpt: '已通过 ChatGPT 登录',
  other: '已通过其他方式登录',
  'signed-out': '未登录',
  failed: '登录或检查失败，请确认 CLI 或重新检查',
  busy: '回调端口被占用，请先结束其他登录再试',
  cancelled: '已取消，请关闭登录页并重新检查',
  timeout: '等待超时，请重新检查登录',
}

function CodexProfiles({ providers, setProviders }) {
  const list = providers.filter((p) => p.parent === 'codex')
  const [alias, setAlias] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [busy, setBusy] = useState(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const timer = useRef()
  const serial = useRef(0)
  async function update(action, name) {
    const sequence = ++serial.current
    clearTimeout(timer.current)
    setSending(true)
    setError('')
    try {
      const data = await post('profile', { action, alias: name })
      if (sequence !== serial.current) return
      setProviders((previous) => [
        ...previous.filter((p) => p.parent !== 'codex'),
        ...data.providers.filter((p) => p.parent === 'codex'),
      ])
      if (action === 'login') {
        setShowForm(false)
        setAlias('')
      }
      setBusy(data.pending)
      if (data.pending) timer.current = setTimeout(() => update('state'), 1400)
    } catch (e) {
      if (sequence === serial.current) setError(e.message)
    } finally {
      if (sequence === serial.current) setSending(false)
    }
  }
  useEffect(() => {
    update('state')
    return () => {
      serial.current++
      clearTimeout(timer.current)
    }
  }, [])
  const installed = providers.find((p) => p.id === 'codex')?.ready
  return (
    <section className="codexProfiles">
      <div className="profileHeading">
        <Logo id="codex" size={21} />
        <b>ChatGPT 登录</b>
        <button
          className="profileAdd"
          disabled={!installed || !!busy || sending}
          onClick={() => setShowForm(!showForm)}
        >
          <Plus />
          添加 ChatGPT
        </button>
      </div>
      <p>
        {installed
          ? '逐个登录不同账号，然后在角色设置中选择 Codex 和对应别名，即可并行使用。'
          : '请先安装 Codex CLI，再重启工作台。'}
      </p>
      {showForm && (
        <form
          className="form accountForm"
          onSubmit={(e) => {
            e.preventDefault()
            update('login', alias.trim())
          }}
        >
          <label>
            ChatGPT 别名
            <input
              autoFocus
              required
              autoComplete="off"
              maxLength={20}
              value={alias}
              placeholder="例如 工作A"
              onChange={(e) => setAlias(e.target.value)}
            />
          </label>
          <p>
            确认后会创建独立的 Codex 配置目录，浏览器将打开官方登录页。请在该页核对账号，登录凭据由 Codex
            管理。
          </p>
          <div className="actions">
            <button type="button" onClick={() => setShowForm(false)}>
              取消
            </button>
            <button className="primary" disabled={sending || !!busy || !alias.trim()}>
              打开官方登录
            </button>
          </div>
        </form>
      )}
      {list.map((p) => (
        <div key={p.id} className="codexRow">
          <div>
            <b>@{p.id}</b>
            <small role="status" className={p.ready ? 'success' : ''}>
              {authLabels[p.auth] || '待检查登录'}
            </small>
          </div>
          {busy === p.alias ? (
            <button disabled={sending} onClick={() => update('cancel', p.alias)}>
              取消等待
            </button>
          ) : (
            <button disabled={sending || !!busy} onClick={() => update('check', p.alias)}>
              <RefreshCw />
              检查登录
            </button>
          )}
          {!p.ready && !['unknown', 'checking', 'login'].includes(p.auth) && (
            <button
              className="profileAdd"
              disabled={sending || !!busy}
              onClick={() => {
                setAlias(p.alias)
                setShowForm(true)
              }}
            >
              登录
            </button>
          )}
        </div>
      ))}
      {error && (
        <div role="alert" className="warning">
          {error}
          <button onClick={() => update('state')}>刷新状态</button>
        </div>
      )}
      {list.length > 0 && (
        <p className="hint">重启后请检查登录。别名标识独立配置，不验证账号是否不同或剩余额度。</p>
      )}
    </section>
  )
}

export default function Accounts({ providers, setProviders }) {
  const eligible = providers.filter((p) => p.env && p.base && !p.parent)
  const named = providers.filter((p) => p.parent && p.parent !== 'codex')
  const [form, setForm] = useState(false)
  const [pending, setPending] = useState(false)
  const [remove, setRemove] = useState('')
  const [alert, setAlert] = useState(null)
  const [vendor, setVendor] = useState(eligible[0]?.id)
  const [batch, setBatch] = useState(null)
  const file = useRef()
  const secret = useRef()
  const model = eligible.find((p) => p.id === vendor)?.model
  const error = (message) => setAlert({ error: true, message })
  async function send(path, data, success) {
    setPending(true)
    setAlert(null)
    try {
      const result = await post(path, data)
      setProviders(result.providers)
      setAlert({ message: success })
      setForm(false)
      setRemove('')
      setBatch(null)
    } catch (e) {
      error(e.message)
    } finally {
      setPending(false)
    }
  }
  function add(e) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const row = { provider: vendor, name: fd.get('name').trim(), apiKey: secret.current.value.trim() }
    if (fd.get('model').trim()) row.model = fd.get('model').trim()
    send('accounts', { accounts: [row] }, '已添加。现在可以在成员设置中选择此账号。')
  }
  async function load(e) {
    const source = e.target.files[0]
    e.target.value = ''
    if (!source) return
    setAlert(null)
    setBatch(null)
    setForm(false)
    setRemove('')
    if (source.size > 250000) return error('文件超过 250 KB，请拆分导入')
    try {
      const rows = JSON.parse(await source.text())
      if (!Array.isArray(rows) || rows.length < 1 || rows.length > 64) throw Error()
      if (rows.some((r) => !eligible.some((p) => p.id === r?.provider)))
        return error('文件包含未知或未配置的服务。请检查 provider，参考下方列表。')
      setBatch(rows)
    } catch {
      error('请使用 UTF-8 JSON 数组，每批 1–64 条。可下载模板查看格式。')
    }
  }
  return (
    <div className="accounts">
      <CodexProfiles providers={providers} setProviders={setProviders} />
      <h3>API 账号</h3>
      <p>同一供应商可添加多个 API 账号。每个成员可以绑定不同账号，或输入 @供应商-别名 单独调用。</p>
      <div className="acctButtons">
        <button
          className="primary"
          disabled={pending}
          onClick={() => {
            setBatch(null)
            setForm(!form)
            setAlert(null)
            setRemove('')
          }}
        >
          <UserRoundPlus />
          添加账号
        </button>
        <button disabled={pending} onClick={() => file.current.click()}>
          <FileUp />
          批量导入
        </button>
        <button onClick={template}>
          <Download />
          模板
        </button>
        <input hidden type="file" ref={file} accept=".json,application/json" onChange={load} />
      </div>
      {form && (
        <form className="form accountForm" onSubmit={add} autoComplete="off">
          <label>
            供应商
            <select value={vendor} onChange={(e) => setVendor(e.target.value)}>
              {eligible.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            账号别名
            <input maxLength={20} name="name" required placeholder="例如 团队A" />
          </label>
          <label>
            API Key
            <input
              ref={secret}
              type="password"
              required
              maxLength={2048}
              autoComplete="off"
              placeholder="仅保留在当前服务内存中"
            />
          </label>
          <label>
            默认模型
            <input key={vendor} name="model" placeholder={model || '请填写模型 ID'} required={!model} />
          </label>
          <div className="actions">
            <button type="button" onClick={() => setForm(false)}>
              取消
            </button>
            <button disabled={pending} className="primary">
              保存账号
            </button>
          </div>
        </form>
      )}
      {batch && (
        <div className="accountForm">
          <b>待导入 {batch.length} 个账号</b>
          {eligible.map((p) => {
            const count = batch.filter((r) => r.provider === p.id).length
            return count ? (
              <p key={p.id}>
                {p.name} × {count} · {p.base}
              </p>
            ) : null
          })}
          <p>只导入 API Key 和账号设置。重名或格式错误时整批取消，不会覆盖已有账号。</p>
          <div className="actions">
            <button disabled={pending} onClick={() => setBatch(null)}>
              取消
            </button>
            <button
              disabled={pending}
              className="primary"
              onClick={() =>
                send('accounts', { accounts: batch }, '已导入 ' + batch.length + ' 个账号，尚未调用模型。')
              }
            >
              <Check />
              确认导入
            </button>
          </div>
        </div>
      )}
      {alert && (
        <p role="status" className={alert.error ? 'warning' : 'success'}>
          {alert.message}
        </p>
      )}
      <h3>
        <UsersRound /> 命名账号 · {named.length}
      </h3>
      {named.length === 0 && <p>暂未导入。添加后在流程图点击机器人，选择服务和账号。</p>}
      {named.map((p) => (
        <div className="accountItem" key={p.id}>
          <Logo id={p.id} size={22} />
          <div>
            <b>{p.name}</b>
            <small>
              @{p.id} · {p.model || '独立 CLI 配置'}
            </small>
          </div>
          {p.protocol === 'cli' ? null : remove === p.id ? (
            <>
              <button onClick={() => setRemove('')}>取消</button>
              <button
                className="warning"
                disabled={pending}
                onClick={() => send('forget', { id: p.id }, '已从本次服务内存中移除。')}
              >
                确认移除
              </button>
            </>
          ) : (
            <button className="icon" disabled={pending} title="移除本次导入" onClick={() => setRemove(p.id)}>
              <Unplug />
            </button>
          )}
        </div>
      ))}
      <details>
        <summary>查看支持的供应商和文件格式</summary>
        <p>
          provider 可填 {eligible.map((p) => p.id).join('、')}。name 支持汉字、字母、数字和下划线，model
          可选。
        </p>
        <pre>{JSON.stringify(example.slice(0, 1), null, 2)}</pre>
      </details>
      <details>
        <summary>接入多个 Codex 或 Claude Code 登录环境</summary>
        <p>
          在独立 PowerShell 窗口中为每个别名使用单独配置目录，并用官方 CLI
          完成登录。以「工作」为例，具体步骤见 README。
        </p>
        <code className="block">%USERPROFILE%\.hiveflow\profiles\codex\工作</code>
        <code className="block">%USERPROFILE%\.hiveflow\profiles\claude\工作</code>
        <p>重启服务后可在成员设置中选择。目录名称只代表配置，实际身份请在 CLI 内核对。</p>
      </details>
      <p className="hint">
        API 密钥保留到本机服务退出。重启后请重新导入同名 API
        账号。请把导入文件放在项目和同步目录之外，勿当作任务附件发送。
      </p>
    </div>
  )
}
