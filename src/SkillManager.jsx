// @failureMode fail-closed
import React, { useEffect, useRef, useState } from 'react'
import { BookOpen, Check, Search, X } from 'lucide-react'
import { autoSkillRoles, executionGraph, graph, modes, roleName } from '../workflow.mjs'
import './skill-manager.css'
import { origins, SkillSyncBar, useSkillInventory } from './SkillSync'

const roleLabel = (s, id) => (id === 'all' ? '全员' : roleName(s.mode, id).split(' · ')[0])
const roleList = (s) => graph(s.mode, s.extra, s.brief).flat()
const selected = (s, id) => (id === 'all' ? s.skills : s.config[id]?.skills) || []
const actual = (s) => autoSkillRoles(s.mode, s.extra, s.brief, s.config, s.skills, s.autoSkills)

function AutoSwitch({ id, label, on, disabled, onToggle }) {
  return (
    <button
      type="button"
      role="switch"
      className="tyAutoSwitch"
      data-auto-role={id}
      aria-label={label}
      aria-checked={on}
      disabled={disabled}
      onClick={() => onToggle(id, !on)}
    >
      <i />
    </button>
  )
}

export function RoleSkillSwitches({ s, onAuto, disabled = false }) {
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const lock = useRef(false)
  const enabled = !!s.autoSkills
  const count = actual(s).length
  const base = executionGraph(s.mode, s.extra, s.brief).flat().length
  const unavailable = !!s.autoError || !s.autoCandidates?.length
  async function toggle(role, on) {
    if (lock.current || disabled) return
    lock.current = true
    setPending(true)
    setError('')
    try {
      if ((await onAuto(role, on)) === false) throw Error('未能更新开关，请检查终端连接和当前任务。')
    } catch (e) {
      setError(e.message || '自动选择设置失败，请重试')
    } finally {
      lock.current = false
      setPending(false)
    }
  }
  return (
    <div className="tySkillSwitches">
      <div className="tyAutoSummary">
        <b>按职责自动选技能</b>
        <span data-skill-budget>
          {base} 次基础调用 + {count} 次技能选择
        </span>
        <AutoSwitch
          id="all"
          label="按职责自动选技能"
          on={enabled}
          onToggle={toggle}
          disabled={disabled || pending || (!enabled && unavailable)}
        />
      </div>
      <div className="tyAutoHelp">
        每位成员最多加 1 次只读模型调用，可能计费。可选一项共享技能或不选。手选优先，会议多轮复用。
      </div>
      {unavailable && (
        <div className="tyAutoProblem" role="status">
          {s.autoError || '未找到可自动选择的共享技能，仍可手动分配。'}
        </div>
      )}
      <div className="tyAutoMembers">
        {roleList(s).map((id) => {
          const name = roleLabel(s, id)
          const manual = new Set([...selected(s, 'all'), ...selected(s, id)]).size
          const auto = enabled && s.config[id]?.autoSkills !== false
          const status = manual ? '手选 ' + manual : auto ? (unavailable ? '不可用' : '自动') : '关闭'
          return (
            <div key={id} className="tyAutoMember" data-auto-member={id}>
              <span title={name + ' · @' + s.config[id]?.provider}>{name}</span>
              <small className={manual ? 'tyPinned' : auto && !unavailable ? 'tyOn' : ''}>{status}</small>
              <AutoSwitch
                id={id}
                label={name + '自动选技能'}
                on={auto}
                onToggle={toggle}
                disabled={disabled || pending || !enabled || unavailable}
              />
            </div>
          )
        })}
      </div>
      {error && (
        <div className="tyAutoProblem" role="alert">
          {error}
        </div>
      )}
    </div>
  )
}

export function SkillManager({ s: initial, close, onAuto, onSkills, disabled = false, request }) {
  const status = useSkillInventory(request)
  const catalog = status.inventory
  const s = catalog
    ? {
        ...initial,
        cards: catalog.skills.map((item) => item.name),
        autoCandidates: catalog.autoCandidates,
        autoError: catalog.autoError,
      }
    : initial
  const lookup = new Map((catalog?.skills || []).map((item) => [item.name, item]))
  const dialog = useRef(null)
  const lock = useRef(false)
  const [scope, setScope] = useState('all')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const roles = ['all', ...roleList(s)]
  const id = roles.includes(scope) ? scope : 'all'
  const names = selected(s, id)
  const allSelected = new Set(roles.flatMap((role) => selected(s, role)))
  const candidates = new Set(s.autoCandidates || [])
  const list = [...new Set([...(s.cards || []), ...names])].filter(
    (name) =>
      [name, lookup.get(name)?.description, origins[lookup.get(name)?.source]]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()) &&
      (filter === 'all' ||
        (filter === 'auto'
          ? candidates.has(name)
          : filter === 'manual'
            ? !candidates.has(name)
            : names.includes(name))),
  )
  const blocked = disabled || pending || s.busy || s.write
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  async function update(next) {
    if (lock.current || blocked) return
    lock.current = true
    setPending(true)
    setError('')
    try {
      if ((await onSkills(id, next)) === false) throw Error('技能分配未生效，请检查技能文件及数量限制。')
    } catch (e) {
      setError(e.message || '技能分配失败，请重试')
    } finally {
      lock.current = false
      setPending(false)
    }
  }
  return (
    <dialog
      className="tySkillDialog"
      ref={dialog}
      aria-labelledby="tySkillTitle"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="tySkillBody">
        <div className="tySkillTitle">
          <BookOpen />
          <h2 id="tySkillTitle">技能管理</h2>
          <span>
            {modes[s.mode]} · {candidates.size} 项可自动
          </span>
          <button type="button" aria-label="关闭技能管理" onClick={close}>
            <X />
          </button>
        </div>
        <SkillSyncBar status={status} disabled={blocked} />
        <RoleSkillSwitches s={s} onAuto={onAuto} disabled={blocked} />
        <div className="tySkillSubtitle">
          <b>手动分配</b>
          <span>本轮已选 {allSelected.size} / 6 项</span>
          <button type="button" disabled={blocked || !names.length} onClick={() => update([])}>
            清除本组
          </button>
        </div>
        <div className="tyScopes" role="group" aria-label="分配给">
          {roles.map((role) => (
            <button
              type="button"
              key={role}
              data-skill-scope={role}
              aria-pressed={id === role}
              onClick={() => {
                setScope(role)
                setError('')
              }}
            >
              {roleLabel(s, role)}
              {!!selected(s, role).length && <small>{selected(s, role).length}</small>}
            </button>
          ))}
        </div>
        <div className="tyCatalogSearch">
          <Search />
          <input
            type="search"
            aria-label="搜索技能"
            placeholder={'搜索技能 · ' + list.length + ' 项'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select aria-label="筛选技能" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">全部技能</option>
            <option value="auto">可自动</option>
            <option value="manual">仅手动</option>
            <option value="selected">本组已选</option>
          </select>
        </div>
        <div
          className="tyCatalogList"
          key={id + ':' + filter}
          role="group"
          aria-label={roleLabel(s, id) + '可选技能'}
        >
          {list.map((name) => {
            const chosen = names.includes(name)
            const inherited = id !== 'all' && selected(s, 'all').includes(name)
            const full = allSelected.size >= 6 && !allSelected.has(name)
            return (
              <button
                type="button"
                key={name}
                data-skill-name={name}
                title={lookup.get(name)?.description}
                aria-pressed={chosen}
                disabled={blocked || (!chosen && (inherited || full))}
                onClick={() => update(chosen ? names.filter((n) => n !== name) : [...names, name])}
              >
                <span className="tyMark">{chosen && <Check />}</span>
                <span>
                  {name}
                  {['codex', 'claude'].includes(lookup.get(name)?.source) && (
                    <em className="tySkillOrigin">{origins[lookup.get(name)?.source]}</em>
                  )}
                </span>
                <small className={candidates.has(name) ? 'tyOn' : ''}>
                  {catalog && !lookup.has(name)
                    ? '已缺失'
                    : inherited
                      ? '全员已选'
                      : candidates.has(name)
                        ? '可自动'
                        : '仅手动'}
                </small>
              </button>
            )
          })}
          {!list.length && (
            <div className="tyNoSkill">
              {query ? '未找到匹配的技能' : filter === 'selected' ? '当前组没有手选技能' : '没有可显示的技能'}
            </div>
          )}
        </div>
        {error && (
          <div role="alert" className="tyAutoProblem">
            {error}
          </div>
        )}
        <div className="tySkillFoot">
          <span>
            {s.busy || s.write
              ? '任务运行或等待写入确认时，暂时不能修改技能。'
              : '修改即时生效。自动选择仅使用 .agent 共享目录，选中的技能正文会发给对应模型。'}
          </span>
          <button type="button" onClick={close}>
            完成
          </button>
        </div>
      </div>
    </dialog>
  )
}
