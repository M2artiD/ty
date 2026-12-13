// @failureMode fail-closed
// Transport boundary for the parser's normalized JPEG/PNG output only.
import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'

// This reports wire-format support. The selected API model still needs vision.
export function supportsImages(provider) {
  if (provider?.protocol === 'cli') return (provider.parent || provider.id) === 'codex'
  return ['responses', 'messages', 'chat'].includes(provider?.protocol)
}

export function checkImages(provider, images) {
  if (!Array.isArray(images) || images.length > 8) throw Error('图片附件数量无效')
  if (!images.length) return
  if (!supportsImages(provider)) throw Error('此渠道不支持图片，请改用 Codex 或支持视觉输入的 API')
  let remaining = 6 * 1024 * 1024
  for (const image of images) {
    const { mime, data } = image || {}
    if (
      typeof data !== 'string' ||
      data.length > Math.ceil(remaining / 3) * 4 ||
      (mime === 'image/jpeg'
        ? !data.startsWith('/9j/')
        : mime !== 'image/png' || !data.startsWith('iVBORw0KGgo'))
    )
      throw Error('解析后的图片格式或大小无效')
    const bytes = Buffer.from(data, 'base64')
    remaining -= bytes.length
    if (remaining < 0 || bytes.toString('base64') !== data) throw Error('解析后的图片数据无效')
  }
}

export function imageContent(protocol, prompt, images) {
  const responses = protocol === 'responses'
  return [
    { type: responses ? 'input_text' : 'text', text: prompt },
    ...images.map(({ mime, data }) => {
      if (protocol === 'messages')
        return { type: 'image', source: { type: 'base64', media_type: mime, data } }
      const url = 'data:' + mime + ';base64,' + data
      return responses ? { type: 'input_image', image_url: url } : { type: 'image_url', image_url: { url } }
    }),
  ]
}

export function hideImageData(value, images = []) {
  let text = String(value).replace(
    /data:image\/(?:jpeg|png|webp|jpg);base64,[a-z0-9+/=_-]*/gi,
    '[图片数据已隐藏]',
  )
  // Some APIs transport bare base64. Never show a reflected request payload.
  for (const { data } of images) {
    if (text.length >= data.length) text = text.replaceAll(data, '[图片数据已隐藏]')
  }
  return text
}

const identity = (stat) => stat.dev + ':' + stat.ino
const inspect = (file) => lstatSync(file, { bigint: true, throwIfNoEntry: false })

function temporaryRoot(cwd) {
  const base = tmpdir()
  if (!isAbsolute(base) || /^[\\/]{2}/.test(base)) throw Error()
  const root = realpathSync.native(base)
  const fromProject = relative(realpathSync.native(cwd || process.cwd()), root)
  if (
    /^[\\/]{2}/.test(root) ||
    (!isAbsolute(fromProject) && fromProject !== '..' && !fromProject.startsWith('..' + sep))
  )
    throw Error()
  return root
}

// A new private directory per invocation, including simultaneous participants
// using the same account. Never trust an uploaded file name as a path.
export async function withImageFiles(cwd, images, run) {
  if (!images.length) return run([])
  const owned = new Map()
  let folder, directoryId
  function sameDirectory() {
    const dir = inspect(folder)
    return dir?.isDirectory() && identity(dir) === directoryId && realpathSync.native(folder) === folder
  }
  try {
    try {
      folder = mkdtempSync(join(temporaryRoot(cwd), 'ty-vision-'))
      directoryId = identity(inspect(folder))
      for (const { data, mime } of images) {
        if (!sameDirectory()) throw Error()
        const path = join(folder, owned.size + (mime === 'image/jpeg' ? '.jpg' : '.png'))
        const fd = openSync(path, 'wx', 0o600)
        try {
          owned.set(path, identity(fstatSync(fd, { bigint: true })))
          writeFileSync(fd, data, 'base64')
        } finally {
          closeSync(fd)
        }
      }
    } catch {
      throw Error('无法在项目以外的本机临时目录准备 Codex 图片，请检查临时目录和权限')
    }
    return await run([...owned.keys()])
  } finally {
    if (folder) {
      try {
        // Remove precisely the files we opened, never a replacement or a tree.
        if (!sameDirectory()) throw Error()
        for (const [path, id] of owned) {
          const stat = inspect(path)
          if (!stat) continue
          if (!stat.isFile() || identity(stat) !== id || !sameDirectory()) throw Error()
          unlinkSync(path)
        }
        rmdirSync(folder)
      } catch {
        throw Error('Codex 临时图片未能安全清理，请检查系统临时目录中的 ty-vision 文件夹')
      }
    }
  }
}
