// @failureMode fail-closed
import React, { useEffect, useRef, useState } from 'react'
import { BookOpen, RefreshCw, Save, X } from 'lucide-react'
import './project-memory.css'

export function ProjectMemory({ s, close, request, disabled }) {
  const dialog = useRef(null)
  const lock = useRef(false)
  const [saved, setSaved] = useState(null)
  const [text, setText] = useState('')
  const [pending, setPending] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const dirty = !!saved && text !== saved.text
  const blocked = !!pending || disabled

  async function run(action) {
    if (lock.current) return
    lock.current = true
    setPending(action)
    setError('')
    setNotice('')
    setConfirm('')
    try {
      const saving = action === 'memory-save'
      const result = await request(action, saving ? { text, version: saved.version } : {})
      if (typeof result?.text !== 'string' || !/^[a-f0-9]{64}$/.test(result.version))
        throw Error('读取结果不完整，请重新核对保存状态。')
      setSaved(result)
      setText(result.text)
      if (saving) setNotice(result.text ? '已保存到本机。' : '已清空本项目记忆。')
    } catch (e) {
      setError(e.message || '无法访问本机项目记忆。')
    } finally {
      setPending('')
      lock.current = false
    }
  }

  useEffect(() => {
    const node = dialog.current
    node.showModal()
    let live = true
    queueMicrotask(() => { if (live) run('memory') })
    return () => { live = false; node.close() }
  }, [])

  function act(action, confirmed = false) {
    if (lock.current) return
    if (!confirmed && dirty && (action !== 'memory-save' || !text.trim())) {
      setConfirm(action)
      return
    }
    if (action === 'close') close()
    else run(action)
  }

  return <dialog ref={dialog} className="tyMemory" aria-labelledby="tyMemoryTitle"
    onCancel={e => { e.preventDefault(); act('close') }}
    onClick={e => { if (e.target === dialog.current) act('close') }}>
    <div className="tyMemoryBody">
      <header>
        <h2 id="tyMemoryTitle"><BookOpen />项目记忆</h2>
        <button disabled={blocked} aria-label="重新读取项目记忆" onClick={() => act('memory')}><RefreshCw /></button>
        <button disabled={!!pending} aria-label="关闭项目记忆" onClick={() => act('close')}><X /></button>
      </header>
      <strong>{s.project}</strong>
      <p>仅在本机按项目保存 Markdown，跨会话可用。不会自动附加给模型、执行内容或写进项目仓库。请勿填写密钥或个人信息。</p>
      {saved && <>
        <textarea aria-label="项目记忆内容" placeholder="记录项目目标、已确认的决定和下次要做的事…" maxLength={12000}
          value={text} readOnly={!!pending} spellCheck={false}
          onChange={e => { setText(e.target.value); setNotice(''); setConfirm('') }} />
        <div className="tyMemoryBar">
          <small>{text.length.toLocaleString('zh-CN')} / 12,000 · {dirty ? '未保存' : '已同步'}</small>
          <button className="main" disabled={blocked || !dirty || !!confirm}
            onClick={() => act('memory-save')}><Save />保存记忆</button>
        </div>
      </>}
      {pending && <p role="status">{pending === 'memory' ? '正在读取…' : '正在保存…'}</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {confirm && <div className="tyMemoryBar">
        <p role="alert">{confirm === 'memory-save' ? '确定清空本项目的记忆？' : '继续将丢弃本次未保存的改动。'}</p>
        <button onClick={() => setConfirm('')}>取消</button>
        <button disabled={confirm !== 'close' && blocked} onClick={() => act(confirm, true)}>
          {confirm === 'close' ? '丢弃并关闭' : confirm === 'memory' ? '丢弃并重读' : '确认清空'}
        </button>
      </div>}
    </div>
  </dialog>
}
