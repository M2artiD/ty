// @failureMode fail-closed
import React, { useEffect, useRef, useState } from 'react'
import { ChevronRight, Folder, FolderOpen, FolderPlus, History, Terminal, X } from 'lucide-react'
import './workspace-picker.css'

function FolderInfo({ item }) {
  return (
    <span className="wpInfo">
      <strong>{item.name}</strong>
      <span className="wpPath">{item.path}</span>
    </span>
  )
}

export function WorkspacePicker({ workspace, close, onAction }) {
  const dialog = useRef(null)
  const lock = useRef(false)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [path, setPath] = useState('')
  const windows = workspace.platform === 'win32'
  const recent = workspace.items.filter((item) => item.id !== workspace.id)
  const working = !!pending || workspace.picking
  const blocked = working || workspace.busy

  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])

  async function run(action, payload = {}) {
    if (lock.current || working || (workspace.busy && action !== 'external')) return
    lock.current = true
    setPending(action)
    setError('')
    try {
      const result = await onAction(action, payload)
      if (!result?.cancelled) close()
    } catch (err) {
      setError(err?.message || '工作区操作失败，请重试')
    } finally {
      lock.current = false
      setPending('')
    }
  }

  function submit(event) {
    event.preventDefault()
    if (creating && name.trim()) run('create', { name })
    if (!creating && path.trim()) run('open', { path: path.trim() })
  }

  return (
    <dialog
      ref={dialog}
      className="workspacePicker"
      aria-labelledby="wpTitle"
      onCancel={(event) => {
        event.preventDefault()
        if (!lock.current) close()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !lock.current) close()
      }}
    >
      <div className="wpBody">
        <div className="wpRow">
          <h2 id="wpTitle">工作区</h2>
          <button
            data-workspace-action="close"
            aria-label="关闭工作区窗口"
            disabled={!!pending}
            onClick={close}
          >
            <X />
          </button>
        </div>
        <div className="wpCurrent">
          <div className="wpRow">
            <span className="wpIcon">
              <FolderOpen />
            </span>
            <FolderInfo item={workspace} />
          </div>
          <div className="wpRow wpTerminal">
            <span>在当前目录打开</span>
            <button
              data-workspace-action="powershell"
              disabled={working}
              onClick={() => run('external', { kind: 'powershell' })}
            >
              <Terminal /> {windows ? 'PowerShell' : '系统终端'}
            </button>
            {windows && (
              <button
                data-workspace-action="cmd"
                disabled={working}
                onClick={() => run('external', { kind: 'cmd' })}
              >
                CMD
              </button>
            )}
          </div>
        </div>
        <p>每个项目有独立的对话上下文。请只打开你信任的本机文件夹。</p>
        <div className="wpRow wpActions">
          <button
            className="wpPrimary"
            data-workspace-action="pick"
            disabled={blocked}
            onClick={() => run('pick')}
          >
            <FolderOpen /> 选择文件夹
          </button>
          <button
            data-workspace-action="new"
            disabled={blocked}
            aria-expanded={creating}
            onClick={() => {
              setError('')
              setCreating(!creating)
            }}
          >
            {creating ? <X /> : <FolderPlus />} {creating ? '取消新建' : '桌面新建'}
          </button>
        </div>
        <form className="wpRow wpForm" onSubmit={submit} onChange={() => setError('')}>
          {creating ? (
            <input
              key="name"
              name="name"
              aria-label="桌面文件夹名称"
              autoFocus
              autoComplete="off"
              disabled={blocked}
              placeholder="输入桌面文件夹名称"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          ) : (
            <input
              key="path"
              name="path"
              aria-label="文件夹路径"
              autoComplete="off"
              disabled={blocked}
              placeholder="绝对路径或相对当前目录的路径"
              value={path}
              onChange={(event) => setPath(event.target.value)}
            />
          )}
          <button
            type="submit"
            data-workspace-action={creating ? 'create' : 'open'}
            disabled={blocked || !(creating ? name : path).trim()}
          >
            {creating ? '确认创建并切换' : '打开'} <ChevronRight />
          </button>
        </form>
        {creating && name.trim() && <p className="wpPreview">新建位置 · 桌面 / {name}</p>}
        {blocked && (
          <p role="status">
            {pending === 'pick'
              ? '请在系统窗口中选择文件夹或取消。'
              : working
                ? '正在处理工作区操作…'
                : '任务运行中，完成或停止后可以切换工作区。'}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {recent.length > 0 && (
          <section className="wpRecent">
            <h3 className="wpRow">
              <History /> 最近打开
            </h3>
            {recent.map((item) => (
              <button
                key={item.id}
                data-workspace-action="switch"
                disabled={blocked}
                onClick={() => run('switch', { id: item.id })}
              >
                <Folder />
                <FolderInfo item={item} />
                {Number.isInteger(item.turns) && <span>{item.turns} 轮</span>}
                <ChevronRight />
              </button>
            ))}
          </section>
        )}
      </div>
    </dialog>
  )
}
