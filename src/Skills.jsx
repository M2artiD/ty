// @failureMode fail-closed
import React, { useEffect, useState } from 'react'
import { Check, Search, X, SlidersHorizontal, BookOpen } from 'lucide-react'
import { callPlan, post } from './client'
import { graph, roleName } from '../workflow.mjs'
import { RoleSkillSwitches } from './SkillManager'
import './skills.css'

export default function Skills({ session, patch, close }) {
  const [catalog, setCatalog] = useState(null)
  const [error, setError] = useState('')
  const [scope, setScope] = useState('all')
  const [query, setQuery] = useState('')
  const [limits, setLimits] = useState(session.limits || {})
  const [autoSkills, setAutoSkills] = useState(session.autoSkills === true)
  const [roleFlags, setRoleFlags] = useState(() =>
    Object.fromEntries(Object.entries(session.config).map(([id, role]) => [id, role.autoSkills !== false])),
  )
  const [choices, setChoices] = useState(() => ({
    all: session.skills || [],
    ...Object.fromEntries(
      Object.entries(session.config).map(([id, settings]) => [id, settings.skills || []]),
    ),
  }))
  useEffect(() => {
    post('skills', {})
      .then(setCatalog)
      .catch((e) => setError(e.message))
  }, [])
  const { mode, extra } = session
  const ids = graph(mode, extra, session.brief).flat()
  const selected = choices[scope]
  const count = new Set(['all', ...ids].flatMap((id) => choices[id])).size
  const list = catalog?.skills
  const candidates = new Set(catalog?.autoCandidates || [])
  const settings = {
    mode,
    extra,
    brief: session.brief,
    autoSkills,
    config: Object.fromEntries(
      Object.entries(session.config).map(([id, n]) => [
        id,
        { ...n, skills: choices[id], autoSkills: roleFlags[id] },
      ]),
    ),
    skills: choices.all,
  }
  const { calls, picks } = callPlan(settings)
  const exceed = limits.maxCalls && calls > limits.maxCalls
  function setAuto(role, enabled) {
    if (role === 'all') setAutoSkills(enabled)
    else setRoleFlags((previous) => ({ ...previous, [role]: enabled }))
  }
  const matches = list?.filter((item) =>
    [item.name, item.source, item.description].join(' ').toLowerCase().includes(query.toLowerCase()),
  )
  function toggle(name) {
    setChoices({
      ...choices,
      [scope]: selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name],
    })
  }
  function save(e) {
    e.preventDefault()
    patch({ config: settings.config, skills: choices.all, autoSkills, limits })
    close()
  }
  return (
    <form className="skillManager" onSubmit={save}>
      <RoleSkillSwitches
        s={{
          ...settings,
          autoCandidates: catalog?.autoCandidates || [],
          autoError: catalog?.autoError || (!catalog && !error ? '正在读取技能清单…' : ''),
        }}
        onAuto={setAuto}
      />
      <p>自动选中的技能和手动勾选的技能会将正文发送给相应模型，回答可能在下一阶段共享。</p>
      <div className="skillScopes">
        {['all', ...ids].map((id) => (
          <button key={id} type="button" aria-pressed={scope === id} onClick={() => setScope(id)}>
            {id === 'all' ? '全员' : roleName(mode, id).split(' · ')[0]}
            {choices[id].length > 0 ? ' · ' + choices[id].length : ''}
          </button>
        ))}
      </div>
      {selected.length > 0 && (
        <div className="chosenSkills">
          {selected.map((name) => (
            <button key={name} type="button" onClick={() => toggle(name)}>
              {name}
              <X />
            </button>
          ))}
        </div>
      )}
      <label className="search">
        <Search />
        <input
          data-focus
          aria-label="搜索本机技能"
          placeholder="按名称或描述搜索本机技能"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault()
          }}
        />
        <small>{matches?.length ?? '…'} 项</small>
      </label>
      {error && <p className="warning">{error}</p>}
      <div className="skillResults">
        {matches?.map((s) => (
          <label key={s.name}>
            <input
              type="checkbox"
              aria-label={s.name}
              checked={selected.includes(s.name)}
              onChange={() => toggle(s.name)}
            />
            <span>
              <b>{s.name}</b>
              <small>{s.source}</small>
              {candidates.size > 0 && <small>{candidates.has(s.name) ? '可自动选择' : '仅手动'}</small>}
              <span>{s.description}</span>
            </span>
          </label>
        ))}
        {!error && matches?.length === 0 && <p>没有匹配的本机技能</p>}
      </div>
      <details className="limits">
        <summary>
          <SlidersHorizontal />
          运行限制 · 当前流程 {calls} 次成员调用
        </summary>
        <div>
          {[
            ['maxCalls', '调用次数上限', 100],
            ['tokenBudget', '阶段间 Token 阈值（非账单上限）', 1000000000],
            ['timeout', '单成员超时（秒）', 3600],
          ].map(([key, title, max]) => (
            <label key={key}>
              {title}
              <input
                type="number"
                min="1"
                max={max}
                step="1"
                value={limits[key] ?? ''}
                placeholder={key === 'timeout' ? '600' : '不限'}
                onChange={(e) =>
                  setLimits({ ...limits, [key]: e.target.value ? Number(e.target.value) : undefined })
                }
              />
            </label>
          ))}
        </div>
        <p>每阶段完成后核对上报用量。达到阈值或缺少总数时停止后续阶段，已发出的调用仍可能超额。</p>
      </details>
      {exceed && (
        <p className="warning" role="status">
          本轮预计 {calls} 次调用，超过上限 {limits.maxCalls}。调整后才能发送。
        </p>
      )}
      <div className="actions">
        <span className={count > 6 ? 'warning' : ''}>
          <BookOpen /> 手选 {count}/6{picks > 0 ? ' · 自动选择 ' + picks + ' 次' : ''}
        </span>
        <button
          type="button"
          onClick={() => {
            setChoices(Object.fromEntries(Object.keys(choices).map((k) => [k, []])))
            setLimits({})
            setAutoSkills(false)
            setRoleFlags(Object.fromEntries(Object.keys(session.config).map((id) => [id, true])))
          }}
        >
          清除设置
        </button>
        <button className="primary" disabled={count > 6 || (picks > 0 && !candidates.size)}>
          <Check />
          保存设置
        </button>
      </div>
    </form>
  )
}
