// @failureMode fail-closed
// Only fixed native actions live here. No shell command or executable from a request.
import childProcess from 'node:child_process'
import { lstatSync, mkdirSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, parse, resolve } from 'node:path'

const windows = process.platform === 'win32'
const mac = process.platform === 'darwin'
const controls = /[\u0000-\u001f\u007f-\u009f]/
const device = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|CLOCK\$|(?:COM|LPT)[0-9¹²³]) *(?:\.|$)/i
const validPart = (s) => s.length <= 255 && !/[<>:"/\\|?*]|[. ]$/.test(s) && !device.test(s)
const validText = (s) => typeof s === 'string' && s.isWellFormed() && s.trim() && !controls.test(s)
const psFlags = ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command']

function powershell() {
  const root = process.env.SystemRoot
  if (!/^[A-Z]:[\\/]/i.test(root)) throw Error('无法定位 Windows 系统目录')
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

// A terminal may outlive the server. Do not pass it API keys, proxy credentials,
// NODE_OPTIONS or the server's session-specific environment.
function nativeEnv() {
  const keys = windows
    ? [
        'SystemRoot',
        'WINDIR',
        'COMSPEC',
        'USERNAME',
        'USERPROFILE',
        'HOMEDRIVE',
        'HOMEPATH',
        'APPDATA',
        'LOCALAPPDATA',
        'PROGRAMDATA',
        'ProgramFiles',
        'ProgramFiles(x86)',
        'PATH',
        'PATHEXT',
        'TEMP',
        'TMP',
        'OS',
        'PROCESSOR_ARCHITECTURE',
      ]
    : [
        'HOME',
        'USER',
        'LOGNAME',
        'PATH',
        'SHELL',
        'LANG',
        'LC_ALL',
        'TMPDIR',
        'DISPLAY',
        'WAYLAND_DISPLAY',
        'XDG_RUNTIME_DIR',
        'XDG_CONFIG_HOME',
        'DBUS_SESSION_BUS_ADDRESS',
        'XAUTHORITY',
      ]
  const env = {}
  for (const key of keys) if (process.env[key]) env[key] = process.env[key]
  return env
}

function checkPath(value) {
  if (!validText(value) || /^[\\/]{2}|^[a-z][a-z0-9+.-]*:\/\//i.test(value))
    throw Error('请指定本机文件夹路径')
  if (windows) {
    const parts = value.replace(/^[a-z]:(?=[\\/])/i, '').split(/[\\/]/)
    if (parts.some((part) => part !== '.' && part !== '..' && !validPart(part)))
      throw Error('请选择本机普通文件夹，不支持设备路径或数据流')
  }
}

// Check mapped drives before opening paths on them. A junction can cross to a
// different drive, so inspect each link before following it too.
function checkLocalDrive(path, checked) {
  const root = parse(path).root.toUpperCase()
  if (!/^[A-Z]:\\$/.test(root)) throw Error('仅支持本机磁盘')
  if (checked.has(root)) return
  let type
  try {
    const exe = powershell()
    type = childProcess.execFileSync(
      exe,
      [...psFlags, '[Console]::Write([int][IO.DriveInfo]::new($env:TY_DRIVE).DriveType)'],
      {
        env: { ...nativeEnv(), TY_DRIVE: root },
        cwd: dirname(exe),
        encoding: 'utf8',
        shell: false,
        stdio: 'pipe',
        windowsHide: true,
        timeout: 10000,
      },
    )
  } catch {
    throw Error('无法确认本机磁盘类型')
  }
  if (!['2', '3', '5', '6'].includes(type)) throw Error('仅支持本机磁盘，请勿选择网络驱动器')
  checked.add(root)
}

function localPath(path, checked, depth = 0) {
  if (depth > 32) throw Error('路径链接过多')
  checkPath(path)
  checkLocalDrive(path, checked)
  let current = parse(path).root
  const parts = path.slice(current.length).split('\\')
  for (const [index, part] of parts.entries()) {
    current = join(current, part)
    if (lstatSync(current).isSymbolicLink()) {
      const target = readlinkSync(current)
      checkPath(target)
      return localPath(resolve(dirname(current), target, ...parts.slice(index + 1)), checked, depth + 1)
    }
  }
  return current
}

export function resolveWorkspace(path, base = process.cwd()) {
  checkPath(path)
  checkPath(base)
  const absolute = resolve(base, path)
  const checked = new Set()
  try {
    const canonical = realpathSync.native(windows ? localPath(absolute, checked) : absolute)
    checkPath(canonical)
    if (windows) checkLocalDrive(canonical, checked)
    if (!statSync(canonical).isDirectory()) throw Error('工作区必须是文件夹')
    return canonical
  } catch (error) {
    if (error.code) throw Error('文件夹不存在或无法访问')
    throw error
  }
}

function nativeAction(exe, args, errorMessage, { directory, picker = false } = {}) {
  const env = nativeEnv()
  if (directory) env.TY_DIRECTORY = directory
  const options = {
    cwd: dirname(exe),
    env,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout: picker ? 300000 : 15000,
    maxBuffer: 256 * 1024,
  }
  return new Promise((accept, reject) => {
    childProcess.execFile(exe, args, options, (error, output) => {
      if (picker && !windows && !mac && error?.code === 1) return accept('')
      if (error) return reject(Error(errorMessage))
      accept(output.replace(/\r?\n$/, ''))
    })
  })
}

const utf8 = '$ErrorActionPreference="Stop";[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);'

export async function pickWorkspace(cwd) {
  const directory = resolveWorkspace(cwd)
  const error = '无法打开本机目录选择器，请手动输入路径'
  let output
  if (windows) {
    const script =
      utf8 +
      [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$dialog=[Windows.Forms.FolderBrowserDialog]::new()',
        '$dialog.Description="ty - Select a local workspace"',
        '$dialog.SelectedPath=$env:TY_DIRECTORY',
        'try { if ($dialog.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) { [Console]::Write($dialog.SelectedPath) } } finally { $dialog.Dispose() }',
      ].join(';')
    output = await nativeAction(powershell(), [...psFlags, script], error, { directory, picker: true })
  } else if (mac) {
    const script =
      'try\nPOSIX path of (choose folder default location (POSIX file (system attribute "TY_DIRECTORY")))\non error number -128\nreturn ""\nend try'
    output = await nativeAction('/usr/bin/osascript', ['-e', script], error, { directory, picker: true })
  } else {
    output = await nativeAction(
      '/usr/bin/zenity',
      ['--file-selection', '--directory', '--filename=' + directory + '/'],
      error,
      { picker: true },
    )
  }
  return output ? resolveWorkspace(output) : null
}

function desktopPath() {
  const error = '无法取得系统桌面文件夹，请手动选择路径'
  if (windows) {
    const script =
      utf8 + '[Console]::Write([Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory))'
    return nativeAction(powershell(), [...psFlags, script], error)
  }
  if (mac) return nativeAction('/usr/bin/osascript', ['-e', 'POSIX path of (path to desktop folder)'], error)
  return nativeAction('/usr/bin/xdg-user-dir', ['DESKTOP'], error)
}

export async function createDesktopWorkspace(name, desktopOverride) {
  if (!validText(name) || !validPart(name)) throw Error('请输入单个合法文件夹名称，不要包含路径或保留名')
  const path = desktopOverride ?? (await desktopPath())
  if (!validText(path) || !isAbsolute(path) || (!windows && !mac && path === process.env.HOME))
    throw Error('系统没有可用的桌面文件夹，请手动选择路径')
  const desktop = resolveWorkspace(path)
  const target = join(desktop, name)
  try {
    mkdirSync(target, { recursive: false, mode: 0o700 })
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('桌面已有同名文件或文件夹，请更换名称')
    throw Error('无法在桌面新建文件夹，请检查名称和写入权限')
  }
  return target
}

export async function openNativeTerminal(cwd, kind = 'powershell') {
  if (kind !== 'powershell' && kind !== 'cmd') throw Error('终端类型无效')
  if (!windows && kind === 'cmd') throw Error('命令提示符仅适用于 Windows')
  const directory = resolveWorkspace(cwd)
  const error = '无法启动系统终端，请检查本机终端设置'
  if (windows) {
    // ShellExecute opens an independent interactive console instead of binding
    // its input/output to the hidden Node helper's pipes.
    const script = [
      '$ErrorActionPreference="Stop"',
      '$p=[Diagnostics.ProcessStartInfo]::new()',
      kind === 'cmd'
        ? '$p.FileName=[IO.Path]::Combine([Environment]::SystemDirectory,"cmd.exe");$p.Arguments="/D"'
        : '$p.FileName=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName;$p.Arguments="-NoLogo -NoProfile -NoExit"',
      '$p.UseShellExecute=$true',
      '$p.WindowStyle="Normal"',
      '$p.WorkingDirectory=$env:TY_DIRECTORY',
      '$env:TY_DIRECTORY=$null',
      '[void][Diagnostics.Process]::Start($p)',
    ].join(';')
    await nativeAction(powershell(), [...psFlags, script], error, { directory })
  } else if (mac) {
    await nativeAction('/usr/bin/open', ['-a', 'Terminal', directory], error)
  } else {
    // A Linux emulator may stay in the foreground until the window closes.
    await new Promise((accept, reject) => {
      const terminal = childProcess.spawn('/usr/bin/x-terminal-emulator', [], {
        cwd: directory,
        env: nativeEnv(),
        shell: false,
        stdio: 'ignore',
        detached: true,
      })
      terminal.once('error', () => reject(Error(error)))
      terminal.once('spawn', () => {
        terminal.unref()
        accept()
      })
    })
  }
}
