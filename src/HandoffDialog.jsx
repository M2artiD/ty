// @failureMode fail-closed
import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Check,
  Copy,
  FileText,
  FolderOpen,
  History,
  LockKeyhole,
  MessagesSquare,
  RefreshCw,
  Save,
  Scissors,
  Search,
  Undo2,
  X,
} from 'lucide-react'
import { modeNames as modes } from '../workflow.mjs'
import { Logo } from './Visuals'
import './handoff.css'

const limit = 12000
const sources = { all: '全部', codex: 'Codex', claude: 'Claude Code', ty: 'ty' }
const states = { done: '已完成', failed: '未完成', stopped: '已中断' }
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const timeOf = (ms) => (Number.isFinite(ms) && ms > 0 && ms < 8.64e15 ? dateFormat.format(ms) : '')
const titleOf = (item) => item.title || '未命名记录'
const summary = (item) =>
  [
    item.demo && '试运行',
    modes[item.mode],
    states[item.state],
    Number.isInteger(item.roles) && item.roles + ' 个角色',
    Number.isInteger(item.steps) && item.steps + ' 步',
  ]
    .filter(Boolean)
    .join(' · ')
const lengthOf = (text) => text.length.toLocaleString('zh-CN')

function transcript(data) {
  const name = sources[data.source]
  if (!['codex', 'claude'].includes(data.source) || !Array.isArray(data.messages)) return ''
  return data.messages
    .filter((m) => ['user', 'assistant'].includes(m.role) && typeof m.text === 'string' && m.text.trim())
    .map((m) => '【' + (m.role === 'user' ? '用户' : name) + '】\n' + m.text.trim())
    .join('\n\n')
}

function Blank({ icon: Icon, title, detail }) {
  return (
    <div className="hoBlank">
      <Icon />
      <strong>{title}</strong>
      {detail && <span>{detail}</span>}
    </div>
  )
}

export function HandoffDialog({ s, close, request, onImport, toast, initialTrace }) {
  const dialog = useRef(null)
  const editor = useRef(null)
  const lock = useRef(false)
  const editRevision = useRef(0)
  const [history, setHistory] = useState(!!initialTrace)
  const [source, setSource] = useState('all')
  const [query, setQuery] = useState('')
  const [list, setList] = useState({ items: [] })
  const [current, setCurrent] = useState(null)
  const [inList, setInList] = useState(false)
  const [text, setText] = useState('')
  const [selection, setSelection] = useState(false)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [manualCopy, setManualCopy] = useState('')
  const [recording, setRecording] = useState(s.bridge?.recording === true)
  const latest = s.turns?.at(-1)
  const ready = !pending && !s.workspace?.picking
  const busy = !!s.busy || !!s.write
  const canSave = ready && !busy && latest?.id && ['done', 'failed', 'stopped'].includes(latest.state)
  const valid = !!text.trim() && text.length <= limit
  const visible = list.items.filter((item) =>
    [item.title, item.label, sources[item.source], modes[item.mode]]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const showing = !!current && !inList
  const mobilePreview = showing ? ' hoShowing' : ''

  useEffect(() => {
    const node = dialog.current
    node.showModal()
    // Only initiate discovery after an explicit open. Don't rescan on every
    // new status frame or fetch a conversation until the user picks a row.
    let live = true
    queueMicrotask(() => {
      if (!live) return
      if (initialTrace) {
        run('history', async () => {
          preview({ ...initialTrace, source: 'ty', body: initialTrace.markdown })
          setList(await request('history', {}))
        })
      } else load(false, 'all')
    })
    return () => {
      live = false
      node.close()
    }
  }, [])
  useEffect(() => setRecording(s.bridge?.recording === true), [s.bridge?.recording])

  function reset() {
    setError('')
    setNotice('')
    setManualCopy('')
  }
  async function run(action, work) {
    if (lock.current) return
    lock.current = true
    setPending(action)
    reset()
    try {
      await work()
    } catch (err) {
      setError(err?.message || '交接操作未完成，请重试。')
    } finally {
      setPending('')
      lock.current = false
    }
  }
  function edit(value) {
    editRevision.current++
    setSelection(false)
    setText(value)
    reset()
  }
  function preview(item) {
    setInList(false)
    setCurrent(item)
    edit(item?.body || '')
  }
  function load(traces = history, filter = source) {
    const action = traces ? 'history' : 'list'
    return run(action, async () => {
      setHistory(traces)
      setSource(filter)
      setList({ items: [] })
      setQuery('')
      preview(null)
      const data = await request(action, traces ? {} : { source: filter })
      setList(data)
    })
  }
  function openItem(row) {
    // Reselecting the active item must not silently restore deleted text.
    // The explicit restore button is the only reset for this selection.
    if (row.id === current?.id) return setInList(false)
    const action = history ? 'trace' : 'read'
    return run(action, async () => {
      preview(null)
      const data = await request(action, { id: row.id })
      if (data.id !== row.id || (!history && row.source !== data.source))
        throw Error('记录已变化，请刷新列表。')
      const body = history ? data.markdown : transcript(data)
      if (!body) throw Error('这条记录没有可读取的正文。')
      preview({ ...row, ...data, source: history ? 'ty' : data.source, body })
    })
  }
  function save() {
    if (!canSave) return
    return run('save', async () => {
      const result = await request('save', { turnId: latest.id })
      if (!result.markdown) throw Error('未收到交接单，请刷新列表。')
      const item = {
        ...result,
        started: latest.started,
        ended: latest.ended,
        state: latest.state,
        mode: latest.mode,
      }
      setList((old) => ({
        ...old,
        items: [item, ...old.items.filter((existing) => existing.id !== item.id)],
      }))
      setQuery('')
      preview({ ...item, source: 'ty', body: result.markdown })
      setNotice('上轮交接单已保存在本机。')
    })
  }
  function toggle() {
    return run('record', async () => {
      const state = await request('record', { enabled: !recording })
      setRecording(state.recording === true)
      setNotice(state.recording ? '已开启。后续任务结束后会保存交接单。' : '已关闭。现有交接单保留在本机。')
    })
  }
  function copy(key, value) {
    const revision = editRevision.current
    return run(key, async () => {
      try {
        await navigator.clipboard.writeText(value)
        // Permission prompts can resolve after the user has redacted text.
        // Never claim the current draft was copied or copy again automatically.
        if (revision !== editRevision.current) {
          setError('剪贴板收到的是编辑前的内容。请重新复制当前 Markdown。')
          return
        }
        setNotice(
          key === 'prompt'
            ? '已复制提示词，可粘贴到本机 Codex 或 Claude Code。'
            : '已复制当前 Markdown 文本。',
        )
      } catch {
        if (revision !== editRevision.current) {
          setError('选段已更新，未复制。请重新复制当前 Markdown。')
          return
        }
        setManualCopy(value)
        setNotice('浏览器未允许自动复制，请从下方手动复制。')
      }
    })
  }
  function useExcerpt() {
    if (!showing || !ready || !valid || busy) return
    try {
      const added = onImport({
        id: current.id,
        source: current.source,
        label: current.source === 'ty' ? 'ty 蜂群交接' : current.label || sources[current.source],
        text: text.trim(),
      })
      if (added === false) throw Error('未加入草稿，请先检查已有引用。')
      close()
      toast?.('已把引用加入草稿，确认任务后再发送。')
    } catch (err) {
      setError(err?.message || '未加入草稿，请重试。')
    }
  }
  function keepSelection() {
    const field = editor.current
    if (!field) return
    // The textarea normalizes CRLF to LF. Its selection offsets belong to that value.
    const snippet = field.value.slice(field.selectionStart, field.selectionEnd)
    if (snippet) edit(snippet.toWellFormed())
  }
  const mustWait = pending === 'save' || pending === 'record'
  const leave = () => {
    if (!mustWait) close()
  }
  const empty = history ? '交接记录' : '对话'
  const header = history ? '蜂群交接' : '接续对话'
  return (
    <dialog
      ref={dialog}
      className={'tyHandoff' + mobilePreview}
      aria-labelledby="hoTitle"
      onCancel={(e) => {
        e.preventDefault()
        leave()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) leave()
      }}
    >
      <div className="hoShell">
        <header className="hoLine hoTop">
          <span className="hoBadge">
            <ArrowRightLeft />
          </span>
          <h2 id="hoTitle">跨 Agent 交接</h2>
          <span className="hoProject" title={s.workspace?.path}>
            <FolderOpen />
            <span>{s.project || s.workspace?.name}</span>
          </span>
          <button data-handoff-action="close" aria-label="关闭交接面板" disabled={mustWait} onClick={leave}>
            <X />
          </button>
        </header>
        <nav className="hoLine hoTabs" aria-label="交接方式">
          <button
            data-handoff-tab="sessions"
            aria-pressed={!history}
            disabled={!ready}
            onClick={() => history && load(false, source)}
          >
            <MessagesSquare />
            接续对话
          </button>
          <button
            data-handoff-tab="history"
            aria-pressed={history}
            disabled={!ready}
            onClick={() => !history && load(true)}
          >
            <History />
            蜂群交接
          </button>
        </nav>
        <div className="hoLine hoControls">
          <button
            data-handoff-action="record"
            role="switch"
            aria-checked={recording}
            disabled={!ready || busy}
            onClick={toggle}
          >
            <i />
            自动留痕
          </button>
          <p>
            {recording
              ? '已开启，每轮结束后在本机保存各角色的工作摘要和结果。'
              : '已关闭。需要交接时，可在「蜂群交接」手动保存上轮。'}
          </p>
          {history && (
            <button data-handoff-action="save" className="hoOutline" disabled={!canSave} onClick={save}>
              <Save />
              保存上轮
            </button>
          )}
        </div>
        <div className="hoGrid">
          <section className="hoList" aria-label={empty + '列表'}>
            {!history && (
              <div className="hoLine hoFilters">
                {['all', 'codex', 'claude'].map((id) => (
                  <button
                    key={id}
                    data-handoff-source={id}
                    disabled={!ready}
                    aria-pressed={source === id}
                    onClick={() => source !== id && load(false, id)}
                  >
                    {id !== 'all' && <Logo id={id} size={15} />}
                    {sources[id]}
                  </button>
                ))}
              </div>
            )}
            <div className="hoLine hoSearch">
              <Search />
              <input
                value={query}
                aria-label={'搜索' + empty}
                type="search"
                autoComplete="off"
                spellCheck={false}
                placeholder={'搜索' + empty}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button
                data-handoff-action="refresh"
                title="刷新列表"
                aria-label="刷新列表"
                disabled={!ready}
                onClick={() => load()}
              >
                <RefreshCw />
              </button>
            </div>
            {list.truncated && <small>仅列出最近的部分记录。</small>}
            <div className="hoItems">
              {pending === 'list' || pending === 'history' ? (
                <Blank icon={RefreshCw} title="正在读取本机列表…" />
              ) : visible.length === 0 ? (
                <Blank
                  icon={history ? History : MessagesSquare}
                  title={query ? '没有匹配的记录' : '暂无' + empty}
                  detail={
                    query
                      ? '换一个关键词试试。'
                      : history
                        ? '可手动保存已结束的一轮任务。'
                        : '请确认当前项目与原会话的工作目录相同。'
                  }
                />
              ) : (
                visible.map((item) => (
                  <button
                    key={item.id}
                    data-handoff-item={item.id}
                    aria-pressed={current?.id === item.id}
                    disabled={!ready}
                    onClick={() => openItem(item)}
                  >
                    <span className="hoLine hoOrigin">
                      {history ? <FileText /> : <Logo id={item.source} size={16} />}
                      <b>{history ? modes[item.mode] || 'ty' : sources[item.source]}</b>
                      <time>{timeOf(item.updatedAt || item.ended || item.started)}</time>
                    </span>
                    <strong dir="auto">{titleOf(item)}</strong>
                    {history ? (
                      <small>{summary(item)}</small>
                    ) : (
                      item.label && item.label !== sources[item.source] && <small>{item.label}</small>
                    )}
                  </button>
                ))
              )}
            </div>
          </section>
          <section className="hoDetail" aria-label={header + '预览'}>
            {showing ? (
              <>
                <div className="hoLine hoDetailTop">
                  <button
                    className="hoBack"
                    data-handoff-action="back"
                    aria-label="返回列表"
                    disabled={!ready}
                    onClick={() => {
                      // Going back on mobile only changes panes; retain this draft until selection changes.
                      setInList(true)
                      setSelection(false)
                      reset()
                    }}
                  >
                    <ArrowLeft />
                  </button>
                  <strong dir="auto" title={titleOf(current)}>
                    {titleOf(current)}
                  </strong>
                  <span>{sources[current.source]}</span>
                </div>
                <div className="hoLine hoTools">
                  <span>{history ? summary(current) : current.messages.length + ' 条消息'}</span>
                  <button disabled={!selection} onClick={keepSelection}>
                    <Scissors />
                    仅留选中
                  </button>
                  <button disabled={current.body === text} onClick={() => edit(current.body)}>
                    <Undo2 />
                    还原
                  </button>
                </div>
                <textarea
                  data-handoff-text
                  aria-label="编辑交接选段"
                  ref={editor}
                  autoComplete="off"
                  spellCheck={false}
                  value={text}
                  onChange={(e) => edit(e.target.value)}
                  onSelect={(e) => setSelection(e.target.selectionStart !== e.target.selectionEnd)}
                />
                <div className="hoLine hoCount">
                  <span>{current.truncated ? '原对话过长，已截取可用内容。' : '仅编辑本次引用。'}</span>
                  <span className={text.length > limit ? 'hoOver' : ''}>{lengthOf(text)} / 12,000</span>
                </div>
                {text.length > limit && (
                  <button
                    className="hoOutline"
                    onClick={() => edit(text.slice(-limit).replace(/^[\udc00-\udfff]/, ''))}
                  >
                    仅保留最后 12,000 字符
                  </button>
                )}
                {history && (
                  <div className="hoLine hoCopies">
                    <button
                      className="hoOutline"
                      data-handoff-action="copy"
                      disabled={!ready || !text.trim()}
                      onClick={() => copy('copy', text)}
                    >
                      <Copy />
                      复制当前 Markdown
                    </button>
                    <button
                      className="hoOutline"
                      data-handoff-action="prompt"
                      disabled={!ready || !current.prompt || current.body !== text}
                      onClick={() => current.body === text && copy('prompt', current.prompt)}
                    >
                      <FileText />
                      复制原件读取提示词
                    </button>
                    <small>
                      {current.body === text
                        ? '读取提示词指向本机已保存的原件。启用只读 MCP 后，客户端可读取当前项目的其他交接单。'
                        : '已编辑。请复制当前 Markdown。读取提示词仍会指向未删改的原件，已停用。'}
                    </small>
                  </div>
                )}
                {manualCopy && (
                  <textarea
                    className="hoManual"
                    aria-label="手动复制"
                    readOnly
                    spellCheck={false}
                    value={manualCopy}
                    onFocus={(e) => e.target.select()}
                    onClick={(e) => e.currentTarget.select()}
                  />
                )}
              </>
            ) : (
              <Blank
                icon={history ? FileText : MessagesSquare}
                title={pending === 'read' || pending === 'trace' ? '正在准备预览…' : '选择一条' + empty}
                detail={
                  history
                    ? '查看角色分工和工作结果，复制交接单给 Codex 或 Claude Code。'
                    : '确认要引用的内容后，再带入 ty 的下一轮工作。'
                }
              />
            )}
          </section>
        </div>
        {(error || (history && s.bridge?.error)) && (
          <p className="hoError" role="alert">
            {error || s.bridge.error}
          </p>
        )}
        {notice && (
          <p role="status" className="hoLine hoNotice">
            <Check />
            {notice}
          </p>
        )}
        <footer className="hoLine hoBottom">
          <LockKeyhole />
          <p>
            {busy
              ? '请等待当前任务或授权结束。'
              : '仅查看当前项目，不修改原记录。请删去隐私和密钥。选段先进入草稿，发送后与本轮参与模型共享。'}
          </p>
          <button
            className="hoPrimary"
            data-handoff-action="import"
            disabled={!ready || busy || !showing || !valid}
            onClick={useExcerpt}
          >
            带入下一轮 <ArrowRight />
          </button>
        </footer>
      </div>
    </dialog>
  )
}
