// @failureMode fail-closed
import React, { useEffect, useRef, useState } from 'react'
import { Check, FileUp, KeyRound, RefreshCw, UserRoundPlus, X } from 'lucide-react'
import { Logo } from './Visuals'
import './service-settings.css'

const tabs = { key: '默认密钥', account: '命名账号', batch: '批量导入' }
const sample = '[{"provider":"deepseek","name":"工作","apiKey":"REPLACE_KEY"}]'
const limit = 192 * 1024

function label(p) {
  if (!p.origin) return '未启用'
  if (p.usingEnvironment) return '使用环境变量'
  if (p.hasKey) return '本次已设置'
  return p.editable ? '未设密钥' : '本机接口'
}

export function ServiceSettings({ s, close, request }) {
  const dialog = useRef(null)
  const password = useRef(null)
  const json = useRef(null)
  const file = useRef(null)
  const batch = useRef(null)
  const lock = useRef(false)
  const [rows, setRows] = useState([])
  const [tab, setTab] = useState('key')
  const [id, setId] = useState('')
  const [confirm, setConfirm] = useState('')
  const [preview, setPreview] = useState([])
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const busy = s.busy || s.write || s.accountPending || s.workspace?.picking
  const disabled = !!pending || !!busy
  const roots = rows.filter((p) => !p.parent)
  const named = rows.filter((p) => p.parent)
  const current = roots.find((p) => p.id === id) || roots[0]

  function reset() {
    if (password.current) password.current.value = ''
    if (json.current) json.current.value = ''
    batch.current = null
    setPreview([])
    setError('')
    setNotice('')
    setConfirm('')
  }
  async function run(action, payload = {}, success = '') {
    if (lock.current || busy) return
    lock.current = true
    reset()
    setPending(action)
    try {
      const result = await request(action, payload)
      if (!Array.isArray(result?.providers)) throw Error('请刷新服务列表，确认设置是否生效。')
      setRows(result.providers)
      setNotice(success)
      if (action === 'import') setTab('account')
    } catch (err) {
      setError(err?.message || '请刷新列表后再试。')
    } finally {
      setPending('')
      lock.current = false
    }
  }
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    let live = true
    queueMicrotask(() => {
      if (live) run('services')
    })
    return () => {
      live = false
      batch.current = null
      node.close()
    }
  }, [])

  function save(e) {
    e.preventDefault()
    if (disabled || !current?.editable) return
    const key = password.current.value
    if (tab === 'key') return run('key', { id: current.id, key }, '已更新当前进程的默认密钥。')
    const form = e.currentTarget
    const name = form.elements.alias.value.trim()
    const model = form.elements.model.value.trim()
    const row = { provider: current.id, name, apiKey: key, ...(model && { model }) }
    run('import', { accounts: [row] }, '已添加账号，可在成员设置中选择。')
  }
  async function prepare(input) {
    if (disabled || lock.current) return
    lock.current = true
    setPending('preview')
    const pasted = json.current.value
    reset()
    try {
      if (input && (input.size > limit || !/\.json$/i.test(input.name)))
        return setError('请选择不超过 192 KiB 的 JSON 文件。')
      const text = input ? await input.text() : pasted
      if (new TextEncoder().encode(text).length > limit) return setError('内容超过 192 KiB，请分批导入。')
      const items = JSON.parse(text.replace(/^\uFEFF/, ''))
      if (!Array.isArray(items) || !items.length || items.length > 64)
        return setError('请按示例填写 JSON 数组，每批可导入 1 至 64 个账号。')
      const groups = new Map()
      for (const item of items) {
        const p = roots.find((v) => v.id === item?.provider && v.editable)
        if (!p) return setError('有服务未启用或不支持密钥，请先核对供应商 ID。')
        if (
          Object.keys(item).some((k) => !['provider', 'name', 'apiKey', 'model'].includes(k)) ||
          typeof item.name !== 'string' ||
          typeof item.apiKey !== 'string' ||
          (item.model !== undefined && typeof item.model !== 'string')
        )
          return setError('请按示例填写账号，只有 model 可以省略。')
        groups.set(p, (groups.get(p) || 0) + 1)
      }
      if (!dialog.current?.open) return
      batch.current = items
      setPreview([...groups])
    } catch {
      // JSON parser errors can quote part of a key.
      setError('无法读取账号，请检查文件编码和 JSON 格式。')
    } finally {
      lock.current = false
      setPending('')
    }
  }
  const leave = () => {
    if (!lock.current) close()
  }
  return (
    <dialog
      className="tyServices"
      ref={dialog}
      aria-labelledby="serviceTitle"
      onCancel={(e) => { e.preventDefault(); leave() }}
      onClick={(e) => { if (e.target === dialog.current) leave() }}
    >
      <div className="svShell">
        <header>
          <h2 id="serviceTitle"><KeyRound />模型与 API 账号</h2>
          <button aria-label="刷新服务列表" onClick={() => run('services')} disabled={disabled}><RefreshCw /></button>
          <button aria-label="关闭模型设置" onClick={leave} disabled={!!pending}><X /></button>
        </header>
        <p>设置仅在本次 ty 进程内生效，切换项目后仍可使用。保存不会调用模型或验证额度。</p>
        <nav aria-label="API 设置">
          {Object.entries(tabs).map(([key, title]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              disabled={!!pending}
              onClick={() => { if (tab !== key) { reset(); setTab(key) } }}
            >
              {title}
            </button>
          ))}
        </nav>
        {busy && <p role="status">请先结束任务、授权或待确认的写入，再管理账号。</p>}
        {pending && <p role="status">{pending === 'services' ? '正在读取服务…' : '正在处理…'}</p>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status" className="svSuccess">{notice}</p>}
        {tab !== 'batch' && current && (
          <section>
            <div className="svRow">
              <Logo id={current.id} size={23} />
              <select
                aria-label="API 服务"
                value={current.id}
                disabled={disabled}
                onChange={(e) => { reset(); setId(e.target.value) }}
              >
                {roots.map((p) => <option key={p.id} value={p.id}>{p.name} · {label(p)}</option>)}
              </select>
            </div>
            {current.origin && (
              <p className={current.id === 'custom' ? 'svTarget' : ''}>
                {current.id === 'custom' ? '自定义接收方，请确认可信后再保存' : '调用接收方'} · <bdi>{current.origin}</bdi>
              </p>
            )}
            {!current.editable ? (
              <p>{current.id === 'custom'
                ? '自定义接口未启用。启动前设置 HIVE_BASE_URL 和 HIVE_MODEL。'
                : '本机接口无需密钥。请在成员设置中填写已下载的模型 ID。'}</p>
            ) : (
              <form key={tab + current.id + named.length} autoComplete="off" onSubmit={save}>
                {tab === 'account' ? (
                  <div className="svFields">
                    <label>账号别名
                      <input required name="alias" maxLength={20} placeholder="例如 工作A" />
                    </label>
                    <label>账号默认模型
                      <input name="model" required={!current.model} maxLength={150} placeholder={current.model || '请填写模型 ID'} />
                    </label>
                  </div>
                ) : (
                  <p>默认模型 · {current.model || '请在成员设置中指定'}。默认密钥不影响命名账号。</p>
                )}
                <label>API Key
                  <input ref={password} type="password" autoComplete="off" required maxLength={2048}
                    placeholder="请输入新密钥，已保存的值不会回显" />
                </label>
                <div className="svRow">
                  {tab === 'key' && current.hasKey && !current.usingEnvironment && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => run('key', { id: current.id, key: '' },
                        current.hasEnvironment ? '已恢复环境变量中的密钥。' : '已清除本次设置的密钥。')}
                    >
                      {current.hasEnvironment ? '恢复环境密钥' : '清除密钥'}
                    </button>
                  )}
                  <button className="svPrimary" type="submit" disabled={disabled}>
                    {tab === 'account' ? <><UserRoundPlus />添加账号</> : <><Check />保存默认密钥</>}
                  </button>
                </div>
              </form>
            )}
          </section>
        )}
        {tab === 'account' && (
          <section className="svAccounts">
            <strong>命名账号 · {named.length}</strong>
            {!named.length && <p>添加后可在成员设置中分配，也可以用 @账号 ID 点名。</p>}
            {named.map((p) => (
              <div key={p.id} className="svRow">
                <Logo id={p.parent} />
                <div><b>{p.name}</b><p>@{p.id} · {p.model}</p></div>
                {confirm === p.id ? (
                  <>
                    <button disabled={disabled} onClick={() => setConfirm('')}>取消</button>
                    <button className="svRemove" disabled={disabled} onClick={() =>
                      run('forget', { id: p.id }, '已从本次进程移除，请核对受影响的成员。')}>确认移除</button>
                  </>
                ) : (
                  <button disabled={disabled} onClick={() => setConfirm(p.id)}>移除</button>
                )}
              </div>
            ))}
          </section>
        )}
        {tab === 'batch' && (
          <section>
            {preview.length ? (
              <>
                <strong>请核对调用接收方</strong>
                {preview.map(([p, count]) => (
                  <p key={p.id} className={p.id === 'custom' ? 'svTarget' : ''}>
                    {p.name} × {count} · <bdi>{p.origin}</bdi>
                  </p>
                ))}
                <p>同一供应商下的账号名称不能重复。任一项无效时整批取消。</p>
                <div className="svRow">
                  <button disabled={!!pending} onClick={reset}>取消</button>
                  <button className="svPrimary" disabled={disabled} onClick={() =>
                    run('import', { accounts: batch.current }, '已导入本批账号。')}>确认导入</button>
                </div>
              </>
            ) : (
              <>
                <p>每批最多 64 个账号，支持额外填写 model。请将含密钥的文件放在项目和同步目录之外。</p>
                <p>可用供应商 · {roots.filter((p) => p.editable).map((p) => p.id).join('、') || '暂无'}</p>
                <code>{sample}</code>
                <label>粘贴账号 JSON，预览时会清空输入框
                  <textarea ref={json} aria-label="账号 JSON" maxLength={limit} rows={5} spellCheck={false}
                    autoComplete="off" />
                </label>
                <div className="svRow">
                  <input ref={file} hidden type="file" accept=".json,application/json" onChange={(e) => {
                    const item = e.target.files[0]
                    e.target.value = ''
                    if (item) prepare(item)
                  }} />
                  <button disabled={disabled} onClick={() => file.current.click()}><FileUp />选择 JSON 文件</button>
                  <button className="svPrimary" disabled={disabled} onClick={() => prepare()}>预览导入</button>
                </div>
              </>
            )}
          </section>
        )}
      </div>
    </dialog>
  )
}
