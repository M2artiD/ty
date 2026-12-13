// @failureMode fail-closed
// Windows Terminal 1.24+ accepts local media next to a JSON fragment.
// Only user-triggered actions write to the dedicated HiveFlow folder.
import { dirname, join, extname, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

export const profileId = '{1527b90d-9ee1-5cb8-b946-a695550eb700}'
const parts = ['Microsoft', 'Windows Terminal', 'Fragments', 'HiveFlow']
const stat = (p) => lstatSync(p, { throwIfNoEntry: false })
export function fragmentFile(base) {
  return join(base, ...parts, 'profile.json')
}
function replaceOwned(file, bytes, owned) {
  const current = stat(file)
  if (current && (!owned || !current.isFile() || current.nlink !== 1))
    throw Error('发现同名文件，未改动已有内容')
  const temp = join(dirname(file), 'hiveflow-' + randomUUID() + '.tmp')
  writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600, flush: true })
  renameSync(temp, file)
}
function readImage(source) {
  if (!isAbsolute(source) || source.startsWith('\\\\') || source.startsWith('//'))
    throw Error('请使用本机图片')
  const ext = extname(source).toLowerCase().replace('.jpeg', '.jpg')
  const info = stat(source)
  if (!info?.isFile() || info.size > 24 * 1024 * 1024 || info.size < 12)
    throw Error('请选择 24 MiB 以内的本机图片')
  const bytes = readFileSync(source)
  const header = bytes.subarray(0, 8).toString('hex')
  if (!(
    (ext === '.png' && header === '89504e470d0a1a0a') ||
    (ext === '.jpg' && header.startsWith('ffd8ff')) ||
    (ext === '.gif' && /^GIF8[79]a/.test(bytes.subarray(0, 6).toString()))
  ))
    throw Error('只支持 PNG、JPEG 和 GIF 图片')
  return { file: 'hive-wallpaper' + ext, bytes }
}
export function saveBackground(base, source) {
  if (!base || !isAbsolute(base) || !stat(base)?.isDirectory()) throw Error('本地应用目录不可用')
  const image = source === null ? null : readImage(source)
  let dir = base
  for (const part of parts) {
    dir = join(dir, part)
    if (!stat(dir)) {
      if (!image) return
      mkdirSync(dir)
    }
    if (!stat(dir)?.isDirectory()) throw Error('背景目录必须是本机普通文件夹')
  }
  const file = fragmentFile(base)
  const current = stat(file)
  let old
  if (current) {
    try {
      if (!current.isFile() || current.nlink !== 1 || current.size > 4096) throw Error()
      const data = JSON.parse(readFileSync(file, 'utf8'))
      if (data.profiles?.length !== 1 || Object.keys(data).length !== 1) throw Error()
      old = data.profiles[0]
      if (
        old.guid !== profileId ||
        !['HiveFlow CLI','ty · Team Yield'].includes(old.name) ||
        !/^hive-wallpaper\.(png|jpg|gif)$/.test(old.backgroundImage)
      )
        throw Error()
    } catch {
      throw Error('现有配置无法确认为 ty 所有，未覆盖')
    }
  }
  if (!old && !image) return
  if (image) replaceOwned(join(dir, image.file), image.bytes, !!old)
  const profile = {
    guid: profileId,
    name: 'ty · Team Yield',
    tabTitle: 'ty · Team Yield',
    background: '#10111B',
    foreground: '#F0F0F7',
    cursorColor: '#C1ABFF',
    backgroundImage: image?.file || old.backgroundImage,
    backgroundImageOpacity: image ? 0.24 : 0,
    backgroundImageAlignment: 'center',
    backgroundImageStretchMode: 'uniformToFill',
    padding: '14, 12, 14, 12',
  }
  replaceOwned(file, JSON.stringify({ profiles: [profile] }, null, 2), !!old)
}

export function chooseBackground(off = false) {
  const base = process.env.LOCALAPPDATA
  if (process.platform !== 'win32' || !base || !existsSync(join(base, 'Microsoft', 'WindowsApps', 'wt.exe')))
    throw Error('背景功能需要 Windows Terminal 1.24 或更高版本')
  let source = null
  if (!off) {
    const script = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$dialog=New-Object System.Windows.Forms.OpenFileDialog',
      "$dialog.Title='ty - Team Yield - Select a local wallpaper'",
      "$dialog.Filter='PNG / JPEG / GIF|*.png;*.jpg;*.jpeg;*.gif'",
      '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
      'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Write($dialog.FileName) }',
      '$dialog.Dispose()',
    ].join(';')
    const result = spawnSync(
      join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-STA', '-Command', script],
      { encoding: 'utf8', windowsHide: true, shell: false },
    )
    if (result.status !== 0) throw Error('无法打开图片选择器')
    source = result.stdout.trim()
    if (!source) return '已取消，设置未变更'
  }
  saveBackground(base, source)
  return (
    (off ? '背景已关闭。' : '已保存图片副本和独立的 ty 终端外观。') +
    '用「启动 ty CLI.cmd」重新打开。若未更新，请保存所有终端工作，完全退出 Windows Terminal 后重新打开。'
  )
}
