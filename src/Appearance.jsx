// @failureMode fail-closed
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Image, ImagePlus, UserRound, RotateCcw, Check, Camera, HardDrive } from 'lucide-react'
import { roleId, roles, graph } from '../workflow.mjs'
import './appearance.css'

const defaults = { theme: 'library', dim: 72, images: {} }
const choices = [
  ['library', '书房'],
  ['night', '星夜'],
  ['sea', '青岚'],
  ['black', '纯黑'],
]
const types = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const ctx = createContext(null)
export const useAppearance = () => useContext(ctx)

async function api(token, key, options = {}) {
  const url = '/api/appearance' + (key ? '?key=' + encodeURIComponent(key) : '')
  const response = await fetch(url, {
    ...options,
    headers: { ...options.headers, 'x-ty-gui': token },
    cache: 'no-store',
  })
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}))
    throw Error(failure.error || '外观设置不可用')
  }
  if (key && !options.method) return response.blob()
  return response.json()
}

export function AppearanceProvider({ token, children, toast }) {
  const [prefs, setPrefs] = useState(defaults)
  const [loaded, setLoaded] = useState(false)
  const [editor, setEditor] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(null)
  const serial = useRef(0)
  const lock = useRef(false)
  const pool = useRef(new Map())
  const refresh = useCallback(async () => {
    if (lock.current) return
    const id = ++serial.current
    try {
      const fresh = await api(token)
      if (serial.current === id) {
        setPrefs(fresh)
        setLoaded(true)
        setError('')
      }
    } catch {
      if (serial.current === id) {
        setError('无法读取外观设置。如从旧版升级，请重新打开桌面 ty GUI。')
        setLoaded(true)
      }
    }
  }, [token])
  useEffect(() => {
    refresh()
    const focus = () => {
      if (!editor) refresh()
    }
    addEventListener('focus', focus)
    return () => removeEventListener('focus', focus)
  }, [refresh, !!editor])
  async function write(key, options) {
    if (lock.current) return false
    lock.current = true
    ++serial.current
    setSaving(true)
    setError('')
    try {
      const fresh = await api(token, key, options)
      setPrefs(fresh)
      setPreview(null)
      return true
    } catch (e) {
      setError(e.message)
      return false
    } finally {
      lock.current = false
      setSaving(false)
    }
  }
  const configure = (theme, dim) =>
    write(null, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ theme, dim }),
    })
  const reset = (key) => write(key, { method: 'DELETE' })
  async function upload(key, file) {
    if (!file || lock.current) return
    const max = key === 'wallpaper' ? 24 : 4
    if (!types.includes(file.type) || !file.size || file.size > max * 1024 * 1024) {
      setError('请选择不超过 ' + max + ' MiB 的 PNG、JPG、WebP 或 GIF 图片。')
      return
    }
    // Decode in the browser before replacing a working image; never submit the
    // filename, project, prompt or an arbitrary client-supplied filesystem path.
    const url = URL.createObjectURL(file)
    try {
      const img = document.createElement('img')
      img.src = url
      await img.decode()
      if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > 60000000)
        throw Error()
    } catch {
      setError('图片无法解码或像素过大，已保留原图。')
      return
    } finally {
      URL.revokeObjectURL(url)
    }
    return write(key, { method: 'PUT', body: file, headers: { 'content-type': file.type } })
  }
  function open(key = 'wallpaper') {
    setEditor(key)
    setError('')
  }
  function close() {
    if (lock.current) return
    setPreview(null)
    setEditor(null)
  }
  const asset = useCallback(
    (key, version, accept) => {
      const ref = key + ':' + version
      let item = pool.current.get(ref)
      if (!item) {
        item = { readers: new Set(), url: null }
        pool.current.set(ref, item)
        api(token, key)
          .then((blob) => {
            if (!item.readers.size) return
            item.url = URL.createObjectURL(blob)
            for (const fn of item.readers) fn(item.url)
          })
          .catch(() => {
            if (item.readers.size) toast('图片无法读取，请重新选择')
          })
      }
      item.readers.add(accept)
      if (item.url) accept(item.url)
      return () => {
        item.readers.delete(accept)
        if (item.readers.size === 0) {
          if (item.url) URL.revokeObjectURL(item.url)
          pool.current.delete(ref)
        }
      }
    },
    [token],
  )
  return (
    <ctx.Provider
      value={{
        prefs,
        loaded,
        editor,
        saving,
        error,
        preview,
        setPreview,
        open,
        close,
        upload,
        reset,
        configure,
        asset,
      }}
    >
      {children}
    </ctx.Provider>
  )
}

export function usePicture(key) {
  const { prefs, asset } = useAppearance()
  const version = prefs.images[key]
  const [value, setValue] = useState(null)
  useEffect(() => {
    if (!version) return
    return asset(key, version, (url) => setValue({ key, version, url }))
  }, [asset, key, version])
  return version && value?.key === key && value.version === version ? value.url : null
}

const roleKey = (id) => (id ? 'role:' + roleId(id.replace(/^pick_/, '')) : '')
export function portraitSource(images, role, provider) {
  const keys = [roleKey(role), 'avatar:' + provider, 'avatar:' + provider.split('-')[0]]
  return keys.find((k) => k && images[k])
}

export function Faces({ n, role, children, interactive }) {
  const { prefs, open } = useAppearance()
  const selected = portraitSource(prefs.images, role, n.provider)
  const url = usePicture(selected)
  const label = role ? roles[roleId(role.replace(/^pick_/, ''))]?.name : n.provider
  const portrait = React.cloneElement(children, {
    style: url
      ? { backgroundImage: 'url("' + url + '")', backgroundPosition: 'center', backgroundSize: 'cover' }
      : undefined,
    'data-custom': url ? 'yes' : undefined,
  })
  if (!interactive) return portrait
  return (
    <button
      type="button"
      aria-label={'更换' + label + '头像'}
      title="点击更换头像"
      className="faceButton"
      onClick={() => open(roleKey(role) || 'avatar:' + n.provider)}
    >
      {portrait}
    </button>
  )
}

export function UserPicture() {
  const { open } = useAppearance()
  const url = usePicture('role:user')
  return url ? (
    <button
      type="button"
      className="faceButton personal"
      title="更换我的头像"
      onClick={() => open('role:user')}
    >
      <img src={url} alt="我的头像" />
    </button>
  ) : null
}

function CameraButton({ name, upload, disabled }) {
  return (
    <label className="uploadButton" aria-disabled={disabled}>
      <ImagePlus />
      {name}
      <input
        aria-label={name}
        hidden
        type="file"
        accept={types.join(',')}
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files[0]
          e.target.value = ''
          if (file) upload(file)
        }}
      />
    </label>
  )
}

function AvatarSettings({ s, target, setTarget, Portrait }) {
  const { prefs, upload, reset, saving } = useAppearance()
  const account = target.startsWith('avatar:')
  const id = target.slice(target.indexOf(':') + 1)
  const provider = account ? id : s.config[id]?.provider
  const keys = [...new Set([...graph(s.mode, s.extra, s.brief).flat(), ...Object.keys(roles)])]
  const names = {
    single: '单独对话 · 助手',
    plan: '规划师 / 主持人',
    build: '执行者 / 助手 A',
    review: '审查员 / 助手 B',
    extra: '探索者 / 助手 C',
    final: '整合者 / 纪要员',
  }
  const accounts = new Map(s.providers.map((p) => [p.id, p.name]))
  for (const key of Object.keys(prefs.images))
    if (key.startsWith('avatar:') && !accounts.has(key.slice(7))) accounts.set(key.slice(7), key.slice(7))
  const inherited = provider && portraitSource(prefs.images, account ? null : id, provider)
  const url = usePicture(provider ? inherited : target)
  const own = !!prefs.images[target]
  return (
    <>
      <label className="targetSelect">
        设置对象
        <select
          value={target}
          aria-label="头像对象"
          disabled={saving}
          onChange={(e) => setTarget(e.target.value)}
        >
          <option value="role:user">我自己</option>
          <optgroup label="按角色设置">
            {keys.map((k) => (
              <option key={k} value={'role:' + k}>
                {names[k]}
              </option>
            ))}
          </optgroup>
          <optgroup label="按模型服务或账号设置">
            {[...accounts].map(([key, name]) => (
              <option key={key} value={'avatar:' + key}>
                {name} · @{key}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <div className="avatarEditor">
        <div className="faceSample">
          {url ? (
            <img src={url} alt="头像预览" />
          ) : provider ? (
            <Portrait n={{ provider }} preview />
          ) : (
            <UserRound />
          )}
        </div>
        <div>
          <b>{own ? '已自定义头像' : url ? '沿用账号或服务头像' : '使用默认头像'}</b>
          <p>图片居中显示，建议选择方图，最多 4 MiB。</p>
          <div className="imageActions">
            <CameraButton name="更换头像" upload={(file) => upload(target, file)} disabled={saving} />
            {own && (
              <button type="button" disabled={saving} className="revert" onClick={() => reset(target)}>
                <RotateCcw />
                恢复默认
              </button>
            )}
          </div>
        </div>
      </div>
      <p className="appearanceHelp">
        角色头像优先于账号头像，账号头像优先于服务头像。同一个模型也可以为不同角色分别设置。
      </p>
    </>
  )
}

export function AppearanceSettings({ s, Modal, Portrait }) {
  const { loaded, editor, close, prefs, saving, error, preview, setPreview, upload, reset, configure } =
    useAppearance()
  const [tab, select] = useState(editor === 'wallpaper' ? 'wall' : 'avatar')
  const [target, setTarget] = useState(editor === 'wallpaper' ? 'role:user' : editor)
  const wall = usePicture('wallpaper')
  const dim = preview ?? prefs.dim
  const list = [...choices, ...(wall ? [['photo', '自选']] : [])]
  const disabled = saving || !loaded
  async function persist() {
    if (preview !== null && preview !== prefs.dim) return configure(prefs.theme, preview)
    return true
  }
  return (
    <Modal title="外观与背景" close={close}>
      <div className="appearanceSettings">
        <div className="tabs">
          <button type="button" aria-pressed={tab === 'wall'} onClick={() => select('wall')}>
            <Image />
            背景
          </button>
          <button
            type="button"
            aria-pressed={tab === 'avatar'}
            onClick={async () => {
              if (await persist()) select('avatar')
            }}
          >
            <Camera />
            头像
          </button>
        </div>
        {tab === 'wall' ? (
          <>
            <div className="swatches">
              {list.map(([code, name]) => (
                <button
                  key={code}
                  disabled={disabled}
                  aria-pressed={prefs.theme === code}
                  onClick={() => configure(code, code === 'library' ? 72 : code === 'photo' ? 62 : 34)}
                >
                  <i
                    className={code}
                    style={code === 'photo' ? { backgroundImage: 'url("' + wall + '")' } : undefined}
                  />
                  {name}
                </button>
              ))}
            </div>
            <div className="imageActions">
              <CameraButton
                name="选择本机图片"
                upload={(file) => upload('wallpaper', file)}
                disabled={disabled}
              />
              {prefs.images.wallpaper && (
                <button
                  type="button"
                  className="revert"
                  disabled={disabled}
                  onClick={() => reset('wallpaper')}
                >
                  <RotateCcw />
                  移除自选图
                </button>
              )}
            </div>
            <label className="shadeInput">
              背景暗度 <b>{dim}%</b>
              <input
                aria-label="背景暗度"
                type="range"
                min="10"
                max="90"
                value={dim}
                disabled={disabled}
                onChange={(e) => setPreview(+e.target.value)}
              />
            </label>
            <p>支持 PNG、JPG、WebP 和 GIF。背景最多 24 MiB。选择图片后自动保存，调好暗度后点「完成」。</p>
          </>
        ) : (
          <AvatarSettings {...{ s, target, setTarget, Portrait }} />
        )}
        {error && (
          <p role="alert" className="warning">
            {error}
          </p>
        )}
        <div className="saveAppearance">
          <small>
            <HardDrive /> {saving ? '正在保存…' : '仅保存到本机，不发给模型'}
          </small>
          <button
            className="main"
            disabled={disabled}
            onClick={async () => {
              if (await persist()) close()
            }}
          >
            <Check />
            完成
          </button>
        </div>
      </div>
    </Modal>
  )
}
