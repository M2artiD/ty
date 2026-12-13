// @failureMode fail-closed
import React, { useEffect, useRef, useState } from 'react'
import { FileArchive, FileImage, FileText, LoaderCircle, Paperclip, X } from 'lucide-react'
import './attachments.css'

const imageTypes = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
const allowed = new Set(
  'pdf zip jpg jpeg png webp txt md markdown csv tsv json jsonl yaml yml toml xml html htm css scss less js jsx ts tsx mjs cjs vue svelte py ipynb java kt go rs rb php c cc cpp h hpp cs swift sql sh bash ps1 bat cmd r lua tex log ini conf cfg diff patch rst svg'.split(
    ' ',
  ),
)
const accept = [...allowed].map((ext) => '.' + ext).join(',')
const MIB = 1024 * 1024
const defaultPrompt = '请阅读并总结附件。'

function sizeText(bytes) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < MIB) return Math.ceil(bytes / 1024) + ' KiB'
  return (bytes / MIB).toFixed(1) + ' MiB'
}

function validate(file) {
  const { name, size } = file
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : ''
  const checked = name.normalize('NFKC')
  if (
    !checked ||
    checked.length > 180 ||
    /[\\/:*?"<>|\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]|^\.|[. ]$/.test(checked)
  )
    throw Error('请使用普通文件名，最多 180 个字符。')
  if (
    /credential|secret|auth\.json|cookie|token.*\.json|id_(?:rsa|ed25519|dsa|ecdsa)|accounts\.json|\.(?:pem|key|pfx|p12|jks|kdbx)\b/i.test(
      checked,
    )
  )
    throw Error('为保护账号，不能添加可能含凭据的文件。')
  if (!allowed.has(ext) && !/^(?:README|LICENSE|Dockerfile|Makefile)$/i.test(name))
    throw Error('支持 PDF、ZIP、JPG、PNG、WebP、UTF-8 文本和常见代码文件。')
  if (!size || size > 16 * MIB) throw Error('不能添加空文件，单个附件最多 16 MiB。')
  return {
    file,
    id: crypto.randomUUID(),
    name,
    size,
    ext,
    kind: imageTypes[ext] ? 'image' : ext === 'zip' ? 'archive' : ext === 'pdf' ? 'pdf' : 'text',
  }
}

// Only retain local File references with this workspace's unsent draft.
// Encoding happens inside the authenticated send lock, never at selection time.
export function useFileDraft(drafts, key) {
  const [items, setItems] = useState(() => drafts.get(key)?.files || [])
  const [error, setError] = useState('')
  useEffect(() => {
    const preventNavigation = (e) => {
      if (draggingFiles(e)) e.preventDefault()
    }
    window.addEventListener('dragover', preventNavigation)
    window.addEventListener('drop', preventNavigation)
    return () => {
      window.removeEventListener('dragover', preventNavigation)
      window.removeEventListener('drop', preventNavigation)
    }
  }, [])
  const replace = (files) => {
    drafts.set(key, { ...drafts.get(key), files })
    setItems(files)
    setError('')
  }
  const add = (files) => {
    if (!files.length) return
    try {
      if (items.length + files.length > 6) throw Error('每轮最多添加 6 个附件。')
      const next = [...items, ...Array.from(files, validate)]
      if (next.reduce((sum, f) => sum + f.size, 0) > 24 * MIB) throw Error('本轮附件总量不能超过 24 MiB。')
      replace(next)
    } catch (e) {
      setError(e.message)
    }
  }
  return {
    items,
    error,
    setError,
    add,
    remove: (id) => replace(items.filter((f) => f.id !== id)),
    clear: () => replace([]),
  }
}

export function messageWithFiles(text, files) {
  const line = text.trim()
  if (!files.length) return line
  if (!line) return defaultPrompt
  if (/^(?:\/(?:meeting|swarm|single|parallel)(?:\s+|$))?(?:@[\w\p{Script=Han}-]+)?$/u.test(line))
    return line + ' ' + defaultPrompt
  return line
}

export async function encodeFiles(items) {
  const out = []
  for (const { file, name } of items) {
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      const fail = () => reject(Error('无法读取附件，请检查文件并重新选择。'))
      reader.onabort = reader.onerror = fail
      reader.onload = () => {
        const payload = reader.result.split(',')[1]
        if (!payload) return fail()
        resolve(payload)
      }
      reader.readAsDataURL(file.slice(0, file.size, 'application/octet-stream'))
    })
    out.push({ name, data })
  }
  return out
}

const draggingFiles = (e) => Array.from(e.dataTransfer.types).includes('Files')

export function useFileArea(draft, disabled) {
  const [hover, setHover] = useState(false)
  const receive = (files) => {
    if (disabled) return draft.setError('暂时无法添加附件，请等当前操作结束。')
    draft.add(files)
  }
  return {
    'data-files-hover': hover || undefined,
    onDragOver(e) {
      if (!draggingFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
      setHover(!disabled)
    },
    onDragLeave(e) {
      if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setHover(false)
    },
    onDrop(e) {
      setHover(false)
      if (!draggingFiles(e) && !e.dataTransfer.files.length) return
      e.preventDefault()
      receive(e.dataTransfer.files)
    },
    onPaste(e) {
      if (!e.clipboardData.files?.length) return
      e.preventDefault()
      receive(e.clipboardData.files)
    },
  }
}

export function AttachButton({ scope, disabled, draft, onAdded }) {
  const input = useRef(null)
  const compact = scope === 'composer'
  return (
    <>
      <button
        className={(compact ? 'trayIcon ' : '') + 'tyAttachButton'}
        type="button"
        disabled={disabled}
        aria-label={compact ? '添加附件' : scope === 'meeting' ? '添加会议附件' : '附件'}
        title="添加附件 · PDF、ZIP、JPG、PNG、WebP、文本或代码 · 单个最多 16 MiB，合计 24 MiB"
        onClick={() => input.current.click()}
      >
        <Paperclip />
        {!compact && (scope === 'meeting' ? '添加附件' : '附件')}
      </button>
      <input
        ref={input}
        hidden
        type="file"
        multiple
        accept={accept}
        data-attachment-input={scope}
        disabled={disabled}
        onChange={(e) => {
          if (e.target.files.length) {
            draft.add(e.target.files)
            onAdded?.()
          }
          e.target.value = ''
        }}
      />
    </>
  )
}

function FileIcon({ item }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (item.kind !== 'image' || !item.file) return
    const src = URL.createObjectURL(item.file.slice(0, item.size, imageTypes[item.ext]))
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [item])
  const Icon = item.kind === 'archive' ? FileArchive : item.kind === 'image' ? FileImage : FileText
  return (
    <span className={'tyFileIcon tyFile-' + item.kind} aria-hidden="true">
      {url && !failed ? <img src={url} alt="" onError={() => setFailed(true)} /> : <Icon />}
    </span>
  )
}

function FileCard({ item, onRemove, disabled }) {
  return (
    <div className="tyFileCard" data-file-name={item.name}>
      <FileIcon item={item} />
      <span className="tyFileDesc">
        <b title={item.name} dir="auto">
          {item.name}
        </b>
        <span>
          {sizeText(item.size)}
          {item.summary ? ' · ' + item.summary : item.ext ? ' · ' + item.ext.toUpperCase() : ''}
        </span>
      </span>
      {onRemove && (
        <button
          type="button"
          data-remove-file={item.name}
          aria-label={'移除 ' + item.name}
          title="移除附件"
          disabled={disabled}
          onClick={() => onRemove(item.id)}
        >
          <X />
        </button>
      )}
    </div>
  )
}

export function PendingFiles({ scope, draft, disabled, loading }) {
  const { items, error, remove, setError } = draft
  if (!items.length && !error) return null
  return (
    <div className="tyFiles" data-file-scope={scope} aria-live="polite">
      {items.length > 0 && (
        <>
          <div className="tyFileStrip">
            {items.map((item) => (
              <FileCard key={item.id} item={item} onRemove={remove} disabled={disabled} />
            ))}
          </div>
          <div className="tyFileInfo">
            <span>
              {items.length}/6 · {sizeText(items.reduce((n, item) => n + item.size, 0))} / 24 MiB
            </span>
            {loading ? (
              <span className="tyFileLoading">
                <LoaderCircle />
                正在处理附件…
              </span>
            ) : (
              <span>
                {scope === 'note'
                  ? '发送给所选成员和纪要员，从下一阶段生效。'
                  : '发送时与本轮成员共享，PDF 和 ZIP 限量解析。'}
              </span>
            )}
          </div>
        </>
      )}
      {error && (
        <div className="tyFileError" role="alert">
          {error}
          <button type="button" aria-label="关闭附件提示" onClick={() => setError('')}>
            <X />
          </button>
        </div>
      )}
    </div>
  )
}

export function SentFiles({ items }) {
  if (!items?.length) return null
  return (
    <div className="tySentFiles" aria-label="已发送附件">
      {items.map((item, i) => (
        <FileCard key={i} item={item} />
      ))}
    </div>
  )
}
