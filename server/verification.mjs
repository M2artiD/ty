// @failureMode fail-closed
// Single-run CLI opt-in only. A project's test script executes local code with
// the user's access. An offline npm client is not a sandbox for that script.
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, lstatSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { captureScope, verificationIssues } from './acceptance.mjs'

const windows = process.platform === 'win32'
const exec = promisify(execFile)
const system = windows ? process.env.SystemRoot : '/usr'
const systemBin = system && join(system, windows ? 'System32' : 'bin')
const remote = /^[\\/]{2}/

// Never search the project, an inherited PATH, a package manager shim, or a
// user-selected executable. Missing tools result in an unverified outcome.
function trusted(cwd, paths, mode = constants.X_OK) {
  for (const candidate of paths) {
    if (!candidate || !isAbsolute(candidate) || remote.test(candidate)) continue
    try {
      const file = realpathSync.native(candidate)
      const part = relative(cwd, file)
      if (remote.test(file) || (!isAbsolute(part) && !part.startsWith('..' + sep))) continue
      if (!lstatSync(file).isFile()) continue
      accessSync(file, mode)
      return file
    } catch {}
  }
  throw Error()
}

function gitPath(cwd) {
  return trusted(cwd, windows
    ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')]
        .map((base) => base && join(base, 'Git', 'cmd', 'git.exe'))
    : ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git', '/bin/git'])
}

function npmTool(cwd) {
  const node = trusted(cwd, [process.execPath])
  const bin = dirname(node)
  const cli = trusted(cwd, [
    join(bin, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(bin, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(bin, '..', 'share', 'nodejs', 'npm', 'bin', 'npm-cli.js'),
  ], constants.R_OK)
  return { node, cli }
}

function environment(exe) {
  // Drop parent credentials, NODE_OPTIONS, npm and Git configuration. Tests
  // can still access the filesystem and network under the current OS identity.
  const home = join(tmpdir(), 'ty-verify-' + randomUUID())
  const env = {
    HOME: home,
    PATH: [dirname(exe), systemBin, ...(windows ? [system] : ['/bin', '/usr/local/bin'])].join(delimiter),
    CI: 'true',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0',
    npm_config_cache: join(home, 'cache'),
    npm_config_userconfig: join(home, '.npmrc'),
    npm_config_globalconfig: join(home, 'global.npmrc'),
  }
  if (windows) Object.assign(env, {
    SystemRoot: system, WINDIR: system, ComSpec: join(systemBin, 'cmd.exe'), USERPROFILE: home,
    TEMP: tmpdir(), TMP: tmpdir(), APPDATA: home, LOCALAPPDATA: home,
  })
  return env
}

async function stopTree(child, killer) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return true
  try {
    if (windows) {
      await exec(killer, ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true, shell: false, timeout: 4000, env: environment(killer),
      })
    } else {
      process.kill(-child.pid, 'SIGKILL')
    }
    return true
  } catch {
    try { child.kill('SIGKILL') } catch {}
    return false
  }
}

function run(cwd, exe, args, signal, killer) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      cwd, env: environment(exe), shell: false, windowsHide: true, detached: !windows, stdio: 'ignore',
    })
    let stopping
    const abort = () => { stopping = stopTree(child, killer) }
    signal.addEventListener('abort', abort, { once: true })
    child.once('error', () => {
      signal.removeEventListener('abort', abort)
      reject(Error())
    })
    child.once('close', async (code) => {
      signal.removeEventListener('abort', abort)
      if (stopping && !(await stopping)) return reject(Error('cleanup'))
      if (signal.aborted || !Number.isInteger(code)) return reject(Error())
      resolve(code)
    })
  })
}

export async function verifyTask(cwd, options = {}) {
  const { write, demo, state, signal, timeoutMs = 120000 } = options
  const kind = ['tests', 'check'].includes(options.kind) ? options.kind : 'none'
  const result = (state, code, message) => ({ kind, state, code, message })
  const skip = (message) => result('unverified', null, message)
  if (kind === 'none') return skip('未选择自动验证')
  if (write !== true || demo !== false || state !== 'done') return skip(verificationIssues.unauthorized)
  if (signal?.aborted) return skip(verificationIssues.cancelled)
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3600000)
    return skip(verificationIssues.invalidTimeout)
  const timer = AbortSignal.timeout(timeoutMs)
  try {
    if (!isAbsolute(cwd) || remote.test(cwd)) throw Error()
    const path = realpathSync.native(cwd)
    if (remote.test(path) || !lstatSync(path).isDirectory()) throw Error()
    const stop = signal ? AbortSignal.any([timer, signal]) : timer
    const killer = windows ? trusted(path, [join(systemBin, 'taskkill.exe')]) : null
    if (kind === 'tests') {
      // Capture even outside the optional repair loop. An npm script may
      // rewrite its own manifest: that is not evidence for the original scope.
      const before = captureScope(path)
      if (!before) return skip(verificationIssues.missing)
      const { node, cli } = npmTool(path)
      const shell = trusted(path, [windows ? join(systemBin, 'cmd.exe') : '/bin/sh'])
      const code = await run(path, node, [
        cli, '--prefix', path, '--workspaces=false', '--offline', '--ignore-scripts', '--no-update-notifier',
        '--logs-max=0', '--no-progress', '--script-shell=' + shell, '--node-options=', 'test',
      ], stop, killer)
      if (before !== captureScope(path)) return skip(verificationIssues.scope)
      // Reserve timeout, command-not-executable, signal and platform statuses.
      // A plain nonzero npm code is not evidence of a failed test assertion:
      // the launcher or a project tool may itself have failed.
      if (code < 0 || code >= 124) return skip(verificationIssues.abnormal)
      return code === 0
        ? result('passed', code, 'npm test 退出码为 0，未评估测试覆盖范围')
        : result('failed', code, 'npm test 返回非零退出码，原因请在可信终端中核对')
    }
    const git = gitPath(path)
    const query = (...args) => run(path, git, [
      '--no-pager', '--no-optional-locks',
      '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
      '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args,
    ], stop, killer)
    if (await query('rev-parse', '--is-inside-work-tree') !== 0) return skip('当前项目不是可用的 Git 工作树')
    // Even a worktree check can invoke a configured clean/process filter.
    const filters = await query('config', '--includes', '--name-only', '--get-regexp', '^filter\\.')
    if (filters !== 1) return skip('存在外部文件过滤器或 Git 配置不可用，已跳过检查')
    for (const scope of [[], ['--cached']]) {
      const code = await query('diff', ...scope, '--check', '--no-ext-diff', '--no-textconv',
        '--ignore-submodules=all', '--no-renames', '--', '.')
      if (code === 2) return result('failed', code, 'git diff --check 发现空白错误或冲突标记')
      if (code !== 0) return result('unverified', code, 'Git 无法完成变更检查')
    }
    return result('passed', 0, '已暂存与未暂存变更均通过 git diff --check，不涵盖未跟踪文件')
  } catch (error) {
    if (error?.message === 'cleanup') {
      options.onCleanupUnconfirmed?.()
      return skip(verificationIssues.cleanup)
    }
    if (signal?.aborted) return skip(verificationIssues.cancelled)
    if (timer.aborted) return skip(verificationIssues.timeout)
    return skip(verificationIssues.unavailable)
  }
}
