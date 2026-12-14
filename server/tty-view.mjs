// @failureMode fail-closed
// Render a scrollback-friendly, non-interactive view. No cursor movement,
// screen clearing, terminal queries, or escape sequences from user data.
import { stripVTControlCharacters } from 'node:util'
import { autoSkillRoles, executionGraph, graph, modeNames, roleName } from '../workflow.mjs'

const logo = ['  ▄▄         ', '▀▀██▀▀ ██  ██', '  ██   ██  ██', '  ▀██▄ ▀█████', '       ▄▄▄▄█▀']
const gradient = ['216;201;255', '194;169;255', '172;144;255', '149;124;255', '125;102;245']
const colors = {
  title: '219;206;255',
  accent: '183;158;255',
  dim: '155;160;185',
  mint: '114;224;196',
  amber: '255;192;130',
}
const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
const wide =
  /[\p{Ideographic}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\p{Regional_Indicator}\u2e80-\uA4cf\uF900-\uFAFF\uFE10-\uFE6f\uFF01-\uFF60\uFFE0-\uFFE6]/u
const clean = (value) =>
  stripVTControlCharacters(
    String(value ?? '')
      .slice(0, 4096)
      .toWellFormed(),
  )
    .replace(/[\x00-\x1f\x7f-\x9f\u200b\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
const cells = (s) =>
  Array.from(segmenter.segment(s), ({ segment }) => [
    segment,
    wide.test(segment) ? 2 : /^\p{Mark}/u.test(segment) ? 0 : 1,
  ])
const length = (s) => cells(s).reduce((n, [, width]) => n + width, 0)
const columns = (n) => (Number.isFinite(n) ? Math.min(116, Math.max(3, Math.floor(n) - 1)) : 79)

function fit(text, limit, tail = false) {
  if (limit <= 0) return ''
  const parts = cells(text)
  if (parts.reduce((n, [, width]) => n + width, 0) <= limit) return text
  if (tail) parts.reverse()
  let used = 1
  const result = []
  for (const [value, width] of parts) {
    if (used + width > limit) break
    result.push(value)
    used += width
  }
  return tail ? '…' + result.reverse().join('') : result.join('') + '…'
}

function painter(enabled) {
  if (!enabled || 'NO_COLOR' in process.env || process.env.TERM === 'dumb') return (value) => value
  return (value, tone, bold = false) =>
    tone && value
      ? '\x1b[' + (bold ? '1;' : '') + '38;2;' + (colors[tone] || tone) + 'm' + value + '\x1b[0m'
      : value
}
const label = (mode, brief) =>
  mode === 'meeting' ? (brief ? '轻量会议' : '完整会议') : modeNames[mode] || '会话'

export function renderWelcome({
  cwd,
  mode = 'single',
  advanced,
  extra = false,
  brief = false,
  strictH1 = false,
  demo = false,
  config = {},
  skills = [],
  autoSkills = false,
  review = false,
  write = false,
  guiUrl = '',
  width = 80,
  color = false,
  version = '',
} = {}) {
  const paint = painter(color)
  const ids = advanced ? advanced.participants.map((p) => p.role) : graph(mode, extra, brief).flat()
  const picks = advanced?.picks ?? autoSkillRoles(mode, extra, brief, config, skills, autoSkills).length
  const calls = advanced?.calls ?? (executionGraph(mode, extra, brief).flat().length + picks)
  const count = (advanced ? '最多 ' : '') + calls + ' 次成员调用'
  const canWrite = write && !demo && mode !== 'parallel'
  const approval = review && (advanced || mode === 'swarm' || (mode === 'meeting' && !brief))
  const max = columns(width)
  const inset = max >= 35 ? '  ' : ''
  const room = max - inset.length
  const art = room >= 63
  const start = art ? logo[0].length + 4 : 0
  const main = room - start
  const lines = []
  const project = clean(cwd) || '当前项目'
  const gui = /^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]{1,5}\/?$/.test(guiUrl) ? guiUrl : ''

  // Keep potentially long accounts, paths and URLs inside the terminal.
  // If the address cannot fit, show the command instead of a broken link.
  function head(parts) {
    const row = lines.length
    if (art && row < logo.length) lines.push(inset + paint(logo[row], gradient[row]) + '    ' + parts)
    else lines.push(inset + parts)
  }
  function flow(parts, separator = '   ') {
    let line = '',
      used = 0
    for (const [raw, tone] of parts) {
      const text = fit(raw, room)
      const size = length(text)
      if (used && used + separator.length + size > room) {
        lines.push(inset + line)
        line = ''
        used = 0
      }
      if (used) {
        line += separator
        used += separator.length
      }
      line += paint(text, tone)
      used += size
    }
    if (line) lines.push(inset + line)
  }
  const identity = 'ty  ·  Team Yield' + (version ? '  ' + clean(version) : '')
  const run = demo ? '离线试运行' : '真实调用'
  const tone = demo ? 'amber' : 'mint'
  const both = length(identity) + length(run) + 4 <= main
  head(paint(fit(identity, main), 'title', true) + (both ? '    ' + paint(run, tone, true) : ''))
  if (!both) flow([[run, tone]])
  head(paint(fit('项目  ', main), 'dim') + fit(project, main - 6, true))
  const footprint = label(mode, brief) + '  ·  ' + count
  const permission = canWrite ? '写入待确认' : '只读'
  if (length(footprint) + length(permission) + 4 <= main) {
    head(paint(footprint, 'accent', true) + '    ' + paint(permission, canWrite ? 'amber' : 'mint'))
  } else
    flow([
      [label(mode, brief), 'accent'],
      [count, 'accent'],
      [permission, canWrite ? 'amber' : 'mint'],
    ])
  const network = demo ? '不调用模型' : strictH1 ? 'HTTP/1.1 经本机代理' : '原生网络模式'
  head(paint(fit(network + (approval ? '  ·  人工审核' : ''), main), 'dim'))
  const address = gui && gui.length + 6 <= main ? gui : '打开图形界面'
  head(
    paint(fit('/gui', main), 'mint', true) + (main >= 7 ? '  ' + paint(fit(address, main - 6), 'title') : ''),
  )
  if (gui && address !== gui && gui.length <= room) flow([[gui, 'title']])

  lines.push('')
  const members = ids.map((id) => {
    const member = config[id] || {}
    const tag = clean(member.provider) || '未指定'
    const model = clean(member.model)
    const role = roleName(mode, id).split(' · ')[0]
    return role + ' @' + tag + (model ? ' / ' + model : '')
  })
  flow(members.map((m) => [m, 'title']))
  if (mode === 'teamwork') flow([['目标和阶段产出会明文保存在本机', 'amber']])
  const assigned = new Set([...skills, ...ids.flatMap((id) => config[id]?.skills || [])]).size
  if (assigned || picks)
    flow([
      ['已选技能 ' + assigned + ' 项', 'dim'],
      ...(picks ? [['自动选技能 +' + picks + ' 次调用，已计入总数', 'dim']] : []),
    ])
  lines.push('')
  flow([
    ['/help 命令', 'accent'],
    ['/app 独立窗口', 'accent'],
    ['/cd 项目', 'accent'],
    ['/shell 终端', 'accent'],
    ['/team 分工', 'accent'],
    ['/swarm-plus', 'accent'],
    ['/boost', 'accent'],
    ['/run-workflow', 'accent'],
    ['/teamwork', 'accent'],
    ['/skills 技能', 'accent'],
    ['/usage 用量', 'accent'],
    ['Ctrl+C 中断', 'dim'],
  ])
  return lines.join('\n')
}

export function renderPrompt({
  mode = 'single',
  brief = false,
  write = false,
  active = false,
  waiting = false,
  demo = false,
  width = 80,
  color = false,
} = {}) {
  const paint = painter(color)
  const state = waiting ? '等待审核' : active ? '运行中' : label(mode, brief)
  const writable = write && !demo && !active && mode !== 'parallel'
  const detail = writable ? '写入待确认' : demo ? '离线' : ''
  const room = columns(width) - 3
  const full = state + (detail ? ' · ' + detail : '')
  const content = length(full) <= room ? full : detail && !waiting && !active ? detail : state
  const tone = waiting || writable ? 'amber' : active ? 'mint' : 'accent'
  return paint(fit(content, room), tone, true) + ' ' + paint('›', tone, true) + ' '
}
