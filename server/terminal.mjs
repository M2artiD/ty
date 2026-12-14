// @failureMode fail-closed
import { parseArgs, stripVTControlCharacters } from 'node:util'
import { readFileSync, lstatSync, realpathSync, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { services, status, addAccounts, redact, historyRoute } from './services.mjs'
import { manageProfile, cancelProfileLogin } from './profiles.mjs'
import { listSkills, loadSkills, autoSkillStatus } from './skills.mjs'
import { validate } from './engine.mjs'
import { executeTask } from './task-runner.mjs'
import { reviewerRoute, reviewAnswer } from './independent-review.mjs'
import { createTaskStore } from './task-store.mjs'
import { inspectUi } from './ui-build.mjs'
import { checkedLimits, consoleControl } from './console-control.mjs'
import { reserve, restore } from './checkpoints.mjs'
import { autoSkillRoles, modes, roles, graph, executionGraph, executionPreview, roleName, route, routeLabel, taskShortcut } from '../workflow.mjs'
import { makeSession, createTurn, createAdvancedTurn, history, reduceTurn } from '../session.mjs'
import { modeNames } from '../workflow.mjs'
import { advancedNames, advancedPreview, isAdvanced, parseAdvanced, advancedCommand, sampleFlow, compileAdvanced } from './advanced-plan.mjs'
import { cliAdvanced, localWorkflow, prepareAdvanced } from './advanced-input.mjs'
import { teamJournal } from './team-journal.mjs'
import { prepareWorkerTrees, workerTreeOptions } from './worker-trees.mjs'
import { summarizeUsage, executionUsage } from '../usage.mjs'
import { chooseBackground } from './background.mjs'
import { describeH1, selectProxy } from './gateway.mjs'
import { guiSnapshot, checkGuiCommand, openGuiWindow } from './gui-state.mjs'
import { renderWelcome, renderPrompt } from './tty-view.mjs'
import { createWorkspaces } from './workspaces.mjs'
import { accountQueue, readRoster, saveRoster, validateRoomRequest } from './codex-room.mjs'
import { registerCodexHomes } from './codex-homes.mjs'
import { supportsImages } from './image-input.mjs'
import { createBridge } from './bridge.mjs'
import packageInfo from '../package.json' with { type: 'json' }

const brand = 'ty  ·  Team Yield  ' + packageInfo.version
const help = [
  '  ty                            在当前目录打开独立 GUI，终端可以继续使用',
  '  ty --new-window               新开独立窗口，不接回已有窗口',
  '  ty doctor                     检查本机环境，不发送推理请求',
  '  ty --version                  显示当前入口实际运行的版本',
  '  ty tasks [--json]             查看当前目录的任务进度和中断记录',
  '  ty tasks review ID --confirm  核对异常进程和文件后解除该任务的写锁',
  '  ty --cli                      保持纯文字交互模式',
  '  ty --desktop --auto-skills    独立窗口并按角色自动选择技能',
  '  ty --app                      用独立窗口打开图形控制台，Windows 优先使用 Edge',
  '  .\\ty.cmd --gui                   打开与当前终端同步的图形控制台',
  '  --port 4322 --no-open         指定本机端口，只显示链接。默认自动分配',
  '  .\\ty.cmd --cli                   进入交互会话，也可以使用 node cli.mjs --cli',
  '  .\\ty.cmd --demo -p "测试流程"    离线演示',
  '  .\\ty.cmd --brief --team codex,deepseek --dry-run',
  '  .\\ty.cmd --mode meeting --agent review=codex --role-skill review=verify-before-final -p "评审项目"',
  '',
  '  -p, --print                   单轮任务，支持位置参数或 UTF-8 标准输入',
  '  -i, --interactive             强制交互，/help 查看命令',
  '  --check-http1                 无密钥检测 Clash 隧道与 HTTPS 协议',
  '  --background                  为一键入口选择背景图',
  '  --cwd DIR                     可信项目目录，默认当前工作目录',
  '  ty bridge sessions [codex|claude]  列出本项目的可见对话',
  '  ty bridge preview ID          本地预览会话，未发送给模型',
  '  --from codex:ID|claude:ID|ty:ID  单轮带入历史选段，建议先预览',
  '  --record-handoff              为当前项目保存每轮交接与工作记录',
  '  ty bridge list|latest|read ID|mcp  查看已保存的交接，或运行只读 MCP',
  '  --mode single|swarm|parallel|meeting     默认 swarm',
  '  --mode swarm-plus|boost|run-workflow|teamwork   高级模式，独立输入，沿用当前团队与预算',
  '  --workers 2|3 --tasks N        Swarm 动态拆分，最多 9 项，独立核验',
  '  --exchange                    动态蜂群在核验前让每个执行席只读回应同伴留言',
  '  --write-workers --worker-tree 绝对路径    仅为独立 Git 工作树开启并行编码，每席指定一次，主项目只读',
  '  --rounds N --focus auto|code|research    Boost 最多 8 轮，双重复核通过才交付',
  '  --workflow FILE.json          按声明式依赖图运行，--workflow-example 打印模板',
  '  --milestones N 或重复 --milestone 目标    Teamwork 按项目保存目标和产出明文',
  '  --pause-after N --interval 秒   分段暂停或等待下一里程碑，0 表示连续执行',
  '  --team-runs 查看记录，--continue-team UUID 从本地记录接续，需相同团队与配置',
  '  --team-report UUID            只读输出本项目已确认的阶段产物，不发起模型调用',
  '  --retry-uncertain             接续时明确允许重试未确认的只读步骤，可能重复计费',
  '  --brief                       轻量会议，提案、互评、纪要，共 5 或 7 次调用',
  '  --team ID,ID[,ID]             按顺序绑定执行者、审查员、探索者。首账号主持并汇总',
  '  --provider ID   --model ID    全员服务账号与模型，--extra 加入探索者',
  '  --codex-https                  兼容参数，默认启用代理与 HTTP/1.1',
  '  --agent ROLE=ID[:MODEL]       按成员覆盖，可重复。角色 plan/build/review/extra/final/single',
  '  --skill NAME                  向全员提供指定 SKILL.md，可重复',
  '  --auto-skills                 各角色按职责只读选择一次共享技能，后续发言复用，可选无',
  '  --role-auto-skills review=off 停用某个角色的自动选择，可重复指定',
  '  --role-skill ROLE=NAME        仅向指定角色提供，可重复。全轮最多 6 个不同技能',
  '  --list-skills   --list-providers   --login ALIAS   --accounts FILE',
  '  ty skills scan                 重新扫描 CC、Codex 和共享技能，列出待同步项',
  '  ty skills preview|sync 来源 名称   预览或交互确认迁移到 .agent 并链接至 .agents',
  '  --codex-status ID|all         查询 Codex 套餐和额度，可配合 --json，不发送推理请求',
  '  --codex-home 别名=本机目录   登记已登录的 Codex 目录，可重复指定',
  '  --review                      交互会话确认议程或计划',
  '  --write                       允许本轮最终 CLI 成员写入，默认只读',
  '  --verify check|tests          一次性写入成功后验证；tests 会运行本项目的测试代码',
  '  --repair-once                仅 --mode single --provider 本机CLI --write --verify tests 单轮任务',
  '  --review-with 别名            显式用另一文本 API 复核任务文字和答案，不读取工作区',
  '                               测试命令非零退出时，最多额外调用该成员修复 1 次并复验，可能产生费用',
  '  --max-calls N                 启动前限制成员调用数量',
  '  --token-budget N              后续阶段前检查已报告总量，非硬性费用上限',
  '  --timeout SECONDS             单个成员超时，默认 600 秒，最大 3600 秒',
  '  --save NAME   --resume NAME   保存或恢复本项目上下文与用量，不恢复权限',
  '  --checkpoint-run UUID        一次性只读 API 任务，明确同意在本机保存已确认输出',
  '  --continue-run UUID          用相同任务和参数接续；未知发送不自动重发',
  '  --resume NAME --usage         离线核对存档并显示用量，无需再次调用模型',
  '  --dry-run                     只检查分工和技能，不请求模型',
  '  --demo                        固定离线示例，不调用模型或写入项目',
  '  --json   --output-format text|json|stream-json',
  '真实运行会将选中的技能正文发送给相应模型。请先检查内容。',
].join('\n')
const replHelp = [
  '  /login 别名    独立 OpenAI 登录    /check-accounts 检查    /meet 议题 按已保存阵容开会',
  '  /quota codex|codex-别名|all   查询账号类型和额度    /stop 取消',
  '  /app 以独立窗口打开当前会话，使用与 /gui 相同的图形界面',
  '  /gui 打开当前终端的图形界面    /gui 4322 指定端口    /gui off 关闭连接',
  '  /cd 路径 切换工作区    /folder 选择文件夹    /desktop 名称 在桌面新建并进入',
  '  /projects 查看本次工作区    /switch 序号 返回    /shell [powershell|cmd] 打开本机终端',
  '  /extra on|off               启用或移除第三位讨论者',
  '  /mode single|swarm|parallel|meeting    改变模式',
  '  /brief on|off       轻量会议 5/7 次，完整会议 8/11 次',
  '  /team 账号1 账号2 [账号3]    分配执行、审查、探索，首账号主持并汇总',
  '  /meeting 议题    /parallel 问题    @账号 问题',
  '  /swarm 议题是会议旧别名；蜂群协作请先输入 /mode swarm，再发送任务。',
  '  /swarm-plus 目标    /boost 目标    /run-workflow 目标    /teamwork 目标',
  '  /run-workflow --workflow "文件.json" 目标    读取本机工作流，仅限原终端',
  '  /team-runs    /teamwork --resume 编号    /pause 下批前暂停    /stop 立即请求取消',
  '  /team-report 编号    查看已保存产物；/swarm --advanced 目标 启用动态蜂群',
  '  高级模式使用独立输入。Teamwork 保存目标与成果明文，模型调用可能产生费用。',
  '  /providers    /agent 角色=账号[:模型]    /model 模型名    /provider 账号',
  '  /skills 关键词    /skill 名称[,名称]    /role-skill review=名称    /skill clear',
  '  /auto-skills on|off    /auto-skills review off   按角色选择共享技能，手动指定优先',
  '  /plan on|off    /approve [修订后的议程]    /note @review 追问    /stop',
  '  /approve-write  仅在同一个本机交互终端确认当前写入权限，不接受文本参数',
  '  /context   /compact   /usage   /status   /save 名称   /resume 名称',
  '  /handoff 保存上轮交接    /record on|off 自动留痕    /handoffs 查看记录',
  '  /network 检测代理   /background 更换背景   /background off 关闭背景',
  '  /write on|off 仅下一轮    /demo on|off    /new 清空会话    /quit 退出',
].join('\n')
const bool = { type: 'boolean' },
  str = { type: 'string' },
  many = { type: 'string', multiple: true }
const options = {
  workers: str, tasks: str, exchange:bool, rounds: str, focus: str, workflow: str,
  'workflow-example': bool, milestones: str, milestone: many,
  'pause-after': str, interval: str, 'team-runs': bool, 'continue-team': str, 'retry-uncertain':bool,
  'team-report':str,
  'worker-tree':many, 'write-workers':bool,
  confirm: bool,
  doctor: bool,
  gui: bool,
  app: bool,
  port: str,
  'no-open': bool,
  help: { ...bool, short: 'h' },
  interactive: { ...bool, short: 'i' },
  print: { ...bool, short: 'p' },
  demo: bool,
  json: bool,
  write: bool,
  review: bool,
  brief: bool,
  team: str,
  'output-format': str,
  'dry-run': bool,
  'codex-https': bool,
  'check-http1': bool,
  background: bool,
  'list-skills': bool,
  'auto-skills': bool,
  'role-auto-skills': many,
  'list-providers': bool,
  extra: bool,
  mode: str,
  provider: str,
  model: str,
  agent: many,
  skill: many,
  'role-skill': many,
  from: many,
  'record-handoff': bool,
  login: str,
  'codex-status': str,
  'codex-home': many,
  accounts: str,
  save: str,
  resume: str,
  cwd: str,
  verify: str,
  'repair-once': bool,
  'review-with': str,
  'checkpoint-run': str,
  'continue-run': str,
  'max-calls': str,
  'token-budget': str,
  timeout: str,
  usage: bool,
}
const safe = (s) =>
  stripVTControlCharacters(String(s)).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
const palette = { brand: '1;95', info: '96', muted: '90', success: '92', warn: '93', error: '91' }
function paint(stream, s, tone) {
  const text = safe(s)
  if (!tone || !stream.isTTY || 'NO_COLOR' in process.env || process.env.TERM === 'dumb') return text
  return '\x1b[' + palette[tone] + 'm' + text + '\x1b[0m'
}
const out = (s, tone) => process.stdout.write(paint(process.stdout, s, tone) + '\n')
const json = (value) => process.stdout.write(JSON.stringify(value) + '\n')
const err = (s, tone) => process.stderr.write(paint(process.stderr, s, tone) + '\n')
const num = (x) => (Number.isFinite(x) ? x.toLocaleString('en-US') : '—')
const speed = (stats) => (Number.isFinite(stats.rate) ? stats.rate.toFixed(1) : '—') + ' tok/s'
const compactUsage = (stats) => num(stats.total) + ' tok · ' + speed(stats)
const modeLabel = (mode, brief) => (mode === 'meeting' ? (brief ? '轻量会议' : '完整会议') : modeNames[mode])
function usageLine(stats) {
  return (
    'Token ' +
    num(stats.total) +
    '  输入 ' +
    num(stats.input) +
    '  输出 ' +
    num(stats.output) +
    '  ·  ' +
    speed(stats) +
    '  ·  已上报 ' +
    stats.reported +
    '/' +
    stats.calls +
    '\n  缓存读 ' +
    num(stats.cached) +
    '  写 ' +
    num(stats.cacheWrite) +
    '  推理 ' +
    num(stats.reasoning)
  )
}
function pair(s) {
  const i = s.indexOf('=')
  const key = s.slice(0, i)
  if (i < 1 || !Object.hasOwn(roles, key) || !s.slice(i + 1))
    throw Error('使用 角色=值，角色可选 ' + Object.keys(roles).join(' / '))
  return [key, s.slice(i + 1)]
}
const splitNames = (value) =>
  value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
function teamRoster(ids, providers) {
  if (ids.length < 2 || ids.length > 3) throw Error('团队需要 2 或 3 个账号，请用 /providers 查看账号 ID')
  const team = ids.map((id) => id.trim().replace(/^@/, '').toLowerCase())
  if (team.some((id) => !providers.has(id)))
    throw Error('团队含未知账号，请用 --list-providers 或 /providers 检查')
  return team
}
function setup(config, v, providers) {
  const next = structuredClone(config)
  const check = (id) => {
    if (!providers.has(id)) throw Error('找不到账号，请用 --list-providers 检查')
  }
  if (v.provider) check(v.provider)
  for (const n of Object.values(next)) {
    if (v.provider) {
      n.provider = v.provider
      n.model = ''
    }
  }
  if (v.team) {
    const [lead, review, extra] = v.team
    const bindings = { plan: lead, build: lead, review, final: lead, ...(extra ? { extra } : {}) }
    for (const [role, provider] of Object.entries(bindings)) {
      if (next[role].provider !== provider) next[role] = { ...next[role], provider, model: '' }
    }
  }
  if (v.model) for (const n of Object.values(next)) n.model = v.model
  for (const item of v.agent || []) {
    const [role, spec] = pair(item)
    const [provider, ...tail] = spec.split(':')
    check(provider)
    next[role] = { ...next[role], provider, model: tail.join(':') }
  }
  for (const item of v['role-skill'] || []) {
    const [role, name] = pair(item)
    const n = next[role]
    n.skills = name === 'clear' ? [] : [...new Set([...(n.skills || []), ...splitNames(name)])]
  }
  for (const item of v['role-auto-skills'] || []) {
    const [role, value] = pair(item)
    next[role].autoSkills = changeToggle(value)
  }
  return next
}
async function login(providers, action, alias, signal) {
  if (signal.aborted) throw Error('已中断')
  let state = await manageProfile(providers, { action, alias })
  const abort = () => cancelProfileLogin(providers)
  signal.addEventListener('abort', abort, { once: true })
  try {
    while (state.pending) {
      await sleep(200, undefined, { signal })
      state = await manageProfile(providers, { action: 'state' })
    }
    const item = state.providers.find((p) => p.id === 'codex-' + alias.toLowerCase())
    if (!item?.ready)
      throw Error('Codex 账号未就绪（' + (item?.auth || 'unknown') + '），请使用 --login 别名 完成登录')
    return { id: item.id, auth: item.auth }
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
function numeric(v, key) {
  if (v[key] === undefined) return undefined
  if (!/^[1-9]\d*$/.test(v[key])) throw Error('--' + key + ' 只接受正整数')
  return Number(v[key])
}
function planView(request) {
  return {
    version: 1,
    calls: request.jobs.flat().length,
    ...(request.advanced && {callLimit:true, isolated:true, persistent:request.mode==='teamwork'}),
    ...(request.advanced?.resume && {remainingCalls:request.advanced.remainingCalls}),
    ...(request.workerTrees && {isolatedWriters:true}),
    mode: request.mode,
    brief: !!request.brief,
    write: request.write,
    review: request.review,
    timeout: request.timeout,
    tokenBudget: request.tokenBudget,
    stages: request.jobs.map((stage) =>
      stage.map((j) => ({
        id: j.id,
        ...(j.label && {label:j.label,role:j.role}),
        provider: j.provider.id,
        model: j.model || null,
        write: j.write,
        skills: j.skills.map((s) => s.name),
      })),
    ),
  }
}
const jobLabel = (mode, id) =>
  id.startsWith('pick_') ? '选技能 · ' + roleName(mode, id.slice(5)) : roleName(mode, id)
function readablePlan(plan) {
  return (
    modeLabel(plan.mode, plan.brief) +
    (plan.callLimit ? ' · 全程最多 ' : '  ·  ') +
    plan.calls +
    ' 次成员调用' + (plan.remainingCalls != null ? ' · 本次接续最多新增 '+plan.remainingCalls+' 次' : '') +
    (plan.reviewLimit ? ' ＋ 至多 1 次文字复核 @' + plan.reviewProvider : '') + '  ·  ' +
    (plan.isolatedWriters ? '仅独立工作树可写，主项目只读' : plan.write ? '最终成员可写' : '只读') +
    '\n' +
    plan.stages
      .map(
        (stage, i) =>
          i +
          1 +
          '  ' +
          stage
            .map(
              (n) =>
                (n.label || jobLabel(plan.mode, n.id)) +
                ' @' +
                n.provider +
                (n.model ? ' [' + n.model + ']' : '') +
                (n.skills.length ? '  Skills ' + n.skills.join(', ') : ''),
            )
            .join('   |   '),
      )
      .join('\n')
  )
}

function checkAccounts(file, providers) {
  try {
    const info = lstatSync(file)
    if (!info.isFile() || info.size > 250000) throw Error()
    addAccounts(providers, JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')))
  } catch {
    throw Error('账号文件不可用，请按 accounts.example.json 格式检查 UTF-8 JSON、账号名和密钥')
  }
}

function reportRows(nodes, clean) {
  return nodes
    .filter((n) => n.started)
    .map(({ provider, model, actualModel, reused, state, started, ended, tokens, usage }) => ({
      provider,
      model,
      ...(routeLabel(actualModel, 'model', clean) && { actualModel }),
      ...(reused === true && { reused: true }),
      state,
      started,
      ended,
      tokens,
      usage,
    }))
}
const outputNodes = (turn) =>
  turn.mode === 'parallel'
    ? Object.values(turn.nodes).filter((n) => !n.selector)
    : [turn.nodes.final || turn.nodes.single]
const changeToggle = (value) => {
  if (!['on', 'off'].includes(value)) throw Error('请输入 on 或 off')
  return value === 'on'
}
function listProviders(providers, accounts) {
  return status(providers).map(({ id, name, ready, auth, protocol, model, alias, external, blockedReason }) => ({
    id,
    name,
    ready,
    auth,
    protocol,
    model,
    alias,
    external,
    blockedReason,
    health: accounts?.health(id),
  }))
}
function quotaRequest(value, providers) {
  if (value === 'all') return { action: 'probeAll' }
  const account = (value || 'codex').replace(/^@/, '').toLowerCase()
  if (account !== 'codex' && providers.get(account)?.parent !== 'codex')
    throw Error('请使用 codex、codex-别名或 all')
  return { action: 'probe', account }
}
function printQuota(providers, accounts, query, structured = false) {
  const results = listProviders(providers, accounts)
    .filter((p) => p.health && (!query.account || p.id === query.account))
    .map(({ id, health }) => ({ id, ...health }))
  if (structured) return json({ accounts: results })
  const labels = {
    ok: '额度可用',
    limited: '当前受限',
    partial: '信息不完整',
    'signed-out': '未登录',
    unavailable: '无法查询',
    unsupported: '不支持订阅额度查询',
  }
  for (const item of results) {
    const windows = item.windows.map((w) => {
      const minutes = w.windowMinutes
      const span = !minutes
        ? '窗口'
        : minutes % 1440 === 0
          ? minutes / 1440 + ' 天'
          : minutes % 60 === 0
            ? minutes / 60 + ' 小时'
            : minutes + ' 分钟'
      return (
        span +
        '剩余 ' +
        Number((100 - w.usedPercent).toFixed(1)) +
        '%' +
        (w.resetAt ? '，重置 ' + new Date(w.resetAt).toLocaleString('zh-CN') : '')
      )
    })
    const credits = item.credits?.unlimited
      ? '点数不限'
      : item.credits?.balance != null
        ? '剩余点数 ' + item.credits.balance
        : ''
    out(
      [item.id, labels[item.state] || '未知', item.auth, item.plan, ...windows, credits]
        .filter(Boolean)
        .join(' · '),
    )
  }
}
const providerText = (providers) =>
  listProviders(providers)
    .map(
      (p) =>
        p.id.padEnd(20) +
        '  ' +
        p.name +
        '  ' +
        (p.blockedReason || p.auth || (p.ready ? (p.protocol === 'cli' ? '已检测' : '已配置') : '未配置')),
    )
    .join('\n')
const skillText = (list) =>
  list.map((s) => s.name + ' [' + s.source + ']  ' + s.description).join('\n') || '未找到匹配的 Skill'

async function networkReport(structured = false) {
  const { requestH1 } = await import('./http1.mjs')
  const proxy = selectProxy()
  const checks = await Promise.all(
    [
      ['OpenAI', 'https://chatgpt.com/'],
      ['Anthropic', 'https://api.anthropic.com/'],
    ].map(async ([name, url]) => {
      let protocol
      try {
        const stream = await requestH1(url, {
          proxy,
          method: 'HEAD',
          signal: AbortSignal.timeout(15000),
          onTransport: (meta) => {
            protocol = meta
          },
        })
        stream.resume()
        return { name, ok: true, ...protocol }
      } catch (e) {
        return { name, ok: false, reason: e.message }
      }
    }),
  )
  if (structured) json({ type: 'transport', checks })
  else {
    out('匿名 HEAD 测试 · 仅检查连接和协议，不验证账号或模型可用性')
    for (const c of checks) out(c.name + '  ' + (c.ok ? describeH1(c) : c.reason))
  }
  return checks.every((c) => c.ok)
}

export function terminalRunFailure(error, aborted, clean = value => value) {
  if (error.name === 'TeamPaused') return { end: 'paused', error: undefined }
  if (error.name === 'UnconfirmedRun') return { end: 'unconfirmed', error: clean(error.message) }
  if (error.name === 'UnconfirmedStop') return { end: 'failed', error: clean(error.message) }
  return aborted ? { end: 'stopped', error: '已中断' } : { end: 'failed', error: clean(error.message) }
}

export function decideTerminalApproval(active, command, text = '') {
  if (!active?.approve) throw Error('没有需要确认的计划或权限')
  if (command === '/approve-write') {
    if (active.gate !== 'write' || text) throw Error('写入确认只用于当前写入门槛，且不接受文本参数')
  } else if (command !== '/approve' || (active.gate !== 'plan' && active.gate !== 'write')) {
    throw Error('没有需要确认的计划或权限')
  } else if (active.gate === 'write' && text) {
    throw Error('当前是写入确认，不接受计划文本。请在同一终端使用 /approve-write')
  }
  return active.approve(text)
}

// Keep this grant local to a single explicit command. Reject conflicting
// options before account setup, network diagnostics, or task administration.
function checkRepairOptions({ values: v, positionals, tokens }) {
  const allowed = new Set([
    'repair-once', 'write', 'verify', 'mode', 'provider', 'model', 'print', 'json',
    'output-format', 'max-calls', 'token-budget', 'timeout', 'cwd', 'codex-https',
  ])
  for (const token of tokens) {
    if (token.kind === 'option' && !allowed.delete(token.name))
      throw Error('--repair-once 只允许不重复的单轮参数，不支持交互、演示、历史、技能或其他操作')
  }
  if (!v.write || v.verify !== 'tests' || v.mode !== 'single' ||
      !/^(?:agy|(?:claude|codex)(?:-[a-z0-9_\p{Script=Han}]{1,20})?)$/u.test(v.provider || '') ||
      (!v.print && (!positionals.length || ['tasks', 'doctor'].includes(positionals[0]))))
    throw Error('--repair-once 需要显式 --mode single --provider 本机CLI --write --verify tests 及单轮任务')
  if (numeric(v, 'max-calls') < 2)
    throw Error('--repair-once 可能再调用一次成员，--max-calls 不能小于 2')
}

function checkReviewerOptions({ values: v, tokens }) {
  const allowed = new Set([
    'review-with', 'provider', 'mode', 'model', 'accounts', 'write', 'verify', 'print', 'json',
    'output-format', 'max-calls', 'token-budget', 'timeout', 'cwd', 'codex-https',
  ])
  for (const token of tokens)
    if (token.kind === 'option' && !allowed.delete(token.name))
      throw Error('--review-with 只支持不重复的单轮参数，不能与修复、续跑或历史共享组合')
  if (v.mode !== 'single' || !v.provider || !v.print ||
      !routeLabel(v['review-with'], 'provider') || v.provider === v['review-with'] ||
      numeric(v, 'max-calls') < 2)
    throw Error('--review-with 需要 --mode single、显式生成别名、不同复核别名、-p 和至少两次调用容量')
}

export async function main(argv = process.argv.slice(2), { onReady } = {}) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options, allowPositionals: true, tokens: true })
  } catch {
    throw Error('参数无效，请运行 node cli.mjs --help')
  }
  const { values: v, positionals } = parsed
  if (v['workflow-example']) return out(JSON.stringify(sampleFlow(), null, 2))
  const subcommand=positionals[0]?.replace(/^\//,'')
  if (!v.mode && !v.interactive && !v.gui && !v.app && (!v.print || argv[0]===positionals[0]) &&
      (isAdvanced(subcommand) || ['swarm','swarm2'].includes(subcommand))) {
    v.mode=isAdvanced(subcommand) ? subcommand : 'swarm-plus'
    positionals.shift()
    v.print=true
  }
  const repairOnce = v['repair-once'] === true
  if (repairOnce) checkRepairOptions(parsed)
  if (v['review-with'] !== undefined) checkReviewerOptions(parsed)
  if (v.help) {
    out(brand, 'brand')
    out(help)
    return
  }
  const startCheckpoint = v['checkpoint-run'], continueCheckpoint = v['continue-run']
  const checkpointId = startCheckpoint ?? continueCheckpoint
  const recovery = checkpointId === undefined ? null : { id: checkpointId, create: startCheckpoint !== undefined }
  if (recovery && ((startCheckpoint !== undefined && continueCheckpoint !== undefined) ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(checkpointId) ||
      !v.print || !positionals.length || v.write || v.demo || v.review || v.interactive || v.gui || v.from ||
      v.resume || v.save || v.verify || v['dry-run'] || v['auto-skills']))
    throw Error('断点续跑须使用一个有效 UUID 和 -p 原任务，仅支持明确开启的一次性只读 API 任务')
  if (v.brief && v.review) throw Error('--brief 不含议程审核，请去掉 --review 或改用完整会议')
  if (v.brief && v.mode && v.mode !== 'meeting') throw Error('--brief 只用于 meeting 模式')
  if (v.team !== undefined && v.mode === 'single') throw Error('单独对话不使用团队，请切换到协作模式')
  const format = v.json ? 'json' : v['output-format'] || 'text'
  if (!['text', 'json', 'stream-json'].includes(format)) throw Error('未知输出格式')
  const structured = format !== 'text'
  if (v.doctor || (positionals[0] === 'doctor' && positionals.length === 1 && !v.print && !v.interactive && !v.gui)) {
    const { doctor } = await import('./doctor.mjs')
    const result = await doctor({ cwd: realpathSync.native(v.cwd || process.cwd()) })
    if (result.checks.some((item) => item.state === 'error')) process.exitCode = 1
    if (structured) return json(result)
    for (const item of result.checks) out([item.state, item.name, item.detail].join('  '))
    return
  }
  if (positionals[0] === 'tasks' && !v.print && !v.interactive && !v.gui) {
    const cwd = realpathSync.native(v.cwd || process.cwd())
    const tasks = createTaskStore(cwd)
    if (positionals.length === 3 && positionals[1] === 'review' && v.confirm) {
      const result = tasks.review(positionals[2])
      return structured ? json(result) : out('已核对该任务，未重发或重新授权')
    }
    if (positionals.length !== 1 || v.confirm)
      throw Error('请先核对原任务进程和文件改动，再运行 ty tasks review 完整编号 --confirm')
    const result = tasks.list()
    if (result.warning) throw Error(result.warning)
    if (structured) return json(result)
    if (!result.items.length) return out('本项目还没有任务记录')
    const local = { passed: '通过', failed: '未通过', unverified: '未确认' }
    const word = { reviewed: '有结果', skipped: '未执行', unconfirmed: '未确认',
      no_issue_seen: '未发现明显问题', needs_changes: '建议修改', inconclusive: '证据不足' }
    for (const item of result.items)
      out([item.id, new Date(item.started).toLocaleString(), modeNames[item.mode], item.demo ? '演示' : item.write ? '可写' : '只读',
        item.state === 'unconfirmed' ? '回执未确认，勿重发' : item.state, item.completed + '/' + item.calls,
        ...(item.attempts != null ? ['本次尝试 ' + item.attempts + ' · 复用 ' + item.reused + ' · 上报 ' + item.reported] : []),
        (item.total ?? '—') + ' tok',
        ...(item.verification ? ['本地验收：' + local[item.verification]] : []),
        ...(item.independentReview ? ['文字复核：' + word[item.reviewVerdict || item.independentReview]] : []),
      ].join('  '))
    return
  }
  if (v.confirm) throw Error('--confirm 仅用于 ty tasks review')
  if (v['check-http1']) {
    if (!(await networkReport(structured))) process.exitCode = 1
    return
  }
  if (v['list-skills']) {
    const cards = listSkills()
    return structured ? json(cards) : out(skillText(cards))
  }
  if (v.background) return out(chooseBackground())
  let cwd = realpathSync.native(v.cwd || process.cwd())
  if (!statSync(cwd).isDirectory()) throw Error('需要项目文件夹')
  function teamList() {
    const items=teamJournal(cwd).list()
    if(structured) return json({items})
    if(!items.length) return out('当前项目没有 Teamwork 记录')
    for(const row of items) out([row.id,row.demo?'演示':'真实',row.state,
      '里程碑 '+row.completed+'/'+row.milestones,'尝试 '+row.attempts+' 项',
      ...(['paused','interrupted','stopped','uncertain'].includes(row.state) ?
        ['已确认 '+row.confirmed+' 项',row.uncertain && !row.retryAllowed ? '不能重试' : '接续最多新增 '+row.remainingCalls+' 次'] : []),
      ...(row.waitingUntil > Date.now() ? ['下阶段 '+new Date(row.waitingUntil).toLocaleString()] : []),
      ...(row.uncertain ? ['未确认 '+row.uncertain+' 项'] : [])].join(' · '))
  }
  if (v['team-runs']) return teamList()
  function teamReport(id) {
    const result=teamJournal(cwd).report(id,undefined,true)
    if(structured) return json(result)
    out('# Teamwork · '+result.id+' · '+result.state+(result.demo?' · 演示':''))
    out('里程碑 '+result.completed+'/'+result.milestones+' · 未确认 '+result.uncertain+' 项')
    out(safe(result.goal))
    for(const entry of result.entries)out('\n## '+entry.label+'\n\n'+safe(entry.text))
  }
  if (v['team-report']!==undefined) return teamReport(v['team-report'])
  const requested=cliAdvanced(v,cwd)
  const workerPaths=workerTreeOptions(v,requested)
  if (requested?.options.resume && (v.app || v.gui || v.interactive)) throw Error('接续请使用单轮命令，或在控制台选择 Teamwork 记录')
  if(requested && v['continue-team'] && !v.gui && !v.app && !v.interactive) v.print=true
  if (v.usage) {
    if (!v.resume) throw Error('请用 --resume 存档名 --usage 或在交互中输入 /usage')
    const { records } = restore(v.resume, cwd)
    const usage = summarizeUsage(records)
    const groups = [...new Set(records.map((n) => n.provider))].map((provider) => ({
      provider,
      usage: summarizeUsage(records.filter((n) => n.provider === provider)),
    }))
    if (structured) return json({ version: 1, usage, groups })
    out(usageLine(usage))
    for (const group of groups) out('@' + group.provider + '   ' + usageLine(group.usage))
    return
  }
  const providers = services()
  if (v['codex-home']) {
    const entries = v['codex-home'].map((raw) => {
      const split = raw.indexOf('=')
      if (split < 1) throw Error('请使用 --codex-home 别名=本机目录')
      return { alias: raw.slice(0, split), path: raw.slice(split + 1) }
    })
    const ids = registerCodexHomes(providers, entries)
    return structured
      ? json({ registered: ids })
      : out('已登记 · ' + ids.join('、') + '。请在多账号会议中检查登录。')
  }
  if (v['codex-https'])
    for (const item of providers.values()) if ((item.parent || item.id) === 'codex') item.codexHttps = true
  if (v.accounts) checkAccounts(v.accounts, providers)
  const clean = (s) => safe(redact(s, providers))
  const reviewer = v['review-with'] === undefined ? null : reviewerRoute(v['review-with'], v.provider, providers, clean)
  if (v['list-providers']) return structured ? json(listProviders(providers)) : out(providerText(providers))
  if (v['codex-status'] !== undefined) {
    const query = quotaRequest(v['codex-status'], providers)
    const queue = accountQueue(
      providers,
      () => {},
      () => {},
    )
    const stop = () => queue.stop()
    process.once('SIGINT', stop)
    try {
      await queue.perform(query, cwd)
      await queue.done
      return printQuota(providers, queue, query, structured)
    } finally {
      process.removeListener('SIGINT', stop)
    }
  }
  if (v.login) {
    const controller = new AbortController()
    const stop = () => controller.abort()
    process.once('SIGINT', stop)
    try {
      err('使用独立 Codex 配置。若尚未登录，请在打开的官方页面中核对身份。')
      const info = await login(providers, 'login', v.login, controller.signal)
      return structured ? json(info) : out(info.id + ' · ' + info.auth)
    } finally {
      process.removeListener('SIGINT', stop)
    }
  }
  if (v.app) v.gui = true
  if (!v.gui && (v.port !== undefined || v['no-open']))
    throw Error('--port 和 --no-open 需配合 --gui 或 --app 使用')
  const guiPort = (value) => {
    if (value === undefined || value === '') return 0
    if (!/^\d{1,5}$/.test(value) || Number(value) > 65535) throw Error('端口必须是 0 到 65535 之间的整数')
    return Number(value)
  }
  const initialPort = guiPort(v.port)
  const interactive = !!(
    v.gui ||
    v.interactive ||
    (!v.print && !positionals.length && process.stdin.isTTY && !v['dry-run'] && !structured)
  )
  if (interactive && !process.stdin.isTTY && ((v.review && !v.gui) || v.write))
    throw Error('管道交互无法确认权限或议程，请使用真实终端')
  if (interactive && (structured || v.print || v.save || positionals.length || v['dry-run']))
    throw Error('交互模式请直接输入命令，用 /save 保存')
  if (v.verify !== undefined && (interactive || !v.write || !['check', 'tests'].includes(v.verify) || (!v.print && !positionals.length)))
    throw Error('--verify check|tests 只用于显式 --write 的一次性命令；不会默认执行项目测试')
  if (interactive && v.from !== undefined) throw Error('请用 -p 指定任务，或从图形控制台的对话交接窗口带入')
  if (!interactive && v.review && !v['dry-run']) throw Error('确认计划需要交互模式，请使用 -i --review')
  const session = makeSession(status(providers))
  const team = v.team === undefined ? undefined : teamRoster(v.team.split(','), providers)
  if (team?.length === 2 && v.extra) throw Error('使用 --extra 时请为 --team 提供第三个账号')
  const initialTeam = { provider: v.provider, model: v.model, team, agent: v.agent }
  let config = setup(session.config, { ...v, team }, providers)
  let mode = requested ? 'swarm' : v.mode || (v.brief ? 'meeting' : 'swarm'),
    brief = !!v.brief,
    extra = !!v.extra || team?.length === 3,
    demo = !!v.demo,
    write = !!v.write,
    review = !!v.review,
    autoSkills = !!v['auto-skills'],
    skills = (v.skill || []).flatMap(splitNames)
  if (!Object.hasOwn(modes, mode)) throw Error('未知模式，请使用 single、parallel、swarm 或 meeting')
  const ceilings = checkedLimits({
    maxCalls: numeric(v, 'max-calls'),
    tokenBudget: numeric(v, 'token-budget'),
    timeout: numeric(v, 'timeout'),
  })
  let limits = ceilings
  let advancedDefault = requested
  if (requested && !requested.options.resume) {
    const plan = compileAdvanced(requested.mode, requested.options, extra)
    // Keep an explicit startup plan stable if regular team settings change later.
    if (plan.spec.workers) requested.options.workers = plan.spec.workers
  }
  let prior = '',
    priorAudience = [],
    historyStart = 0,
    turns = [],
    records = []
  // Changing the next model input must never destroy scrollback or handoff sources.
  const context = () => [prior, history(turns.slice(historyStart))].filter(Boolean).join('\n\n').slice(-15000)
  const audiences = new WeakMap()
  const recipientsAt = (ids) => [...new Set(ids)].map(id => [id, historyRoute(providers.get(id))])
  function stillPresent(pairs) {
    return new Set(pairs.filter(([id, key]) => key && historyRoute(providers.get(id)) === key).map(([id]) => id))
  }
  function historyAudience() {
    const sets = turns.slice(historyStart).filter(t => t.state === 'done' && !t.demo).slice(-5)
      .map(t => stillPresent(audiences.get(t) || []))
    if (prior) sets.unshift(stillPresent(priorAudience))
    return sets.length ? [...sets[0]].filter(id => sets.every(set => set.has(id))) : []
  }
  function resume(name) {
    const data = restore(name, cwd)
    prior = data.context
    // Older saved context does not prove who received it. Never infer consent from usage rows.
    priorAudience = []
    historyStart = 0
    records = data.records
    turns = []
    write = false
  }
  if (v.resume) {
    resume(v.resume)
    write = !!v.write
  }
  let active = null,
    gui = null,
    revision = 0,
    problem = '',
    cards = [],
    catalogStatus = {},
    opening = false
  let notifyDesktop
  let buildWarning
  function changed() {
    revision++
    gui?.publish()
    notifyDesktop?.()
  }
  // Project history and model choices are kept in memory for this CLI only.
  // Demo mode stays global, and a pending write grant never travels.
  const sessions = new Map()
  const accounts = accountQueue(providers, changed, (e) => report(e))
  let codexPreset
  const initialSettings = { mode, brief, extra, review, limits }
  const workspaces = createWorkspaces(cwd, {
    busy: () => !!active || !!accounts.pending,
    changed,
    turns: (id) => (id === workspaces.current.id ? turns.length : sessions.get(id)?.turns.length || 0),
    select(next, previous) {
      if (rl.line?.trim()) throw Error('终端还有未发送的输入，未切换工作区。请处理后重新打开目录')
      const target = sessions.get(next.id) || {
        ...initialSettings,
        config: setup(session.config, initialTeam, providers),
        prior: '',
        priorAudience: [],
        historyStart: 0,
        turns: [],
        records: [],
        skills: [],
        autoSkills: false,
      }
      sessions.set(previous.id, {
        advancedDefault,
        limits,
        config,
        mode,
        brief,
        extra,
        review,
        prior,
        priorAudience,
        historyStart,
        turns,
        records,
        skills,
        autoSkills,
      })
      sessions.delete(next.id)
      advancedDefault=target.advancedDefault || null
      ;({ config, mode, brief, extra, review, prior, priorAudience, historyStart, turns, records, skills, autoSkills, limits } = target)
      cwd = next.path
      codexPreset = readRoster(next.id)
      problem = ''
      write = false
      out('当前工作区  ' + clean(cwd) + '  ·  已恢复 ' + turns.length + ' 轮  ·  只读', 'info')
    },
  })
  const bridge = createBridge({
    project: () => workspaces.current,
    providers,
    turns: () => turns,
    changed,
    busy: () => !!active || workspaces.picking || !!accounts.pending,
    recording: !!v['record-handoff'],
  })
  bridge.state()
  if (interactive) codexPreset = readRoster(workspaces.current.id)
  function snapshot() {
    const state = guiSnapshot({
      revision,
      cwd,
      config,
      providers: listProviders(providers, accounts),
      mode,
      brief,
      extra,
      write,
      review,
      autoSkills,
      skills,
      limits,
      demo,
      records,
      turns,
      active,
      clean,
      problem,
      contextLength: context().length,
      cards,
      ...catalogStatus,
      strictH1: providers.get('codex')?.strictH1,
    })
    return {
      ...state,
      ...(buildWarning && { buildWarning }),
      executionPreview: executionPreview(state, clean),
      ...(advancedDefault && {advancedDefault: (() => {
        const plan=compileAdvanced(advancedDefault.mode,advancedDefault.options,extra)
        return {mode:advancedDefault.mode,calls:plan.calls,roles:plan.roles}
      })()}),
      pausing: !!active?.pause.signal.aborted,
      historyAudience: historyAudience().filter(id => routeLabel(id, 'provider', clean)),
      ceilings,
      bridge: bridge.state(),
      workspace: workspaces.snapshot(),
      accountPending: accounts.pending,
      accountOperation: accounts.operation,
      codexPreset,
    }
  }
  function cancel() {
    if (!active || active.controller.signal.aborted) return
    active.controller.abort()
    if (!structured) err('已请求停止，等待确认', 'warn')
    changed()
  }
  function approve(plan, gate = 'plan') {
    const run = active
    run.controller.signal.throwIfAborted()
    run.gate = gate
    if (gate === 'plan') run.send?.({ gate: plan })
    if (gate === 'plan' && run.turn?.flow && process.stdin.isTTY) out(clean(plan))
    out(
      gate === 'plan'
        ? '等待审核 · /approve 通过，/approve 新内容 修订，/stop 取消'
        : '等待本机终端确认写入 · /approve-write 或 /stop',
      'warn',
    )
    return new Promise((resolve, reject) => {
      const timer = setTimeout(cancel, 900000)
      const finish = () => {
        clearTimeout(timer)
        run.approve = null
        run.gate = null
        changed()
        run.controller.signal.removeEventListener('abort', abort)
      }
      const abort = () => {
        finish()
        reject(Error('已取消审批'))
      }
      run.controller.signal.addEventListener('abort', abort, { once: true })
      run.approve = (value) => {
        finish()
        resolve(value || plan)
      }
      changed()
    })
  }
  async function run(prompt, override, room = false, material, intent, advanced) {
    const direct = !advanced && !room && route(prompt, status(providers))
    if (reviewer && (direct || interactive || intent || room || material || override || context()))
      throw Error('--review-with 不支持点名、历史、附件或临时分工')
    if (repairOnce && (direct || interactive || intent || room || material || override || context()))
      throw Error('--repair-once 不能使用点名、会话历史、附件或临时分工')
    if (!advanced && !room && !direct && /^@[\w\p{Script=Han}-]+(?:\s|$)/u.test(prompt)) throw Error('未找到点名账号')
    const selected = advanced?.mode || (direct ? 'single' : override || mode)
    const requestedWrite=write
    write=false
    let schedule
    if (advanced) {
      if (recovery || repairOnce || reviewer) throw Error('高级模式不能混用单轮验证或断点参数')
      const prepared=prepareAdvanced({...advanced,prompt:prompt || (v['dry-run'] && !advanced.options.resume?'高级执行预览':'')},
        {cwd,extra,material,maxCalls:limits.maxCalls,demo})
      schedule=prepared.plan
      prompt=prepared.prompt
    }
    const roster = room ? setup(config, { team: room.team }, providers) : structuredClone(config)
    for (const [role,id] of Object.entries(schedule?.routes || {})) {
      if(!providers.has(id)) throw Error('选中的高级成员账号不存在，请重新配置')
      if(roster[role].provider!==id) roster[role]={...roster[role],provider:id,model:''}
    }
    if (direct) {
      prompt = direct.text
      if (roster.single.provider !== direct.id)
        roster.single = { ...roster.single, provider: direct.id, model: '', task: '' }
    }
    const activeRoles=schedule?.roles || graph(selected, room ? room.team.length === 3 : extra,
      selected === 'meeting' && (room ? room.brief : brief)).flat()
    const recipients = activeRoles.map(id => roster[id].provider)
    const previousAudience = historyAudience()
    const isolateContext = !demo && (!!schedule || intent?.isolated === true ||
      (interactive && intent?.isolated !== false && !!context() && recipients.some(id => !previousAudience.includes(id))))
    const data = {
      id: randomUUID(),
      prompt: prompt || (demo || v['dry-run'] ? '离线工作流检查' : ''),
      config: roster,
      skills,
      autoSkills,
      mode: selected,
      extra: room ? room.team.length === 3 : extra,
      brief: selected === 'meeting' && (room ? room.brief : brief),
      demo: demo || !!v['dry-run'],
      write:requestedWrite,
      review,
      ...limits,
      context: demo || isolateContext ? '' : context(),
    }
    if (interactive && !process.stdin.isTTY && ((review && !gui) || data.write))
      throw Error('管道交互无法确认权限或议程，请使用真实终端')
    if (!data.prompt.trim()) throw Error('请提供任务内容')
    const { controller, notes } = active
    const { signal } = controller
    const checked = new Set()
    for (const id of activeRoles) {
      const setting = roster[id]
      const p = providers.get(setting.provider)
      if (!data.demo && p?.parent === 'codex' && (room || p.auth !== 'chatgpt') && !checked.has(p.id)) {
        await login(providers, 'check', p.alias, signal)
        if (room && p.auth !== 'chatgpt') throw Error('该账号需要用 ChatGPT 登录，未启动会议')
        checked.add(p.id)
      }
      if (!setting.model && p?.model) setting.model = p.model
    }
    const request = validate(data, providers, { material, schedule })
    if(workerPaths) request.workerTrees=await prepareWorkerTrees(cwd,workerPaths,request,undefined,signal)
    const plan = planView(request)
    if (reviewer) {
      if (plan.calls !== 1 || request.jobs[0]?.[0]?.provider.id !== v.provider)
        throw Error('--review-with 需要一个明确的生成成员')
      plan.reviewLimit = 1
      plan.reviewProvider = reviewer.provider
    }
    if (repairOnce) {
      const job = request.jobs[0]?.[0]
      if (plan.calls !== 1 || job?.id !== 'single' || job.write !== true ||
          job.provider.protocol !== 'cli' || job.provider.id !== v.provider)
        throw Error('--repair-once 只允许同一个可写的本机 CLI 成员')
      plan.repairLimit = 1
    }
    if (v['dry-run']) {
      const missing = status(providers)
        .filter((p) => !p.ready && request.jobs.flat().some((n) => n.provider.id === p.id))
        .map((p) => p.id)
      const blocked = status(providers).filter((p) => missing.includes(p.id) && p.blockedReason)
        .map((p) => p.id + ' · ' + p.blockedReason)
      const analysis = { ...plan, preview: true, writeRequested: !!data.write, missing, blocked }
      return structured
        ? json(analysis)
        : out(
            '预览 · 未发起模型调用或写入\n' +
              readablePlan(plan) +
              (missing.length ? '\n尚未就绪 · ' + missing.join(', ') : '') +
              (blocked.length ? '\n' + blocked.join('\n') : ''),
          )
    }
    if (!demo && interactive && request.write && !signal.aborted) {
      out('确认本轮写入 ' + cwd + ' ？输入 /approve-write 允许，/stop 取消')
      await approve('write', 'write')
    }
    const save = v.save ? reserve(v.save, cwd) : null
    let turn = schedule ? createAdvancedTurn(data,request) : createTurn(data)
    turn.skills = [...skills]
    if (material?.reference) {
      turn.sources = material.reference.map(({ id, source, label }) => ({ id, source, label }))
    }
    if (material) turn.attachments = material.files
    let taskWarning, verification, independentReview, reviewStarted, recoveryUnconfirmed = false
    const attempted = new Set()
    let repairStarted
    function accepted() {
      active.turn = turn
      active.brief = data.brief
      active.accepted?.resolve({ ok: true, turnId: turn.id })
      changed()
      if (format === 'stream-json') json({ type: 'run', id: data.id, demo, ...plan })
      if (turn.flow?.teamId && !structured) err('Teamwork · 目标和成果明文保存在本机 · '+turn.flow.teamId,'info')
      if (!structured) (interactive ? out : err)((demo ? '离线试运行 · ' : '') + readablePlan(plan), 'info')
      if (repairOnce && !structured)
        err('已允许本轮用同一成员额外修复至多 1 次并复验，可能产生费用。', 'warn')
    }
    function send(e) {
      const event = { ...e }
      for (const key of ['text', 'log', 'error', 'gate', 'skillChoice', 'autoSkill'])
        if (event[key]) event[key] = clean(event[key])
      if(event.label) event.label=clean(event.label)
      if(event.flow?.goal) event.flow.goal=clean(event.flow.goal)
      if(event.flow && !structured && (event.flow.goal || event.flow.due>Date.now()))
        err(event.flow.goal ? '里程碑 '+event.flow.milestone+' · '+event.flow.goal :
          '下阶段 '+new Date(event.flow.due).toLocaleString(),'info')
      turn = reduceTurn(turn, event)
      active.turn = turn
      gui?.publish()
      if (format === 'stream-json') json({ type: 'event', runId: data.id, ...event })
      if (!structured && event.id) {
        const n = turn.nodes[event.id]
        const who = (n.label || jobLabel(selected, event.id)) + ' @' + n.provider
        if (event.state === 'running') err('› ' + who + ' 运行中', 'info')
        if (event.log) {
          const limit = process.stderr.isTTY
            ? Math.max(28, (process.stderr.columns || 90) - who.length - 18)
            : 440
          const summary = event.log.replace(/\s+/g, ' ')
          err('  ' + who + ' · ' + summary.slice(0, limit) + (summary.length > limit ? '…' : ''), 'muted')
        }
        if(event.reused) err('复用已保存结果 · '+who,'muted')
        else if (event.state === 'done' || event.state === 'failed') {
          err(
            (event.state === 'done' ? '✓ ' : '× ') +
              who +
              '  ' +
              ((n.ended - n.started) / 1000).toFixed(2) +
              's  ' +
              (demo ? '' : compactUsage(summarizeUsage([n]))),
            event.state === 'done' ? 'success' : 'error',
          )
          if (n.error) err(n.error, 'error')
          if (n.verdict) err('核验结论 · '+({pass:'通过',revise:'需修订',blocked:'阻断'}[n.verdict]||'未确认'),'info')
          if (interactive && n.text) out((n.state==='done'?'':'【未完成片段】\n')+n.text)
        }
      }
    }
    try {
      active.send = send
      verification = await executeTask(request, {
        id: data.id, cwd, services: providers, signal, send, approve, getNotes: () => notes, accepted,
        pauseSignal:active.pause.signal,
        verificationKind: v.verify, recovery, repairOnce, repairMaxCalls: data.maxCalls,
        afterVerification: reviewer ? async (local, confirmAttempt) => {
          const spent = summarizeUsage(Object.values(turn.nodes)).total
          independentReview = v.verify && local?.state !== 'passed'
            ? { provider: reviewer.provider, model: reviewer.model, scope: 'task-and-answer-only', state: 'skipped', reason: 'local-verification' }
            : await reviewAnswer(reviewer, {
                task: data.prompt, answer: turn.nodes.single?.text, clean, signal, timeout: request.timeout,
                canSpend: !request.tokenBudget || (spent != null && spent < request.tokenBudget),
                onAttempt() {
                  confirmAttempt()
                  if (!structured) err('独立复核 · 仅任务文字和答案 → @' + reviewer.provider, 'info')
                  attempted.add('independentReview')
                  reviewStarted = Date.now()
                },
              })
          return independentReview
        } : undefined,
        onAttempt(id) {
          attempted.add(id)
          if (id === 'repair') repairStarted = Date.now()
        },
        warn(message) {
          taskWarning = message
          if (!structured) err(message, 'warn')
          problem = message
          changed()
        },
      })
      signal.throwIfAborted()
      send({ end: 'done' })
    } catch (e) {
      if (!active.turn) throw e
      recoveryUnconfirmed = e.name === 'UnconfirmedRun'
      // The pending receipt is stronger evidence than the local stop request.
      send(terminalRunFailure(e, signal.aborted, clean))
    }
    // A repair is a distinct executor attempt, not another generated answer.
    // Its fixed-size observation participates in both totals, never in history.
    const repair = verification?.repair
    const accounting = { ...turn.nodes }
    // Policy may reserve a repair before the journal has confirmed it.
    // Count only a dispatch that reached the executor's attempt boundary.
    if (repairOnce && attempted.has('repair')) {
      accounting.repair = {
        provider: roster.single.provider,
        model: roster.single.model,
        state: repair?.state === 'rechecked' ? 'done' : 'failed',
        started: repairStarted ?? Date.now(),
        ended: Date.now(),
        tokens: repair?.usage?.total ?? null,
      }
    }
    if (attempted.has('independentReview')) accounting.independentReview = {
      provider: reviewer.provider, model: reviewer.model,
      state: independentReview?.state === 'reviewed' ? 'done' : 'failed',
      started: reviewStarted, ended: Date.now(), tokens: independentReview?.usage?.total ?? null,
    }
    const nodes = Object.values(accounting)
    // Simulated nodes are still useful progress, but not provider usage.
    const providerAccounting = turn.demo ? {} : accounting
    const providerAttempts = turn.demo ? new Set() : attempted
    const usage = summarizeUsage(Object.values(providerAccounting))
    if (isolateContext && turn.state === 'done') {
      prior = ''
      priorAudience = []
      historyStart = turns.length
    }
    if (turn.state === 'done' && !turn.demo) audiences.set(turn, recipientsAt(
      Object.values(turn.nodes).filter(n=>n.state==='done' && !n.selector).map(n=>n.provider)))
    turns.push(turn)
    const handoffId = ['paused','unconfirmed'].includes(turn.state) ? null : bridge.finish(turn)
    if (handoffId && !structured) err('已留痕 · ty bridge read ' + handoffId, 'muted')
    if (bridge.state().error && !structured) err(bridge.state().error, 'error')
    if (!demo) records.push(...reportRows(nodes.filter(n => !n.reused), clean))
    const result = {
      version: 1,
      type: 'result',
      id: turn.id,
      mode: selected,
      brief: data.brief,
      demo,
      state: turn.state,
      ...(turn.flow && {flow:turn.flow}),
      ...(workerPaths && {isolatedWriters:true}),
      ...(recovery && { recovery: { checkpointId, state: recoveryUnconfirmed ? 'unknown' : turn.state === 'done' ? 'complete' : 'stopped',
        reused: nodes.filter(n => n.reused === true).length } }),
      ...(taskWarning && { taskWarning }),
      error: turn.error,
      usage,
      usageAccounting: executionUsage(providerAccounting, providerAttempts, recoveryUnconfirmed),
      sessionUsage: summarizeUsage(records),
      ...(handoffId && { handoffId }),
      ...(bridge.state().error && { handoffError: bridge.state().error }),
      ...(turn.sources && { sources: turn.sources }),
      nodes: turn.nodes,
      output: outputNodes(turn)
        .filter((n) => n.state === 'done' && (!turn.flow || turn.state==='done'))
        .map((n) => n.text || '')
        .filter(Boolean)
        .join('\n\n'),
      ...(turn.state !== 'done' && {
        partialOutput: outputNodes(turn)
          .filter((n) => n.state !== 'done' && n.text)
          .map((n) => n.text)
          .join('\n\n'),
      }),
      verification: verification?.state ?? 'unverified',
      ...(verification && { verificationDetail: verification }),
      ...(independentReview && { independentReview }),
    }
    if (save) save(clean(context()).slice(-15000), records.slice(-500))
    if (structured) json(result)
    else {
      if (!interactive && result.output) out(result.output)
      if(turn.state==='paused') err('里程碑已保存。接续命令 /teamwork --resume '+turn.flow.teamId,'info')
      if (turn.error) err(turn.error, 'error')
      if (recovery) {
        const { currentExecution } = result.usageAccounting
        err('当次尝试 ' + currentExecution.attempts + ' 项；复用 ' + result.recovery.reused + ' 项。Token 统计为本轮累计已上报值。', 'info')
        if (recoveryUnconfirmed) err('未确认的调用用量未知，不能据此推断费用。', 'warn')
      }
      if (repair) {
        const state = {
          'not-needed': '无需修复', skipped: '未启动修复', 'scope-changed': '验收范围发生变化',
          cancelled: '已取消', failed: '修复未完成', rechecked: '已再次执行检查',
        }[repair.state] || '修复状态未确认'
        err('初次验收 · ' + repair.initial.message, 'info')
        const dispatched = attempted.has('repair')
        err('修复成员尝试 ' + Number(dispatched) + '/1 · ' + state +
          (dispatched ? ' · 已上报 Token ' + num(repair.usage?.total) : ''), 'info')
      }
      if (verification) err('本地验收 · ' + verification.message, verification.state === 'passed' ? 'success' : 'warn')
      if (independentReview) {
        const names = { no_issue_seen: '未发现明显问题', needs_changes: '建议修改', inconclusive: '证据不足',
          'local-verification': '本地验收未通过', budget: '阈值已达或用量未上报', 'missing-or-too-long': '复核材料缺失或过长',
          cancelled: '已取消', 'no-valid-review': '复核结果未确认' }
        err('文字复核 · ' + (names[independentReview.verdict || independentReview.reason] || '未确认'), 'info')
        for (const finding of independentReview.findings || []) err('  ' + finding, 'info')
      }
      err(demo ? '离线示例 · 不计入用量' : usageLine(usage), demo ? 'muted' : 'info')
    }
    if (!interactive && turn.state !== 'done') process.exitCode = turn.state === 'paused'?4:turn.state === 'stopped' ? 130 : recoveryUnconfirmed ? 3 : 1
    else if (!interactive && ((v.verify && !data.demo && verification?.state !== 'passed') ||
      (reviewer && independentReview?.state !== 'reviewed'))) process.exitCode = 2
  }
  async function start(prompt, override, room = false, material, intent, advanced) {
    if (active) throw Error('已有运行中的任务')
    problem = ''
    active = {
      controller: new AbortController(),
      pause: new AbortController(),
      notes: [],
      material,
      accepted: intent ? Promise.withResolvers() : null,
    }
    changed()
    try {
      await run(prompt, override, room, material, intent, advanced)
    } catch (error) {
      active.accepted?.reject(error)
      throw error
    } finally {
      active = null
      changed()
    }
  }
  if (!interactive) {
    let prompt = positionals.join(' ').trim()
    if (!prompt && !process.stdin.isTTY && !v['dry-run'] && !requested?.options.resume) {
      process.stdin.setEncoding('utf8')
      for await (const chunk of process.stdin) {
        prompt += chunk
        if (prompt.length > 32000) throw Error('任务过长')
      }
    }
    process.on('SIGINT', cancel)
    try {
      const reference = v.from !== undefined ? await bridge.from(v.from) : null
      await start(
        prompt.trim(),
        undefined,
        false,
        reference ? { files: [], images: [], text: '', reference } : undefined,
        undefined, requested,
      )
    } finally {
      process.removeListener('SIGINT', cancel)
    }
    return
  }
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: !!process.stdin.isTTY && !!process.stdout.isTTY,
    historySize: 0,
    crlfDelay: Infinity,
  })
  const show = () => {
    if (rl.closed) return
    rl.setPrompt(
      renderPrompt({
        mode: advancedDefault?.mode || mode,
        brief,
        write,
        active: !!active,
        waiting: !!active?.approve,
        demo,
        width: process.stdout.columns,
        color: !!process.stdout.isTTY,
      }),
    )
    if (process.stdin.isTTY && process.stdout.isTTY) rl.prompt()
  }
  const report = (e) => {
    problem = clean(e.message)
    err(problem, 'error')
    changed()
  }
  const showContext = () => {
    const turn = active?.turn
    if (turn?.flow) return out(modeNames[turn.mode]+' · 第 '+turn.flow.phase+' 批 · 上限 '+turn.flow.max+' 次','info')
    if (!turn && advancedDefault) {
      const plan = compileAdvanced(advancedDefault.mode, advancedDefault.options, extra)
      const estimate = advancedPreview(plan, {config, providers:status(providers), skills, autoSkills})
      out(advancedNames[advancedDefault.mode]+' · 最多 '+estimate.calls+' 次成员调用 · 仅本轮输入 · '+
        (write && !demo ? '最终成员可写' : '只读')+(review?' · 人工审核':''),'info')
      for (const {role,id,model,pick} of estimate.participants)
        out('  '+role.padEnd(7)+' @'+id+(model?' ['+model+']':'')+(pick?' · 自动选择':''))
      if(advancedDefault.mode==='teamwork') out('Teamwork 的目标与阶段产出明文保存在本机','info')
      return
    }
    const target = turn?.mode || mode
    const isBrief = target === 'meeting' && (turn ? turn.brief : brief)
    const hasExtra = turn ? !!turn.nodes.extra : extra
    const picks = turn
      ? Object.keys(turn.nodes).filter((id) => id.startsWith('pick_')).map((id) => id.slice(5))
      : autoSkillRoles(target, hasExtra, isBrief, config, skills, autoSkills)
    const count = turn ? Object.keys(turn.nodes).length : executionGraph(target, hasExtra, isBrief).flat().length + picks.length
    const gate = review && ['swarm', 'meeting'].includes(target) ? '  ·  人工审核' : ''
    const permission = (active?.turn?.write || write) && !demo ? '最终成员可写' : '只读'
    out(modeLabel(target, isBrief) + '  ·  ' + count + ' 次成员调用  ·  ' + permission + gate, 'info')
    for (const key of graph(target, hasExtra, isBrief).flat()) {
      const n = active?.turn?.nodes?.[key] || config[key]
      const label = roleName(target, key).split(' · ')[0]
      const tag = n.model ? ' [' + n.model + ']' : ''
      out(
        '  ' +
          key.padEnd(7) +
          ' ' +
          label +
          '  @' +
          n.provider +
          tag +
          (n.skills?.length
            ? '  ·  ' + n.skills.join(', ')
            : picks.includes(key)
              ? '  ·  自动选择' + (n.autoSkill ? ' ' + n.autoSkill : '')
              : n.autoSkills === false
                ? '  ·  自动选择已停用'
                : ''),
      )
    }
    out('上下文 ' + context().length + '/15000 字符 · 全员 Skills ' + (skills.join(', ') || '无'), 'muted')
    out('按职责自动选技能 · ' + (autoSkills ? '开，增加 ' + picks.length + ' 次选择调用' : '关'), 'muted')
  }
  let running = null
  let exiting = false
  function beginRoom(data, material, intent) {
    if (active || write || accounts.pending || workspaces.picking || exiting)
      throw Error('请先结束当前任务或登录，并关闭待确认的写入权限')
    if (data.brief && review) throw Error('已启用议程审核，请选择完整会议或先关闭议程审核')
    if (!demo && data.team.some((id) => accounts.health(id)?.state === 'signed-out'))
      throw Error('所选账号最近一次检测时未登录，请先授权并重新测活')
    return start(data.topic.trim(), 'meeting', data, material, intent)
  }
  function codexAction(data, material, intent) {
    validateRoomRequest(data, workspaces.current.id, providers, demo)
    if (data.action === 'cancel' || data.action === 'copy') return accounts.perform(data, cwd)
    if (active || write || accounts.pending || workspaces.picking || exiting)
      throw Error('请先结束当前任务或登录，并关闭待确认的写入权限')
    if (data.action === 'save') {
      codexPreset = saveRoster(workspaces.current.id, data)
      changed()
      return { ok: true }
    }
    if (data.action === 'meet') {
      if (rl.line?.trim()) throw Error('终端中还有未发送的输入，请先处理')
      const task = beginRoom(data, material, intent)
        .catch(report)
        .finally(() => {
          if (running === task) running = null
          if (!rl.closed) show()
        })
      running = task
      show()
      return active.accepted.promise
    }
    return accounts.perform(data, cwd)
  }
  async function serve(port, open, app = false) {
    if (opening) throw Error('图形控制台正在启动')
    if (gui && port && port !== gui.port) throw Error('请先输入 /gui off，再指定其他端口')
    if (!gui) {
      opening = true
      try {
        const { startGui } = await import('./gui-server.mjs')
        const build = inspectUi()
        buildWarning = build.state !== 'ok' ? build.detail : ''
        catalogStatus = autoSkillStatus()
        try {
          cards = listSkills()
        } catch {
          cards = []
        }
        gui = await startGui({
          port,
          read: snapshot,
          bridgeAction: bridge.request,
          onSkillCatalog({skills: next, autoCandidates, autoError}) {
            cards=next
            catalogStatus={autoCandidates,autoError}
          },
          controlAction: (command) => consoleControl(command, {
            cwd, providers, ceilings, changed,
            busy: !!active || write || workspaces.picking || !!accounts.pending || exiting,
            saveLimits: (next) => { limits = next },
            readTeam: () => ({ mode, extra, brief, review, config, skills, autoSkills, limits }),
            availableAccounts: () => listProviders(providers, accounts),
            checkSkills: (names, automatic) => {
              loadSkills(names)
              if (automatic) {
                const checked = autoSkillStatus()
                if (checked.autoError) throw Error(checked.autoError)
                catalogStatus = checked
              }
            },
            setTeam: (next) => {
              advancedDefault=null
              ;({ mode, extra, brief, review, config, skills, autoSkills, limits } = next)
              write = false
            },
          }),
          acceptReference: bridge.accept,
          dispatch: (line, material, intent) => receive(line, true, material, intent),
          codexAction,
          workspaceAction: async (data) => {
            if (data.action !== 'external' && rl.line?.trim()) throw Error('终端中还有未发送的输入，请先处理')
            const result = await workspaces.perform(data)
            if (result.switched) show()
            return result
          },
        })
        if (exiting) {
          await closeGui()
          return
        }
      } finally {
        opening = false
      }
    }
    out('图形控制台  ' + gui.url, 'info')
    if (buildWarning) err(buildWarning, 'warn')
    if (open) openGuiWindow(gui.url, app)
  }
  async function closeGui() {
    const current = gui
    gui = null
    await current?.close()
  }
  function handle(line, material, intent, remote = false) {
    const [cmd, ...args] = line.split(/\s+/)
    const value = line.slice(cmd.length).trim()
    if (cmd === '/projects' || cmd === '/pwd' || (cmd === '/cd' && !value)) {
      if (cmd !== '/projects') return out(clean(cwd), 'info')
      workspaces
        .snapshot()
        .items.forEach((item, index) =>
          out(
            (index === 0 ? '● ' : '  ') + (index + 1) + '  ' + clean(item.path) + ' · ' + item.turns + ' 轮',
          ),
        )
      return
    }
    if (['/cd', '/folder', '/desktop', '/shell', '/switch'].includes(cmd)) {
      const arg = value.replace(/^(["'])(.*)\1$/, '$2')
      if (cmd === '/folder' && arg) throw Error('用 /folder 选取目录，或用 /cd 路径')
      const run = (action, payload = {}) =>
        workspaces.perform({ source: workspaces.current.id, action, payload }).then((result) => {
          if (result.opened) out('已请求在当前工作区打开终端', 'info')
          if (result.cancelled) out('已取消选择')
          if (result.switched === false) out(clean(cwd), 'info')
        })
      if (cmd === '/shell') return run('external', { kind: arg || 'powershell' })
      if (cmd === '/folder') return run('pick')
      if (cmd === '/desktop') return run('create', { name: arg })
      if (cmd === '/cd') return run('open', { path: arg })
      const item = workspaces.snapshot().items[Number(arg) - 1]
      if (!item) throw Error('请先用 /projects 查看序号')
      return run('switch', { id: item.id })
    }
    if (cmd === '/gui' || cmd === '/app') {
      if (value === 'off') return closeGui().then(() => out('已关闭图形控制台，终端会话继续。', 'info'))
      return serve(guiPort(value), !v['no-open'], cmd === '/app')
    }
    if (cmd === '/quit' || cmd === '/exit') {
      exiting = true
      cancel()
      rl.close()
      return
    }
    if (cmd === '/help') {
      out(brand, 'brand')
      out(replHelp)
      return
    }
    if(cmd==='/team-runs') return teamList()
    if(cmd==='/team-report') return teamReport(value)
    if(cmd==='/pause'){
      if(value || active?.turn?.mode!=='teamwork' || active.gate || active.turn.nodes.final.started)
        throw Error('仅能在 Teamwork 交付前请求阶段暂停')
      active.pause.abort()
      changed()
      return out('已请求暂停，当前批次结束后保存进度')
    }
    if (cmd === '/stop') {
      accounts.stop()
      cancel()
      return
    }
    if (cmd === '/usage') {
      const nodes =
        active?.turn && !active.turn.demo
          ? [...records, ...reportRows(Object.values(active.turn.nodes), clean)]
          : records
      out(usageLine(summarizeUsage(nodes)), 'info')
      for (const provider of new Set(nodes.map((n) => n.provider)))
        out(
          '@' + provider + '   ' + compactUsage(summarizeUsage(nodes.filter((n) => n.provider === provider))),
        )
      return
    }
    if (cmd === '/context' || cmd === '/status') {
      showContext()
      return
    }
    if (cmd === '/approve' || cmd === '/approve-write') {
      decideTerminalApproval(active, cmd, value)
      return
    }
    if (cmd === '/note') {
      const t = active?.turn
      if (t?.mode !== 'meeting' || t.nodes.final.started) throw Error('当前没有可发言的会议')
      const match = /^@(all|review|extra|build|final)\s+(.+)$/su.exec(value)
      if (!match || active.notes.length >= 8 || match[2].length > 1000)
        throw Error('用法 /note @all 文本，每场最多 8 条，每条 1000 字符')
      const target = match[1]
      const lastRound = active.brief ? 'critique_' : 'reply_'
      if (target !== 'all' && (!t.nodes[target] || t.nodes[lastRound + target]?.started))
        throw Error('这个角色没有后续发言机会')
      const note = { target, text: clean(match[2]), noteId: randomUUID(), at: Date.now() }
      if (material) {
        const inputs = [active.material, ...active.notes.map((n) => n.material), material].filter(Boolean)
        const files = inputs.flatMap((item) => item.files)
        if (
          files.length > 6 ||
          files.reduce((sum, file) => sum + file.size, 0) > 24 * 1024 * 1024 ||
          inputs.reduce((sum, item) => sum + item.text.length, 0) > 24000 ||
          inputs.reduce((sum, item) => sum + item.images.length, 0) > 8
        )
          throw Error('本场会议累计附件超限，请减少文件数、图片或正文后再试')
        // A supplement reaches only future rounds, plus the minutes writer.
        const recipients = ['build', 'review', 'extra'].filter(
          (id) => (target === 'all' || target === id) && t.nodes[id] && !t.nodes[lastRound + id]?.started,
        )
        recipients.push('final')
        if (
          !t.demo &&
          material.images.length &&
          recipients.some((id) => t.nodes[id] && !supportsImages(providers.get(t.nodes[id].provider)))
        )
          throw Error('接收成员或纪要员的渠道不支持图片，本次未发出')
        note.attachments = material.files
      }
      // Keep parsed bodies on the private run only, never in the public note.
      active.notes.push({ ...note, material })
      active.send?.({ note })
      out('已记录发言，下个阶段生效')
      return
    }
    if (active) throw Error('请使用 /note 补充、/usage 查看用量或 /stop 中断')
    if (workspaces.picking) throw Error('工作区正在切换，请完成选择后再试')
    if (accounts.pending) throw Error('正在处理账号，请稍候或用 /stop 取消')
    if (cmd === '/meet') {
      if (!codexPreset) throw Error('请先在图形窗口的多账号会议页保存项目阵容')
      const data = { action: 'meet', source: workspaces.current.id, ...codexPreset, topic: value }
      validateRoomRequest(data, workspaces.current.id, providers, demo)
      return beginRoom(data)
    }
    if (cmd === '/quota') {
      const query = quotaRequest(value, providers)
      return codexAction({ ...query, source: workspaces.current.id })
        .then(() => accounts.done)
        .then(() => printQuota(providers, accounts, query))
    }
    if (cmd === '/login' || cmd === '/check-accounts') {
      if (!process.stdin.isTTY) throw Error('请在交互终端或图形窗口中管理账号')
      const data = cmd === '/login' ? { action: 'login', alias: value } : { action: 'checkAll' }
      return codexAction({ ...data, source: workspaces.current.id }).then(() =>
        out('请在官方页面完成登录或等待检查，输入 /providers 查看账号状态。'),
      )
    }
    if (cmd === '/extra') {
      extra = changeToggle(value)
      return showContext()
    }
    if (cmd === '/background') {
      if (!process.stdin.isTTY) throw Error('请选择交互窗口设置背景')
      if (value && value !== 'off') throw Error('用 /background 选择图片，或 /background off 关闭')
      return out(chooseBackground(value === 'off'))
    }
    if (cmd === '/providers') return out(providerText(providers))
    if (cmd === '/record') {
      if (!value) return out('自动留痕 · ' + (bridge.state().recording ? '开' : '关'))
      return bridge
        .request({ project: workspaces.current.id, action: 'record', enabled: changeToggle(value) })
        .then(({ recording }) => out('本项目自动留痕 · ' + (recording ? '开' : '关')))
    }
    if (cmd === '/handoff' || cmd === '/handoffs') {
      if (value) throw Error('输入 /handoff 保存上轮，或 /handoffs 列出本项目记录')
      const query = cmd === '/handoff' ? { action: 'save', turnId: turns.at(-1)?.id } : { action: 'history' }
      return bridge.request({ ...query, project: workspaces.current.id }).then((result) => {
        const items = result.items || [result]
        if (!items.length) return out('本项目还没有交接记录')
        for (const item of items) out('ty bridge read ' + item.id + '  ·  ' + item.title)
      })
    }
    if (cmd === '/team') {
      if (!value) return showContext()
      const chosen = teamRoster(args, providers)
      config = setup(config, { team: chosen }, providers)
      extra = chosen.length === 3
      if (mode === 'single') mode = 'swarm'
      return showContext()
    }
    if (cmd === '/brief') {
      brief = changeToggle(value)
      if (brief) {
        mode = 'meeting'
        review = false
        out('轻量会议已开启，关闭议程审核。流程为提案 → 互评 → 纪要。', 'info')
      } else out('轻量会议已关闭，下一场会议包含议程和回应。', 'info')
      return showContext()
    }
    if (cmd === '/network') return networkReport()
    if (cmd === '/auto-skills') {
      if (!value) return showContext()
      if (args.length === 2 && Object.hasOwn(roles, args[0])) {
        config[args[0]].autoSkills = changeToggle(args[1])
      } else {
        const enabled = changeToggle(value)
        if (enabled) {
          catalogStatus = autoSkillStatus()
          if (catalogStatus.autoError) throw Error(catalogStatus.autoError)
          out('每个未手选且已启用的角色增加一次只读选择。只向该角色发送命中的技能正文，会议发言复用。')
        }
        autoSkills = enabled
      }
      return showContext()
    }
    if (cmd === '/set-skills') {
      const match = /^(all|single|plan|build|review|extra|final)=(.+)$/u.exec(value)
      if (!match) throw Error('请指定全员或正确的角色与技能名称')
      const [, role, names] = match
      const next = names === 'clear' ? [] : names.split(',')
      loadSkills(next)
      const chosen = new Set(role === 'all' ? next : skills)
      for (const key of graph(mode, extra, brief).flat()) {
        for (const name of key === role ? next : config[key].skills || []) chosen.add(name)
      }
      if (chosen.size > 6) throw Error('本轮最多选择 6 个不同的技能')
      if (role === 'all') skills = next
      else config[role].skills = next
      return showContext()
    }
    if (cmd === '/skills')
      return out(
        skillText(
          listSkills().filter((s) =>
            (s.name + ' ' + s.description).toLowerCase().includes(value.toLowerCase()),
          ),
        ),
      )
    if (cmd === '/skill') {
      if (!value) return showContext()
      const next = value === 'clear' ? [] : [...new Set([...skills, ...splitNames(value)])]
      loadSkills(next)
      skills = next
      return showContext()
    }
    if (['/agent', '/role-skill', '/model', '/provider'].includes(cmd)) {
      if (!value) return showContext()
      const key = cmd.slice(1)
      const next = setup(
        config,
        { [key]: ['agent', 'role-skill'].includes(key) ? [value] : value },
        providers,
      )
      if (key === 'role-skill') loadSkills(next[pair(value)[0]].skills)
      config = next
      return showContext()
    }
    if (cmd === '/mode') {
      if(isAdvanced(value)) {
        advancedDefault={mode:value,options:{}}
        return showContext()
      }
      if (!Object.hasOwn(modes, value)) throw Error('选择 single / swarm / meeting / parallel')
      advancedDefault=null
      mode = value
      return showContext()
    }
    if (cmd === '/new') {
      prior = ''
      priorAudience = []
      historyStart = 0
      turns = []
      records = []
      skills = []
      autoSkills = false
      write = false
      config = setup(makeSession(status(providers)).config, initialTeam, providers)
      extra = !!v.extra || team?.length === 3
      return showContext()
    }
    if (cmd === '/compact') {
      const input = context()
      if (input.length > 4000) {
        priorAudience = recipientsAt(historyAudience())
        prior = input.slice(-4000).replace(/^[\udc00-\udfff]/, '')
        historyStart = turns.length
      }
      return showContext()
    }
    if (cmd === '/save') {
      reserve(value, cwd)(clean(context()).slice(-15000), records.slice(-500))
      return out('已保存上下文和用量 · ' + value)
    }
    if (cmd === '/resume') {
      resume(value)
      autoSkills = false
      return showContext()
    }
    if (cmd === '/plan') {
      review = changeToggle(value)
      if (review && brief) {
        brief = false
        out('开启人工审核，已关闭轻量会议。', 'info')
      } else out(review ? '人工审核已开启' : '人工审核已关闭', 'info')
      return showContext()
    }
    if (cmd === '/demo') {
      demo = changeToggle(value)
      return
    }
    if (cmd === '/write') {
      write = changeToggle(value)
      return out('下一轮写入 ' + value)
    }
    if (advancedCommand(line)) {
      const task=(!remote && localWorkflow(line,cwd)) || parseAdvanced(line)
      return start(task.prompt,undefined,false,material,intent,task)
    }
    const once = taskShortcut(line)
    if (cmd.startsWith('/') && !once) throw Error('未识别命令，请使用 /help')
    if (once && !once.prompt) throw Error('请在快捷命令后输入任务内容')
    if (once?.command === '/swarm' && !once.prompt.startsWith('@'))
      out('/swarm 是会议旧别名。蜂群协作请先输入 /mode swarm，再发送任务。', 'info')
    return start(once ? once.prompt : line, once?.mode, false, material, intent, !once && !line.startsWith('@')?advancedDefault:null)
  }
  function receive(line, remote = false, material, intent) {
    if (remote && exiting) throw Error('会话正在关闭，未受理任务')
    if (!line.trim() || exiting) return
    if (remote) {
      checkGuiCommand(line, { active, write })
      out('GUI › ' + (advancedCommand(line)?line.split(/\s+/)[0]:clean(line).slice(0, 200)), 'info')
    }
    problem = ''
    const previous = active
    const task = handle(line.trim(), material, intent, remote)
    changed()
    if (task instanceof Promise) {
      const current = task.catch(report).finally(() => {
        if (current === running) running = null
        if (!rl.closed) show()
      })
      if (!running || active?.turn) running = current
    }
    show()
    if (remote && active && active !== previous) return { accepted: active.accepted.promise }
  }
  if (v.gui) {
    try {
      await serve(initialPort, !v['no-open'], v.app)
    } catch (e) {
      rl.close()
      process.stdin.pause()
      throw e
    }
  }
  process.stdout.write(
    renderWelcome({
      cwd,
      mode: advancedDefault?.mode || mode,
      advanced: advancedDefault && advancedPreview(
        compileAdvanced(advancedDefault.mode,advancedDefault.options,extra),
        {config,providers:status(providers),skills,autoSkills}),
      extra,
      brief,
      strictH1: providers.get('codex')?.strictH1,
      demo,
      config,
      skills,
      autoSkills,
      review,
      write,
      guiUrl: gui?.url,
      width: process.stdout.columns,
      color: !!process.stdout.isTTY,
      version: packageInfo.version,
    }) + '\n',
  )
  out('选中的技能正文会发送给对应模型。', 'muted')
  if (!process.stdout.isTTY) showContext()
  rl.on('SIGINT', () => {
    if (active) cancel()
    else rl.close()
  })
  if (!process.stdin.isTTY && !v.gui) {
    for await (const line of rl) {
      if (!line.trim()) continue
      try {
        if (/^\/(?:app|gui)(?:\s|$)/.test(line.trim())) throw Error('请通过 --gui 启动图形控制台')
        await handle(line.trim())
        if (exiting) break
      } catch (e) {
        report(e)
        process.exitCode = 1
      }
    }
    return
  }
  await new Promise((resolve) => {
    const stop = () => {
      exiting = true
      rl.close()
      resolve()
    }
    process.once('SIGTERM', stop)
    process.once('SIGINT', stop)
    if (gui && onReady)
      notifyDesktop = onReady(gui, () => !!active || !!accounts.pending || workspaces.picking, stop,
        () => ({ cwd, demo, autoSkills, recording: bridge.state().recording, picking: workspaces.picking }))
    rl.once('close', () => {
      if (!v.gui || process.stdin.isTTY || exiting) resolve()
    })
    rl.on('line', (line) => {
      try {
        receive(line)
      } catch (e) {
        report(e)
        show()
      }
    })
    show()
  })
  exiting = true
  accounts.stop()
  process.stdin.pause()
  if (!process.stdin.isTTY) process.stdin.destroy()
  cancel()
  await closeGui()
  await running
}
