// @failureMode fail-closed
import { basename, dirname, isAbsolute, join } from 'node:path'
import { existsSync } from 'node:fs'
import { execFile, spawn } from 'node:child_process'
import { autoSkillRoles, executionGraph, routeLabel } from '../workflow.mjs'
import { summarizeUsage } from '../usage.mjs'
import { extraCommands } from './advanced-plan.mjs'

// Restored records are not provider objects. Project only the label pair and
// counters; never expose an endpoint, free-form old label, prompt or log.
function sessionUsage(records, current, clean) {
  const nodes = records.filter((row) => row && !row.reused && !row.demo)
  if (current && !current.demo)
    for (const node of Object.values(current.nodes)) {
      if (node && !node.reused && !node.demo) nodes.push(node)
    }
  const groups = new Map()
  for (const node of nodes) {
    const provider = routeLabel(node.provider, 'provider', clean) || '未指定'
    const model = routeLabel(node.actualModel, 'model', clean) || routeLabel(node.model, 'model', clean) || '未指定'
    const key = provider + '\0' + model
    if (!groups.has(key)) groups.set(key, { provider, model, rows: [] })
    groups.get(key).rows.push(node)
  }
  const usageGroups = []
  for (const { provider, model, rows } of groups.values()) {
    const { calls, reported, total } = summarizeUsage(rows)
    if (calls) usageGroups.push({ provider, model, calls, reported, total })
  }
  usageGroups.sort((a, b) => (b.total ?? -1) - (a.total ?? -1) || b.calls - a.calls)
  return {
    usage: summarizeUsage(nodes),
    usageGroups: usageGroups.slice(0, 30),
    usageGroupsTruncated: Math.max(0, usageGroups.length - 30),
  }
}

// Never serialize provider objects, CLI argv, skills bodies or checkpoint context.
export function guiSnapshot({
  revision,
  cwd,
  config,
  providers,
  mode,
  brief,
  extra,
  write,
  review,
  autoSkills,
  autoCandidates = [],
  autoError = '',
  skills,
  limits,
  demo,
  records,
  turns,
  active,
  clean,
  problem,
  contextLength,
  cards,
  strictH1,
}) {
  const text = (s, limit = 32000) => (typeof s === 'string' ? clean(s).slice(0, limit) : '')
  const fileCards = (files) =>
    (files || []).map((file) => ({
      name: text(file.name, 180),
      size: file.size,
      kind: file.kind,
      summary: text(file.summary, 400),
    }))
  const agent = (n) => ({
    provider: n.provider,
    model: text(n.model, 150),
    skills: n.skills || [],
    autoSkills: n.autoSkills !== false,
  })
  const project = basename(cwd) || '本机项目'
  const enabled = mode === 'meeting' && brief
  const stages = executionGraph(mode, extra, enabled)
  const picks = autoSkillRoles(mode, extra, enabled, config, skills, autoSkills).length
  const current = active?.turn
  // A just-completed turn can still be active while its rows are already recorded.
  const live = current && (!turns.length || current.id !== turns.at(-1)?.id) ? current : null
  const usageView = sessionUsage(records, live, clean)
  const items = live ? [...turns, live] : turns
  // Keep the live turn in full, then as much recent scrollback as fits.
  const recent = []
  let bytes = 0
  for (const t of items.slice(-30).reverse()) {
    const nodes = {}
    for (const [key, n] of Object.entries(t.nodes)) {
      const visibleOutput = typeof n.text === 'string' ? clean(n.text) : ''
      nodes[key] = {
        ...agent(n),
        ...(t.flow && { role:n.role,label:text(n.label,180),verdict:n.verdict,phase:n.phase,reused:n.reused }),
        state: n.state,
        started: n.started,
        ended: n.ended,
        text: visibleOutput.slice(0, 64000).toWellFormed(),
        ...(visibleOutput.length > 64000 && { outputClipped: true }),
        error: text(n.error, 1500),
        actualModel: text(n.actualModel, 150),
        actions: (n.actions || []).slice(-24).map((a) => ({
          at: a.at,
          kind: a.kind,
          text: text(a.text, 2000),
          code: a.code,
        })),
        logs: (n.logs || []).slice(-10).map((s) => text(s, 900)),
        usage: n.usage,
        tokens: n.tokens,
        selector: n.selector,
        skillChoice: text(n.skillChoice, 180),
        autoSkill: text(n.autoSkill, 96),
      }
    }
    const row = {
      id: t.id,
      mode: t.mode,
      brief: t.brief,
      demo: t.demo,
      write: t.write,
      state: t.state,
      prompt: text(t.prompt),
      attachments: fileCards(t.attachments),
      sources: (t.sources || []).map(({ id, source, label }) => ({ id, source, label: text(label, 64) })),
      handoffId: t.handoffId,
      ...(t.flow && { flow:{ ...t.flow, goal:text(t.flow.goal,600) } }),
      started: t.started,
      ended: t.ended,
      error: text(t.error, 1500),
      nodes,
      gate: text(t.gate, 64000),
      notes: (t.notes || []).map((n) => ({
        target: n.target,
        text: text(n.text, 1000),
        at: n.at,
        attachments: fileCards(n.attachments),
      })),
    }
    let size = Buffer.byteLength(JSON.stringify(row))
    if (!recent.length && size > 2400000) {
      // Retain all current nodes when several roles emit very large output.
      const bound = t.flow ? Math.min(16000,Math.floor(180000 / Math.max(1,Object.keys(nodes).length))) : 16000
      for (const [id,n] of Object.entries(nodes)) {
        const cap = t.flow && id==='final' ? 64000 : bound
        if (n.text.length > cap) {
          n.text = n.text.slice(0, cap).toWellFormed() + '\n[控制台长输出已截取]'
          n.outputClipped = true
        }
        if(t.flow) { n.logs=n.logs.slice(-1); n.actions=n.actions.slice(-2); n.error=n.error.slice(0,300) }
        n.logs = n.logs.map((line) => line.slice(0, 240).toWellFormed())
        for (const action of n.actions) action.text = action.text.slice(0, 240).toWellFormed()
      }
      size = Buffer.byteLength(JSON.stringify(row))
    }
    bytes += size
    if (bytes > 1800000 && recent.length) break
    recent.unshift(row)
  }
  return {
    revision,
    project,
    mode,
    brief: enabled,
    meetingBrief: !!brief,
    extra,
    review,
    autoSkills,
    autoCandidates,
    autoError,
    skills,
    limits,
    demo,
    ...usageView,
    strictH1,
    contextLength,
    stopping: active?.controller?.signal.aborted === true,
    calls: current ? Object.keys(current.nodes).length : stages.flat().length + picks,
    config: Object.fromEntries(Object.entries(config).map(([k, n]) => [k, agent(n)])),
    providers: providers.map(({ id, name, model, ready, protocol, auth, alias, external, health, blockedReason }) => ({
      id,
      name: text(name, 100),
      model: text(model, 150),
      ready,
      blockedReason,
      protocol,
      auth,
      alias,
      external,
      health,
    })),
    cards: cards.map((c) => c.name),
    busy: !!active,
    write: write || !!current?.write || active?.gate === 'write',
    gate: active?.gate || null,
    turns: recent,
    turnCount: items.length,
    problem: text(problem, 500),
  }
}

// GUI receives a small set of ty commands, never a shell, settings path, OAuth
// request, filesystem action or permission to enable write access.
export function checkGuiCommand(line, { active, write }) {
  const cmd = line.trim().split(/\s+/, 1)[0]
  if (!cmd) throw Error('请输入任务')
  if (active?.gate === 'write' && cmd !== '/stop') throw Error('请在终端核对并确认写入权限')
  if (write && cmd !== '/stop') throw Error('请在终端关闭待确认的写入权限后再从这里发送任务')
  if (cmd === '/approve' && active?.gate !== 'plan') throw Error('没有待确认的计划')
  // The one-shot write flag resets before a plan is ready. Its turn still owns that grant.
  if (cmd === '/approve' && active.turn?.write !== false)
    throw Error('仅可在这里确认只读计划，涉及写入的计划请在终端核对并确认')
  if (active && !['/approve', '/stop', '/note','/pause'].includes(cmd)) throw Error('正在执行，请等待完成或中断')
  if (
    cmd.startsWith('/') &&
    ![
      ...extraCommands,
      '/pause',
      '/agent',
      '/provider',
      '/model',
      '/mode',
      '/team',
      '/extra',
      '/brief',
      '/plan',
      '/demo',
      '/swarm',
      '/meeting',
      '/single',
      '/parallel',
      '/note',
      '/approve',
      '/stop',
      '/skill',
      '/role-skill',
      '/set-skills',
      '/auto-skills',
      '/compact',
      '/new',
    ].includes(cmd)
  )
    throw Error('此命令仅能在终端中使用')
}

export function openGuiWindow(url, app = false) {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url)) throw Error('控制台地址错误')
  let path, args
  if (process.platform === 'win32') {
    if (app) {
      const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(
        (root) => root && isAbsolute(root),
      )
      const exe = ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']
        .flatMap((name) => roots.map((root) => join(root, name)))
        .find((file) => existsSync(file))
      if (exe) {
        const window = spawn(exe, ['--app=' + url], {
          cwd: dirname(exe),
          shell: false,
          stdio: 'ignore',
          detached: true,
        })
        window.once('error', () => openGuiWindow(url))
        window.unref()
        return
      }
    }
    path = join(process.env.SystemRoot, 'explorer.exe')
    args = [url]
  } else {
    path = process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open'
    args = [url]
  }
  execFile(path, args, { windowsHide: true, shell: false }, (error) => {
    if (error && error.code !== 1) process.stderr.write('无法自动打开浏览器，请直接访问 ' + url + '\n')
  })
}
