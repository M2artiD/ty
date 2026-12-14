// @failureMode fail-closed
// Only fixed, local Git queries. Never request a patch, read file contents into
// the GUI, return stderr, or attribute pre-existing changes to a particular run.
import { execFile } from 'node:child_process'
import { accessSync, constants, realpathSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { redact } from './services.mjs'

const execute = promisify(execFile)
const windows = process.platform === 'win32'
const empty = (repo, files = '') => ({ repo, files, diff: '', staged: '' })
const hidden =
  /(^|\/)(?:\.?env(?:$|[./_-])|\.?(?:netrc|npmrc|pypirc|htpasswd|ssh|gnupg|aws|kube|git-credentials|hiveflow|codex|claude)(?:$|\/)|id_(?:rsa|ed25519|ecdsa|dsa))|(?:credential|password|passwd|secret|(?:^|[^a-z])(?:auth|oauth|accounts?|tokens?|cookies?|api[._-]?key|private[._-]?key)(?:[^a-z]|$)|密钥|密码|凭据|令牌)|\.(?:pem|key|pfx|p12|jks|keystore|kdbx)(?:$|\.)/i
const unsafe =
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\ufffd@\\:]|(?:^|\/)\.\.(?:\/|$)|^[\/]|[a-zA-Z0-9_=-]{48,}/u

export function gitExecutable(cwd) {
  // Windows may look for git.exe in the working directory before PATH.
  // Resolve a concrete binary outside the project, excluding relative entries.
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (!isAbsolute(dir) || /^[\\/]{2}/.test(dir)) continue
    try {
      const file = realpathSync.native(join(dir, windows ? 'git.exe' : 'git'))
      const part = relative(cwd, file)
      if (!isAbsolute(part) && !part.startsWith('..' + sep)) continue
      accessSync(file, constants.X_OK)
      return file
    } catch {}
  }
}

export function environment(git) {
  const env = {
    PATH: dirname(git),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: '',
    LC_ALL: 'C',
  }
  if (windows) {
    for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP'])
      if (process.env[name]) env[name] = process.env[name]
  }
  return env
}

function summarize(raw, providers, statusPrefix) {
  const status = statusPrefix !== undefined
  const rows = []
  let omitted = 0
  let remaining = 16000
  for (const field of raw.split('\0')) {
    if (!field) continue
    const entry = status ? /^([ MADTUC?!]{2}) (.+)$/s.exec(field) : /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(field)
    const name = entry?.at(-1)
    const path = status ? name?.slice(statusPrefix.length) : name
    if (
      !path || (status && !name.startsWith(statusPrefix)) || path.length > 280 ||
      unsafe.test(path) || hidden.test(path) || redact(path, providers) !== path
    ) {
      omitted++
      continue
    }
    const line = status ? entry[1] + ' ' + path : entry[1] + '\t' + entry[2] + '\t' + path
    if (rows.length >= 200 || line.length > remaining) {
      rows.push('… 变更较多，仅显示部分文件')
      break
    }
    remaining -= line.length + 1
    rows.push(line)
  }
  if (omitted) rows.push('已隐藏 ' + omitted + ' 个敏感或异常路径')
  return rows.join('\n')
}

export async function projectChanges(cwd, providers = new Map()) {
  let repo = false
  try {
    if (!isAbsolute(cwd) || /^[\\/]{2}/.test(cwd)) return empty(false)
    const path = realpathSync.native(cwd)
    if (/^[\\/]{2}/.test(path)) return empty(false)
    const git = gitExecutable(path)
    if (!git) return empty(false, '未找到可用的 Git 程序')
    const options = {
      cwd: path,
      env: environment(git),
      windowsHide: true,
      shell: false,
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    }
    const run = async (...args) => {
      const flags = [
        '--no-pager', '--no-optional-locks',
        '-c', 'core.fsmonitor=false',
        '-c', 'core.hooksPath=/dev/null',
        '-c', 'core.untrackedCache=false',
        '-c', 'core.quotePath=false',
        '-c', 'maintenance.auto=false',
        '-c', 'gc.auto=0',
      ]
      return (await execute(git, [...flags, ...args], options)).stdout
    }
    const location = await run('rev-parse', '--is-inside-work-tree', '--show-prefix')
    if (!location.startsWith('true\n')) return empty(false)
    repo = true
    const prefix = location.slice(5).replace(/\n$/, '')
    // Even status and numstat can invoke a clean/process filter while Git
    // checks worktree content. Refuse these repositories before either query.
    const keys = await run('config', '--includes', '--name-only', '--null', '--list')
    if (keys.split('\0').some((key) => /^filter\./i.test(key)))
      return empty(true, '仓库配置了外部文件过滤器，已跳过变更查询。请在可信终端中核对。')
    const status = await run('status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all',
      '--ignore-submodules=all', '--', '.')
    const counts = ['--relative', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv',
      '--ignore-submodules=all', '--', '.']
    const [diff, staged] = await Promise.all([run('diff', ...counts), run('diff', '--cached', ...counts)])
    return {
      repo,
      files: summarize(status, providers, prefix),
      diff: summarize(diff, providers),
      staged: summarize(staged, providers),
    }
  } catch {
    return empty(repo, repo ? '无法取得完整变更，请在可信终端中核对。' : '未检测到可用的 Git 工作树')
  }
}
