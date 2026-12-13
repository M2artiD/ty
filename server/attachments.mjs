// @failureMode fail-closed
// Never pass caller-controlled paths or document bytes on a command line.
import { spawn } from 'node:child_process'
import { realpathSync, statSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const helper = fileURLToPath(new URL('./parse-attachments.py', import.meta.url))
const win = process.platform === 'win32'
const MiB = 1024 ** 2
const maxFile = 16 * MiB
const errors = new Map([
  ['python', '附件解析需要本机 Python 3.10 或更新版本，请检查 PATH。'],
  ['pdf', '解析 PDF 需要 PyMuPDF，请检查本机 Python 安装。'],
  ['image', '处理图片需要 Pillow，请检查本机 Python 安装。'],
  ['type', '不支持该附件格式，请使用 PDF、ZIP、JPG、PNG、WebP 或 UTF-8 文本。'],
  ['private', '检测到疑似凭据或敏感文件，请移除相关内容后再发送。'],
  ['path', '附件名称或压缩包目录不安全，不能包含绝对路径、重名、链接或上级目录。'],
  ['zip', 'ZIP 格式无效或超限。每包最多 128 项，单项 16 MiB，合计展开 32 MiB，不支持嵌套或加密包。'],
  ['locked', '请先在本机解密 PDF，再作为附件提供。'],
  ['pixels', '图片尺寸过大，请先缩小到 2500 万像素以内。'],
  ['text', '无法读取该文本，请使用 UTF-8 编码并移除二进制内容。'],
  ['empty', '附件中没有可读取的内容。'],
  ['limit', '附件解析超时或超出资源限制，请缩小文件后重试。'],
  ['invalid', '无法解析附件，请检查文件格式、扩展名和文件是否完整。'],
])

function failure(code) {
  return Error(errors.get(code) || errors.get('invalid'))
}

function interpreter() {
  const cwd = resolve(process.cwd())
  for (const part of (process.env.PATH || '').split(delimiter)) {
    if (!isAbsolute(part) || /^[\\/]{2}/.test(part) || (win && !/^[A-Z]:[\\/]/i.test(part))) continue
    if (win && /[\\/]WindowsApps(?:[\\/]|$)/i.test(part)) continue
    try {
      const exe = realpathSync.native(join(part, win ? 'python.exe' : 'python3'))
      if (/^[\\/]{2}/.test(exe) || dirname(exe).toLowerCase() === cwd.toLowerCase()) continue
      if (statSync(exe).isFile()) return exe
    } catch {}
  }
  throw failure('python')
}

function check(files) {
  if (!Array.isArray(files) || !files.length || files.length > 6) throw Error('每次请选择 1–6 个附件。')
  let total = 0
  for (const file of files) {
    if (!file || Object.keys(file).sort().join(',') !== 'data,name') throw failure('invalid')
    const { name, data } = file
    if (
      typeof name !== 'string' ||
      !name.isWellFormed() ||
      !name.trim() ||
      name.length > 180 ||
      /[\\/:*?"<>|\x00-\x1f\x7f-\x9f]/.test(name)
    )
      throw failure('path')
    if (typeof data !== 'string' || !data || data.length % 4) throw failure('invalid')
    if (data.length > Math.ceil(maxFile / 3) * 4) throw Error('单个附件最大 16 MiB。')
    if (
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data) ||
      Buffer.from(data.slice(-4), 'base64').toString('base64') !== data.slice(-4)
    )
      throw failure('invalid')
    const size = (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
    if (size > maxFile) throw Error('单个附件最大 16 MiB。')
    total += size
    if (total > 24 * MiB) throw Error('附件合计最大 24 MiB。')
  }
}

export async function parseAttachments(files, { signal } = {}) {
  signal?.throwIfAborted()
  check(files)
  const exe = interpreter()
  // Do not inherit API keys, Python import hooks, user-site libraries, or the workspace cwd.
  const env = { LANG: 'C.UTF-8', PATH: dirname(exe) }
  if (win) {
    env.SystemRoot = process.env.SystemRoot
    env.PATH += delimiter + join(env.SystemRoot, 'System32')
  }
  return new Promise((accept, reject) => {
    const child = spawn(exe, ['-I', '-B', '-X', 'utf8', helper], {
      cwd: dirname(exe),
      env,
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const parts = []
    let size = 0,
      stopped = false
    const stop = () => {
      stopped = true
      child.kill('SIGKILL')
    }
    const timer = setTimeout(stop, 20000)
    signal?.addEventListener('abort', stop, { once: true })
    child.stdin.on('error', () => {}) // A rejected input may close the pipe early.
    child.on('error', () => reject(failure('python')))
    child.stdout.on('data', (chunk) => {
      size += chunk.length
      if (size > 9 * MiB) return stop()
      parts.push(chunk)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      if (signal?.aborted) return reject(signal.reason)
      if (stopped) return reject(failure('limit'))
      if (code !== 0) return reject(failure('invalid'))
      try {
        const result = JSON.parse(Buffer.concat(parts).toString('utf8'))
        if (result.error) return reject(failure(result.error))
        if (
          typeof result.text !== 'string' ||
          result.text.length > 24000 ||
          result.files.length !== files.length ||
          result.images.length > 8
        )
          throw Error()
        accept(result)
      } catch {
        reject(failure('invalid'))
      }
    })
    child.stdin.end(JSON.stringify(files))
  })
}
