// @failureMode fail-closed
// Port-independent user preferences. Paths are derived only from fixed names
// and image digests; project files, URLs and upload names are never opened.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

const MiB = 1024 * 1024
const themes = new Set(['library', 'night', 'sea', 'black', 'photo'])
const maxManifest = 128 * 1024
const validKey = (k) =>
  typeof k === 'string' &&
  /^(?:wallpaper|role:(?:user|plan|build|review|extra|final|single)|avatar:[a-z0-9][a-zA-Z0-9_\p{Script=Han}-]{0,79})$/u.test(
    k,
  )
const sizeLimit = (k) => (k === 'wallpaper' ? 24 : 4)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const empty = () => ({ theme: 'library', dim: 72, images: {} })
const stat = (path) => lstatSync(path, { throwIfNoEntry: false })

function keyCheck(key) {
  if (!validKey(key)) throw Error('不支持的外观项目')
}
function themeCheck({ theme, dim, images }) {
  if (!themes.has(theme) || !Number.isInteger(dim) || dim < 10 || dim > 90)
    throw Error('主题无效，暗度须为 10–90 的整数')
  if (theme === 'photo' && !images.wallpaper) throw Error('请先选择背景图片')
}
function validateImage(bytes, maximum) {
  if (!Buffer.isBuffer(bytes)) throw Error('请上传图片文件')
  if (bytes.length > maximum * MiB) throw Error('图片不得超过 ' + maximum + ' MiB')
  const head = bytes.subarray(0, 12).toString('hex')
  if (
    bytes.length >= 45 &&
    head === '89504e470d0a1a0a0000000d' &&
    bytes.toString('latin1', 12, 16) === 'IHDR' &&
    bytes.toString('latin1', bytes.length - 8, bytes.length - 4) === 'IEND'
  )
    return 'image/png'
  if (bytes.length > 24 && /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6)) && bytes.at(-1) === 59)
    return 'image/gif'
  if (
    bytes.length > 24 &&
    head.startsWith('ffd8ff') &&
    bytes.readUInt16BE(bytes.length - 2) === 0xffd9 &&
    bytes.includes(Buffer.from([0xff, 0xda]))
  )
    return 'image/jpeg'
  if (
    bytes.length >= 25 &&
    head.startsWith('52494646') &&
    bytes.readUInt32LE(4) === bytes.length - 8 &&
    /^WEBPVP8[ LX]$/.test(bytes.toString('latin1', 8, 16))
  )
    return 'image/webp'
  throw Error('请使用完整的 PNG、JPEG、GIF 或 WebP 图片')
}
function checkFile(path, maximum) {
  const info = stat(path)
  if (info && (!info.isFile() || info.nlink !== 1 || info.size > maximum)) throw Error('外观文件异常，未读写')
  return info
}
function boundedRead(path, maximum) {
  const before = checkFile(path, maximum)
  if (!before) return null
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    const now = fstatSync(fd)
    if (
      !now.isFile() ||
      now.nlink !== 1 ||
      now.dev !== before.dev ||
      now.ino !== before.ino ||
      now.size !== before.size
    )
      throw Error('外观文件在读取期间已更改')
    const bytes = Buffer.alloc(now.size)
    let cursor = 0
    while (cursor < bytes.length) {
      const n = readSync(fd, bytes, cursor, bytes.length - cursor, cursor)
      if (!n) throw Error('外观文件不完整')
      cursor += n
    }
    return bytes
  } finally {
    closeSync(fd)
  }
}
function safe(fn) {
  return (...args) => {
    try {
      return fn(...args)
    } catch (e) {
      if (!e?.code && e instanceof Error && /^[\u4e00-\u9fff]/.test(e.message)) throw e
      throw Error('无法访问本机外观设置，请检查存储空间和权限')
    }
  }
}

export function createAppearanceStore(home = homedir()) {
  function directory(create) {
    let path = realpathSync.native(home)
    for (const name of ['.hiveflow', 'appearance']) {
      path = join(path, name)
      if (!stat(path)) {
        if (!create) return null
        try {
          mkdirSync(path, { mode: 0o700 })
        } catch (e) {
          if (e.code !== 'EEXIST') throw e
        }
      }
      if (!stat(path)?.isDirectory() || realpathSync.native(path) !== path)
        throw Error('外观目录不允许使用链接')
    }
    return path
  }
  function read() {
    const dir = directory(false)
    if (!dir) return empty()
    const bytes = boundedRead(join(dir, 'state.json'), maxManifest)
    if (!bytes) return empty()
    try {
      const parsed = JSON.parse(bytes.toString('utf8'))
      if (
        Object.keys(parsed).sort().join(',') !== 'dim,images,theme,version' ||
        parsed.version !== 1 ||
        !parsed.images ||
        typeof parsed.images !== 'object' ||
        Array.isArray(parsed.images)
      )
        throw Error()
      const { theme, dim, images } = parsed
      for (const [key, digest] of Object.entries(images)) {
        if (!validKey(key) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw Error()
      }
      themeCheck(parsed)
      return { theme, dim, images }
    } catch {
      throw Error('外观配置损坏，已保留原始文件')
    }
  }
  function get(key) {
    keyCheck(key)
    const digest = read().images[key]
    if (!digest) return null
    const bytes = boundedRead(join(directory(false), digest + '.image'), sizeLimit(key) * MiB)
    if (!bytes || sha(bytes) !== digest) throw Error('外观图片已缺失或损坏，请重新选择')
    return { mime: validateImage(bytes, sizeLimit(key)), bytes }
  }

  // One small manifest is the commit point. Keep readers on the old snapshot
  // until the new image has been completely written and flushed.
  function mutate(change, key, bytes) {
    const dir = directory(true)
    const lock = join(dir, 'writer.lock')
    try {
      writeFileSync(lock, 'ty', { flag: 'wx', mode: 0o600 })
    } catch (e) {
      if (e.code === 'EEXIST') throw Error('其他窗口正在保存外观，请稍后再试')
      throw e
    }
    try {
      const state = read()
      const old = key && state.images[key]
      change(state)
      themeCheck(state)
      const document = JSON.stringify({ version: 1, ...state })
      if (Buffer.byteLength(document) > maxManifest) throw Error('外观配置过大，请先重置不再使用的头像')
      function publish(name, content, limit) {
        const file = join(dir, name)
        const tmp = join(dir, randomUUID() + '.pending')
        writeFileSync(tmp, content, { flag: 'wx', mode: 0o600, flush: true })
        if (directory(false) !== dir) throw Error('外观目录已更改')
        checkFile(file, limit)
        renameSync(tmp, file)
      }
      if (bytes) publish(state.images[key] + '.image', bytes, sizeLimit(key) * MiB)
      publish('state.json', document, maxManifest)
      // Never remove an image shared with another slot, a hardlink, or a
      // foreign file whose bytes no longer match its original digest.
      if (old && !Object.values(state.images).includes(old)) {
        const file = join(dir, old + '.image')
        try {
          const data = boundedRead(file, sizeLimit(key) * MiB)
          if (data && sha(data) === old) unlinkSync(file)
        } catch {
          /* The new manifest is committed. Preserve any suspicious file. */
        }
      }
      return state
    } finally {
      if (directory(false) === dir && checkFile(lock, 2)) unlinkSync(lock)
    }
  }
  return {
    read: safe(read),
    get: safe(get),
    put: safe((key, mime, bytes) => {
      keyCheck(key)
      if (validateImage(bytes, sizeLimit(key)) !== mime) throw Error('图片格式与声明类型不符')
      const digest = sha(bytes)
      return mutate(
        (state) => {
          state.images[key] = digest
          if (key === 'wallpaper') state.theme = 'photo'
        },
        key,
        bytes,
      )
    }),
    reset: safe((key) => {
      keyCheck(key)
      return mutate((state) => {
        delete state.images[key]
        if (key === 'wallpaper') state.theme = 'library'
      }, key)
    }),
    setTheme: safe((theme, dim) =>
      mutate((state) => {
        state.theme = theme
        state.dim = dim
      }),
    ),
  }
}
