// @failureMode fail-closed
import { roleName, modes, autoSkillRoles, executionGraph } from '../workflow.mjs'
import { makeSession } from '../session.mjs'
export { live, makeSession, history, createTurn, reduceTurn } from '../session.mjs'
let token
export async function init() {
  const res = await fetch('/api/state')
  if (!res.ok) throw Error('连接本机服务失败')
  const { token: value, ...state } = await res.json()
  token = value
  return state
}
export async function post(path, data) {
  const res = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hive': token },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw Error((await res.json()).error || '请求失败')
  return res.json()
}
function connect(data, receive, resume) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', resume ? '/api/resume' : '/api/run')
    xhr.setRequestHeader('content-type', 'application/json')
    xhr.setRequestHeader('x-hive', token)
    let offset = 0,
      done = false
    const failed = () =>
      reject(Object.assign(Error('无法恢复任务，请检查服务。未自动重发。'), { disconnected: true }))
    function consume() {
      if (xhr.status !== 200) return
      const lines = xhr.responseText.slice(offset).split('\n')
      lines.pop()
      for (const line of lines) {
        offset += line.length + 1
        try {
          const event = JSON.parse(line)
          if (event.end || event.snapshot?.terminal) done = true
          receive(event)
        } catch {
          xhr.abort()
          reject(Error('无法解析任务事件'))
          return
        }
      }
    }
    xhr.onprogress = consume
    xhr.onload = () => {
      if (xhr.status !== 200) {
        try {
          reject(Error(JSON.parse(xhr.responseText).error))
        } catch {
          failed()
        }
        return
      }
      consume()
      if (done) resolve()
      else failed()
    }
    xhr.onerror = failed
    xhr.send(JSON.stringify(resume ? { id: data.id } : data))
  })
}
export async function stream(data, receive, resume = false) {
  for (let attempt = 0; ; attempt++) {
    try {
      await connect(data, receive, resume || attempt > 0)
      return
    } catch (e) {
      if (!e.disconnected || attempt >= 5) throw e
      receive({ reconnecting: true })
      await new Promise((done) => setTimeout(done, 400 * 2 ** attempt))
    }
  }
}
export function readSessions(key, providers) {
  try {
    const items = JSON.parse(localStorage.getItem(key))
    if (items?.length) return items
  } catch {}
  return [makeSession(providers)]
}
export function callPlan({ mode, extra, brief, config, skills, autoSkills }, running) {
  if (running) {
    const nodes = Object.values(running.nodes)
    return { calls: nodes.length, picks: nodes.filter((node) => node.selector).length }
  }
  const picks = autoSkillRoles(mode, extra, brief, config, skills, autoSkills === true).length
  return { picks, calls: executionGraph(mode, extra, brief).flat().length + picks }
}
// A copied answer or export can outlive the status bubble beside it.
export function partialAnswer(node) {
  return node.state !== 'done' || !!node.error || node.text?.endsWith('\n[控制台长输出已截取]')
}
export function transcriptAnswer(node) {
  if (!node.text) return ''
  return partialAnswer(node) ? '【未完成片段，非最终回答】\n' + node.text : node.text
}
export function sessionMarkdown(session) {
  const content = [
    '# ' + session.title,
    ...session.turns.flatMap((t) => [
      '## ' + (t.demo ? '[试运行] ' : '') + (t.brief ? '轻量会议' : modes[t.mode]) + ' · ' + t.prompt,
      ...(t.error ? ['本轮未完成 · ' + t.error] : []),
      ...(t.notes || []).map((n) => '**会中补充 @' + n.target + '**\n\n' + n.text),
      ...Object.entries(t.nodes).map(
        ([id, n]) =>
          '### ' +
          roleName(t.mode, id) +
          ' · ' +
          n.provider +
          ' · ' +
          n.state +
          '\n\n' +
          (n.autoSkill ? '自动加载 · ' + n.autoSkill + '\n\n' : '') +
          [n.skillChoice || transcriptAnswer(n), n.error && '错误信息 · ' + n.error].filter(Boolean).join('\n\n') +
          (!n.selector && n.logs?.length ? '\n\n~~~\n' + n.logs.join('\n') + '\n~~~' : ''),
      ),
    ]),
  ].join('\n\n')
  return content
}
export function exportSession(session) {
  downloadMarkdown(session.title, sessionMarkdown(session))
}
export function downloadMarkdown(title, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = title.replace(/[\\/:*?"<>|]/g, '-') + '.md'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
