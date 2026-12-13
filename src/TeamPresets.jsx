// @failureMode fail-closed
import React, { useState, useEffect } from 'react'
import { BookmarkPlus, UsersRound, Trash2, Check } from 'lucide-react'
import { graph, modes } from '../workflow.mjs'
import { callPlan } from './client'
import { presetStore, selectable, missingAccounts, setAllAccounts, parseWorkflows, exportWorkflows } from '../team-presets.mjs'
import { Logo } from './Visuals'
import './team-presets.css'

export function MainWorkflowTeams({ s, request, close, disabled }) {
  const [session, setSession] = useState(null)
  const [error, setError] = useState('')
  const [library, setLibrary] = useState(null)
  useEffect(() => {
    let alive = true
    request('team-current').then(data => { if (alive) { setSession(data.plan); setLibrary(data.library) } })
      .catch(e => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [s.workspace.id])
  if (error) return <p role="alert">{error}</p>
  if (!session) return <p role="status">正在读取当前工作流…</p>
  return <TeamPresets session={session} providers={s.providers} project={s.workspace} close={close} disabled={disabled}
    patch={next => request('team-apply', { plan: { ...session, ...next } })}
    library={library} changeLibrary={async (action, params) => {
      if (action === 'team-import' && new TextEncoder().encode(JSON.stringify(params)).length > 180 * 1024)
        throw Error('导入文件过大。请把工作流拆成较小的批次，每批不超过 180 KiB。')
      setLibrary(await request(action, { ...params, version: library.version }))
    }} />
}

function describe(s) {
  const title = s.mode === 'meeting' ? (s.brief ? '轻量会议' : '完整会议') : modes[s.mode]
  const { calls, picks } = callPlan(s)
  return title + ' · ' + calls + ' 次成员调用' + (picks ? '（含 ' + picks + ' 次选技能）' : '')
}
function Roster({ plan, providers }) {
  const accounts = [
    ...new Set(
      graph(plan.mode, plan.extra, plan.brief)
        .flat()
        .map((k) => plan.config[k].provider),
    ),
  ]
  return (
    <div className="teamRoster">
      {accounts.map((id) => (
        <span key={id}>
          <Logo id={id} size={15} />
          {providers.find((p) => p.id === id)?.name || id}
        </span>
      ))}
    </div>
  )
}
export function TeamPresets({ session, providers, patch, close, project, disabled = false, library, changeLibrary }) {
  const available = providers.filter(selectable)
  const [account, setAccount] = useState(available[0]?.id || '')
  const [label, setLabel] = useState('')
  const [warn, setWarn] = useState('')
  const [items, setItems] = useState([])
  const [remove, setRemove] = useState('')
  const [transfer, setTransfer] = useState('')
  const [json, setJson] = useState('')
  const [preview, setPreview] = useState(null)
  const [applying, setApplying] = useState(false)
  const shown = library?.items ?? items
  const store = () => presetStore(localStorage, project.id)
  function attempt(fn) {
    setWarn('')
    try {
      fn()
    } catch (e) {
      setWarn(e.message)
    }
  }
  useEffect(() => {
    if (changeLibrary) return
    const read = () => attempt(() => setItems(store().list()))
    read()
    addEventListener('storage', read)
    return () => removeEventListener('storage', read)
  }, [project.id])
  async function save(action, params, local, done = () => {}) {
    setWarn('')
    setApplying(true)
    try {
      if (changeLibrary) await changeLibrary(action, params)
      else setItems(local())
      done()
    } catch (e) { setWarn(e.message) }
    finally { setApplying(false) }
  }
  async function choose(next) {
    setWarn('')
    setApplying(true)
    try { await patch(next); close() }
    catch (e) { setWarn(e.message) }
    finally { setApplying(false) }
  }
  return (
    <div className="teamPresets">
      <div className="teamCurrent">
        <b>
          <UsersRound /> {describe(session)}
        </b>
        <Roster plan={session} providers={providers} />
        <div className="teamLine">
          <select aria-label="全员账号" value={account} onChange={(e) => setAccount(e.target.value)}>
            {!available.length && <option value="">尚无可用服务</option>}
            {available.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            disabled={disabled || applying || !account}
            onClick={() => attempt(() => choose(setAllAccounts(session, account, providers)))}
          >
            全员使用
          </button>
        </div>
      </div>
      <h3>保存当前分工</h3>
      <form
        className="teamLine"
        onSubmit={(e) => {
          e.preventDefault()
          void save('team-add', { name: label }, () => store().add(label, session), () => { setLabel(''); setRemove('') })
        }}
      >
        <input
          aria-label="预设名称"
          placeholder="例如 项目评审组"
          value={label}
          maxLength={40}
          onChange={(e) => setLabel(e.target.value)}
        />
        <button className="primary" disabled={disabled || applying || !label.trim()}>
          <BookmarkPlus />
          保存预设
        </button>
      </form>
      <p>
        {changeLibrary ? '只在本机按项目保存分工、角色提示词、技能和限制。' : '只在当前浏览器保存分工、角色提示词、技能和限制。'} 切换账号会保留技能，请在发送前核对接收方。套用后恢复只读。
      </p>
      {warn && (
        <p role="alert" className="warning">
          {warn}
        </p>
      )}
      <div className="teamLine">
        <button disabled={disabled || applying} onClick={() => { setTransfer('import'); setJson(''); setPreview(null); setWarn('') }}>导入 JSON</button>
        <button disabled={!shown.length || applying} onClick={() => attempt(() => { setJson(exportWorkflows(shown)); setTransfer('export'); setPreview(null) })}>导出 JSON</button>
        {transfer && <button onClick={() => { setTransfer(''); setJson(''); setPreview(null) }}>关闭导入导出</button>}
      </div>
      {transfer && <section className="teamEntry">
        <p>配置可能包含角色提示词与账号别名。请先核对，再分享。导入只保存，不会套用或执行。</p>
        <textarea style={{ display: 'block', boxSizing: 'border-box', width: '100%', resize: 'vertical' }} aria-label="工作流 JSON" rows={5} maxLength={1048576} readOnly={transfer === 'export'} value={json}
          onChange={e => { setJson(e.target.value); setPreview(null); setWarn('') }} />
        {transfer === 'import' && <div>
          <button disabled={!json.trim()} onClick={() => attempt(() => setPreview(parseWorkflows(json)))}>预览导入</button>
          {preview && <>
            <ul>{preview.map(item => <li key={item.name}>{item.name} · {describe(item)} · {graph(item.mode, item.extra, item.brief).flat().map(role => item.config[role].provider).join('、')}</li>)}</ul>
            <button disabled={disabled || applying} onClick={() => void save('team-import', { text: json }, () => store().importWorkflows(json), () => { setTransfer(''); setJson(''); setPreview(null) })}>确认保存这些预设</button>
          </>}
        </div>}
      </section>}
      <h3>本项目预设 · {shown.length}</h3>
      {!shown.length && <p>还没有预设。保存后，新会话也可以复用这套分工。</p>}
      {shown.map((item) => {
        const missing = missingAccounts(item, providers)
        return (
          <section key={item.name} className="teamEntry">
            <div className="teamLine">
              <div>
                <strong>{item.name}</strong>
                <small>{describe(item)}</small>
              </div>
              {remove === item.name ? (
                <>
                  <button onClick={() => setRemove('')}>取消</button>
                  <button
                    className="warning"
                    disabled={disabled || applying}
                    onClick={() => void save('team-remove', { name: item.name }, () => store().remove(item), () => setRemove(''))}
                  >
                    确认删除
                  </button>
                </>
              ) : (
                <>
                  <button
                    disabled={disabled || applying || !!missing.length}
                    className="accent"
                    onClick={() => attempt(() => choose(changeLibrary ? item : store().apply(item, providers)))}
                  >
                    <Check />
                    套用
                  </button>
                  <button
                    className="icon"
                    aria-label="删除"
                    title="删除"
                    onClick={() => setRemove(item.name)}
                  >
                    <Trash2 />
                  </button>
                </>
              )}
            </div>
            <Roster plan={item} providers={providers} />
            {!!missing.length && (
              <p className="warning">账号未就绪 · {missing.join('、')}。请先到账号管理中核对。</p>
            )}
          </section>
        )
      })}
    </div>
  )
}
