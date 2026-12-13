// @failureMode fail-closed
import React, { useEffect, useRef, useState } from 'react'
import {
  Activity,
  Check,
  Copy,
  FolderOpen,
  MessagesSquare,
  RefreshCw,
  Search,
  UsersRound,
  X,
} from 'lucide-react'
import { AccountHealth, HealthBadge, accountTime } from './AccountHealth'
import { autoSkillRoles, executionGraph } from '../workflow.mjs'
import { Logo } from './Visuals'
import { AttachButton, PendingFiles, messageWithFiles, useFileArea } from './Attachments'
import './codex-room.css'

const labels = {
  unknown: '待检查',
  checking: '检查中',
  login: '等待授权',
  chatgpt: '已登录',
  other: '其他登录方式',
  'signed-out': '未登录',
  failed: '检查或登录失败',
  busy: '登录端口被占用',
  cancelled: '已取消',
  timeout: '等待超时',
}
const aliasOf = (p) => p.alias || p.id.slice(6)
const nameOf = (p) => (p.id === 'codex' ? '本机默认' : aliasOf(p))
function statusOf(p) {
  if (p.id === 'codex' && !p.auth) {
    if (!p.ready) return '未检测到 CLI'
    if (p.health?.state === 'signed-out') return '等待登录'
    return p.health?.auth ? '已登录' : '未核验'
  }
  return labels[p.auth] || '待检查'
}
const canJoin = (p) =>
  !!p?.ready && (p.id === 'codex' ? p.health?.state !== 'signed-out' : p.auth === 'chatgpt')
const validAlias = /^(?!(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z0-9_\p{Script=Han}]{1,20}$/iu

function validLink(result) {
  if (typeof result?.url !== 'string' || !result.url.startsWith('https://auth.openai.com/oauth/authorize?'))
    return false
  try {
    const url = new URL(result.url)
    return (
      url.origin === 'https://auth.openai.com' &&
      url.pathname === '/oauth/authorize' &&
      !url.username &&
      !url.password &&
      !url.hash &&
      Number.isFinite(result.expiresAt) &&
      result.expiresAt > Date.now()
    )
  } catch {
    return false
  }
}

export function CodexRoom({
  s,
  close,
  onAccount,
  onMeet,
  initialTopic,
  onStarted,
  files,
  sendingFiles,
  references = [],
}) {
  const dialog = useRef(null)
  const lock = useRef(false)
  const accounts = s.providers.filter((p) => p.id === 'codex' || p.id.startsWith('codex-'))
  const byId = new Map(accounts.map((p) => [p.id, p]))
  const installed = !!byId.get('codex')?.ready
  const profiles = accounts.filter((p) => p.id !== 'codex')
  const ready = profiles.filter(canJoin)
  const [managing, setManaging] = useState(
    s.accountOperation === 'link' || (!s.codexPreset?.team?.length && !ready.length),
  )
  const [alias, setAlias] = useState('')
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState(initialTopic || '')
  const [brief, setBrief] = useState(s.codexPreset?.brief ?? true)
  const [selection, setSelection] = useState(s.codexPreset?.team || null)
  const [request, setRequest] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [filter, setFilter] = useState('all')
  const [copied, setCopied] = useState(null)
  const team = selection || ready.slice(0, 2).map((p) => p.id)
  const pending = s.accountPending
  const linking = !!pending && s.accountOperation === 'link'
  const probing = ['probe', 'probeAll'].includes(s.accountOperation)
  const link = linking && copied?.alias === pending && copied.expiresAt > Date.now() ? copied : null
  const blocked = !!(request || pending || s.busy || s.write || s.workspace?.picking)
  const fileArea = useFileArea(files, blocked || managing)
  const topicReady = !!topic.trim() || !!files.items.length
  const visible = accounts.filter((p) => {
    if (filter === 'untested' && p.health) return false
    if (filter === 'action' && (!p.health || p.health.state === 'ok')) return false
    if (filter === 'ok' && p.health?.state !== 'ok') return false
    return [nameOf(p), p.id, p.health?.plan, p.health?.auth]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  })
  const eligible = (p) => !!p && (s.demo || canJoin(p))
  const validTeam =
    [2, 3].includes(team.length) &&
    new Set(team).size === team.length &&
    team.every((id) => eligible(byId.get(id)))
  const roles = [brief ? '执行与纪要' : '主持与纪要', '审查', '探索']
  const calls = executionGraph('meeting', team.length === 3, brief).flat().length
  const skillCalls = autoSkillRoles(
    'meeting',
    team.length === 3,
    brief,
    s.config,
    s.skills,
    s.autoSkills,
  ).length
  const name = alias.trim()
  const occupied = byId.get('codex-' + name.toLowerCase())
  const validName = validAlias.test(name)

  useEffect(() => {
    const node = dialog.current
    node.showModal()
    node
      .querySelector('input[name=alias]:enabled,textarea[name=topic]:enabled')
      ?.focus({ preventScroll: true })
    return () => node.close()
  }, [])

  useEffect(() => {
    if (!copied) return
    if (!linking || copied.alias !== pending || copied.expiresAt <= Date.now()) {
      setCopied(null)
      return
    }
    const timer = setTimeout(() => setCopied(null), copied.expiresAt - Date.now())
    return () => clearTimeout(timer)
  }, [copied, pending, linking])

  function changeTab(accountsTab) {
    setQuery('')
    setError('')
    setFilter('all')
    setCopied(null)
    setManaging(accountsTab)
  }

  function toggle(id) {
    setSaved(false)
    setError('')
    setSelection(team.includes(id) ? team.filter((item) => item !== id) : [...team, id])
  }

  async function run(action, value) {
    const transfer = action === 'link' || action === 'copy'
    if (lock.current || (blocked && action !== 'cancel' && !(action === 'copy' && linking))) return
    lock.current = true
    setRequest(action)
    setError('')
    if (action === 'cancel' || transfer) setCopied(null)
    try {
      if (action === 'start') {
        if (!validTeam || !topicReady || topic.length > 32000) return
        const result = await onMeet({ team, brief, topic: messageWithFiles(topic, files.items) })
        if (result === false) throw Error('会议未启动，请检查终端状态')
        onStarted()
        close()
      } else {
        const result = await onAccount(action, value)
        if (result?.cancelled) return
        if (transfer) {
          if (!validLink(result)) {
            setError('未获取到有效的 OpenAI 登录链接。请取消等待后重试。')
            return
          }
          // The URL never enters a toast, transcript or persistent store. Only
          // a denied clipboard write needs a temporary, user-selectable field.
          const confirmation = { alias: value, expiresAt: result.expiresAt }
          try {
            await navigator.clipboard.writeText(result.url)
            setCopied(confirmation)
          } catch {
            setCopied({ ...confirmation, fallback: result.url })
          }
        }
        if (action === 'save') {
          setSelection(team)
          setSaved(true)
        }
        if (action === 'login' || action === 'import' || action === 'link') {
          setAlias('')
          setQuery('')
          setFilter('all')
        }
      }
    } catch (e) {
      setError(
        transfer
          ? action === 'copy'
            ? '请回到发起登录的标签页复制。链接失效时需重新登录。'
            : '无法生成登录链接，请检查别名、登录状态和 Codex CLI 版本。'
          : e?.message || '操作未完成，请重试',
      )
    } finally {
      lock.current = false
      setRequest('')
    }
  }

  const meetingWarning = !validTeam
    ? team.length < 2
      ? '请按分工顺序选择 2 或 3 个账号'
      : '有账号尚未就绪，请检查登录或重新选择'
    : s.demo
      ? '离线演示，不调用模型'
      : '真实调用，所选账号会共享议题与会议内容'
  const blockedReason = s.busy ? '请先完成或停止当前任务' : s.write ? '请先在终端关闭待确认的写入权限' : ''

  return (
    <dialog
      {...(!managing && fileArea)}
      className={'codexRoom' + (managing ? ' crManaging' : '')}
      ref={dialog}
      aria-labelledby="codexRoomTitle"
      onCancel={(e) => {
        e.preventDefault()
        if (!lock.current) close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current && !lock.current) close()
      }}
    >
      <div className="crBody">
        <header className="crLine">
          <Logo id="codex" size={26} />
          <h2 id="codexRoomTitle">Codex 账号</h2>
          <span className="crProject" title={s.workspace?.path}>
            {s.project || s.workspace?.name}
          </span>
          <button aria-label="关闭账号窗口" data-codex-action="close" disabled={!!request} onClick={close}>
            <X />
          </button>
        </header>
        <nav className="crTabs" aria-label="Codex 账号与会议">
          <button data-codex-action="meeting" aria-pressed={!managing} onClick={() => changeTab(false)}>
            <MessagesSquare />
            多账号会议
          </button>
          <button data-codex-action="accounts" aria-pressed={managing} onClick={() => changeTab(true)}>
            <UsersRound />
            管理账号
          </button>
        </nav>

        {managing ? (
          <section className="crAdd">
            <label htmlFor="crAlias">添加 ChatGPT 账号</label>
            <p>填写别名，在本机浏览器完成 OpenAI 授权。可复制链接到其他浏览器或无痕窗口，切勿分享。</p>
            <form
              className="crLine crLoginForm"
              onSubmit={(e) => {
                e.preventDefault()
                if (installed && validName && !occupied) run('login', name)
              }}
            >
              <input
                id="crAlias"
                name="alias"
                aria-label="账号别名"
                placeholder="账号别名，如 工作A"
                autoComplete="off"
                value={alias}
                disabled={blocked}
                onChange={(e) => setAlias(e.target.value)}
              />
              <button
                className="crLogin"
                data-codex-action="login"
                disabled={!installed || blocked || !validName || !!occupied}
              >
                <Logo id="openai" size={17} />用 OpenAI 登录
              </button>
              <button
                type="button"
                className="crPrimary"
                data-codex-action="link"
                disabled={!installed || blocked || !validName || !!occupied}
                onClick={() => run('link', name)}
              >
                <Copy />
                {request === 'link' ? '正在生成…' : '复制登录链接'}
              </button>
            </form>
            <div className="crLine crHint">
              <span>
                {!installed
                  ? '请先安装 Codex CLI 并重启 ty'
                  : occupied
                    ? '别名已存在，请换一个或在列表中继续登录'
                    : '别名限 1–20 位汉字、字母、数字或下划线'}
              </span>
              <button
                data-codex-action="import"
                disabled={!installed || blocked || !validName || !!occupied}
                onClick={() => run('import', name)}
              >
                <FolderOpen />
                接入本机目录
              </button>
            </div>
          </section>
        ) : (
          <>
            <div className="tyTopicHead">
              <label className="crTopic" htmlFor="tyMeetingTopic">
                会议议题
              </label>
              <AttachButton scope="meeting" disabled={blocked} draft={files} />
            </div>
            <textarea
              id="tyMeetingTopic"
              name="topic"
              value={topic}
              rows={2}
              maxLength={32000}
              disabled={!!request}
              placeholder="这次要一起解决什么问题？"
              onChange={(e) => setTopic(e.target.value)}
            />
            <PendingFiles scope="meeting" draft={files} disabled={blocked} loading={sendingFiles} />
            {references.length > 0 && (
              <p>将与参会成员共享 {references.length} 份对话引用。可回到主输入框查看或移除。</p>
            )}
            <div className="crLine crModes">
              {[true, false].map((v) => (
                <button
                  key={String(v)}
                  aria-pressed={brief === v}
                  disabled={!!request}
                  data-codex-action={v ? 'brief' : 'full'}
                  onClick={() => {
                    setBrief(v)
                    setSaved(false)
                  }}
                >
                  {v ? '轻量' : '完整'}
                </button>
              ))}
              <span>
                {team.length === 3 ? 3 : 2} 人 ·{' '}
                {skillCalls
                  ? '共 ' + (calls + skillCalls) + ' 次，含 ' + skillCalls + ' 次技能选择'
                  : '基础 ' + calls + ' 次调用'}
              </span>
            </div>
            <div className="crSeats">
              {roles.map((role, i) => {
                const id = team[i]
                const p = byId.get(id)
                return (
                  <button
                    key={role}
                    disabled={!id || !!request}
                    data-codex-seat={i + 1}
                    aria-label={role + (id ? '，移除' + (p ? nameOf(p) : id) : '，未选择')}
                    onClick={() => toggle(id)}
                  >
                    <small>
                      {i + 1} · {role}
                    </small>
                    <b>{p ? nameOf(p) : id || (i === 2 ? '可选' : '待选择')}</b>
                    {!!id && <X />}
                  </button>
                )
              })}
            </div>
          </>
        )}

        {pending && (
          <div className="crPending">
            <div className="crLine">
              <span role="status">
                {pending} ·{' '}
                {probing
                  ? '正在查询账号及额度'
                  : linking
                    ? link
                      ? (link.fallback ? '请手动复制登录链接' : '已复制，请在本机浏览器完成授权') +
                        ' · ' +
                        accountTime(link.expiresAt) +
                        ' 过期'
                      : request === 'link'
                        ? '正在生成链接'
                        : '请在本机浏览器完成授权'
                    : profiles.some((p) => p.auth === 'login')
                      ? '请在浏览器完成 OpenAI 授权'
                      : '正在检查登录，请稍候'}
              </span>
              {linking && (
                <button
                  type="button"
                  data-codex-action="copy"
                  disabled={!!request}
                  onClick={() => run('copy', pending)}
                >
                  <Copy />
                  再次复制
                </button>
              )}
              <button data-codex-action="cancel" disabled={!!request} onClick={() => run('cancel', pending)}>
                取消等待
              </button>
            </div>
            {link?.fallback && (
              <input
                type="text"
                data-link-fallback=""
                readOnly
                autoComplete="off"
                spellCheck={false}
                aria-label="临时登录链接，仅限本人使用"
                value={link.fallback}
                onFocus={(e) => e.currentTarget.select()}
                onClick={(e) => e.currentTarget.select()}
              />
            )}
          </div>
        )}
        {request === 'import' && <p role="status">请在系统窗口中选择已登录的本机 Codex 目录。</p>}
        {error && <p role="alert">{error}</p>}
        {blockedReason && <p role="status">{blockedReason}</p>}
        <div className="crLine crDirectory">
          <span>
            独立账号 {ready.length}/{profiles.length} 就绪
          </span>
          {profiles.length > 0 && (
            <button
              data-codex-action="checkAll"
              title="仅检查独立账号的本机登录记录"
              disabled={blocked}
              onClick={() => run('checkAll')}
            >
              <RefreshCw />
              检查登录
            </button>
          )}
          {managing && (
            <button
              data-codex-action="probeAll"
              className="crProbe"
              disabled={blocked || !installed}
              onClick={() => run('probeAll')}
            >
              <Activity />
              全部测活
            </button>
          )}
          {managing && (
            <select aria-label="筛选检测状态" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">全部状态</option>
              <option value="ok">额度可查</option>
              <option value="action">需关注</option>
              <option value="untested">未检测</option>
            </select>
          )}
          <label className="crSearch">
            <Search />
            <input
              name="search"
              aria-label="搜索账号"
              value={query}
              placeholder="搜索账号或套餐"
              autoComplete="off"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        <div className="crList" key={String(managing) + filter + query} aria-label="Codex 账号列表">
          {visible.map((p) => {
            const selected = team.indexOf(p.id)
            const info = (
              <>
                <b title={p.id}>{nameOf(p)}</b>
                <small className={p.auth === 'chatgpt' ? 'crReady' : ''}>
                  {p.external && '本机目录 · '}
                  {statusOf(p)}
                </small>
              </>
            )
            return managing ? (
              <div className="crAccount crRecord" data-codex-row={p.id} key={p.id}>
                <div className="crLine crRecordTop">
                  <div className="crLine crRecordName">
                    {info}
                    <HealthBadge health={p.health} />
                  </div>
                  <div className="crLine crTools">
                    {p.id !== 'codex' && (
                      <>
                        <button
                          data-codex-action="check"
                          disabled={blocked}
                          title="仅检查本机登录记录"
                          onClick={() => run('check', aliasOf(p))}
                        >
                          检查登录
                        </button>
                        {!p.external && !p.ready && !['unknown', 'login', 'checking'].includes(p.auth) && (
                          <>
                            <button
                              data-codex-action="retry"
                              disabled={blocked}
                              onClick={() => run('login', aliasOf(p))}
                            >
                              重新登录
                            </button>
                            <button
                              data-codex-action="retryLink"
                              disabled={blocked}
                              onClick={() => run('link', aliasOf(p))}
                            >
                              <Copy />
                              复制登录链接
                            </button>
                          </>
                        )}
                      </>
                    )}
                    <button
                      className="crProbe"
                      data-codex-action="probe"
                      disabled={!installed || blocked}
                      onClick={() => run('probe', p.id)}
                    >
                      <Activity />
                      测活
                    </button>
                  </div>
                </div>
                <AccountHealth health={p.health} />
              </div>
            ) : (
              <button
                className="crLine crAccount"
                key={p.id}
                data-codex-id={p.id}
                aria-pressed={selected >= 0}
                disabled={!!request || (selected < 0 && (!eligible(p) || team.length >= 3))}
                onClick={() => toggle(p.id)}
              >
                <span className="crIndex">{selected >= 0 && selected + 1}</span>
                {info}
                <HealthBadge health={p.health} />
              </button>
            )
          })}
          {!visible.length && <p>没有匹配的账号</p>}
        </div>
        {managing ? (
          <footer className="crLine">
            <p>测活仅查询官方账号和额度，不发推理请求。请在授权页核对不同别名对应的身份。</p>
            <button data-codex-action="toMeeting" className="crPrimary" onClick={() => changeTab(false)}>
              配置会议
            </button>
          </footer>
        ) : (
          <footer>
            <p>{meetingWarning}</p>
            <div className="crLine">
              <button
                data-codex-action="save"
                disabled={blocked || !validTeam}
                onClick={() => run('save', { team, brief })}
              >
                {saved && <Check />}
                {saved ? '已保存阵容' : '保存项目阵容'}
              </button>
              <button
                className="crPrimary"
                data-codex-action="start"
                disabled={blocked || !validTeam || !topicReady || topic.length > 32000}
                onClick={() => run('start')}
              >
                <MessagesSquare />
                {request === 'start' ? '正在启动…' : '一键开会'}
              </button>
            </div>
          </footer>
        )}
      </div>
    </dialog>
  )
}
