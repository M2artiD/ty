import React, { useState, useEffect, useRef } from 'react'
import {
  X,
  Check,
  ChevronRight,
  ChevronLeft,
  Plus,
  Minus,
  Search,
  FileCode2,
  ClipboardList,
  Lightbulb,
  BookOpen,
  Settings2,
  TriangleAlert,
} from 'lucide-react'
import { graph, roles, roleName, instruction } from '../workflow.mjs'
import { Logo, Bot } from './Visuals'
import { post } from './client'
import Accounts from './Accounts'
import { TeamPresets } from './TeamPresets'
import { UsagePanel } from './Usage'
import Skills from './Skills'

function Modal({ title, children, close, back, wide }) {
  const ref = useRef()
  useEffect(() => {
    ref.current.showModal()
    ref.current.querySelector('[data-focus]')?.focus()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialogInner">
        <header>
          {back && (
            <button className="icon" onClick={back} aria-label="返回">
              <ChevronLeft />
            </button>
          )}
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={close}>
            <X />
          </button>
        </header>
        <div className="dialogBody">{children}</div>
      </div>
    </dialog>
  )
}

const templates = [
  {
    name: '项目开发',
    icon: FileCode2,
    mode: 'swarm',
    desc: '分析代码、提出实现方案，交叉检查后交付',
    prompt: '请在当前项目中实现以下功能，保留已有行为并提供验证步骤。\n\n功能需求：',
    tasks: [
      '检查项目结构，提出最小改动计划和验收标准。',
      '设计关键实现与自动化测试，给出具体代码。',
      '审查计划中的回归风险、并发和边界条件。',
      '综合意见完成实现。如果只有读权限，给出可使用的补丁和验证命令。',
    ],
  },
  {
    name: '多模型评审',
    icon: ClipboardList,
    mode: 'parallel',
    desc: '多个模型独立评审同一个问题，逐份对比',
    prompt: '请独立评估以下方案的可行性、风险和改进方向，按影响大小排序。\n\n方案：',
  },
  {
    name: '创意策划',
    icon: Lightbulb,
    mode: 'swarm',
    desc: '并行探索创意和限制，形成一份可执行计划',
    prompt: '请给出一份可以执行的策划方案。\n\n主题与受众：',
    tasks: [
      '提炼受众、目标、资源约束和衡量标准。',
      '构思三个有差异的创意并说明各自优势。',
      '评估可能的阻力、成本和风险。',
      '选定一个创意，形成分步骤的执行计划和检查清单。',
    ],
  },
  {
    name: '技术写作',
    icon: BookOpen,
    mode: 'swarm',
    desc: '从写作提纲、正文起草到事实核查与定稿',
    prompt: '请根据提供的材料撰写技术文档。\n\n读者与材料：',
    tasks: [
      '定义读者，列出文档提纲。',
      '依据材料起草完整正文，附可复现的例子。',
      '独立整理需核实的事实和容易误读的术语。',
      '编辑成完整文档，明确标注缺少来源的说法。',
    ],
  },
]

export default function Dialogs({
  modal,
  open,
  session,
  sessions,
  select,
  patch,
  providers,
  setProviders,
  toast,
  project,
  send,
  create,
}) {
  const { type, id, from } = modal
  const close = () => open(null)
  const back = from ? () => open(from) : undefined
  const go = (next, value) => open(next, value, type)
  const [query, setQuery] = useState(type === 'rename' ? session.title : '')
  const [config, setConfig] = useState(session.config[id] || {})
  const [info, setInfo] = useState(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [key, setKey] = useState('')
  const find = (key) => providers.find((x) => x.id === key)
  const p = find(type === 'role' ? config.provider : id)
  const parent = p?.parent || p?.id
  const aliases = providers.filter((x) => x.parent === parent && x.parent)
  const { mode, extra } = session
  const brief = mode === 'meeting' && session.brief
  const ids = graph(mode, extra, brief).flat()
  const dialog = (title, content, wide = false) => (
    <Modal {...{ title, close, back, wide }}>
      {content}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
  useEffect(() => {
    if (type === 'changes')
      post('changes', {})
        .then(setInfo)
        .catch((e) => setError(e.message))
  }, [type])
  const updateKey = async (value) => {
    setPending(true)
    try {
      const result = await post('key', { id, key: value.trim() })
      setProviders(result.providers)
      toast(value ? '已在本机进程中设置密钥，尚未发起调用' : '已清除临时密钥')
      open('models')
    } catch (e) {
      setError(e.message)
    } finally {
      setPending(false)
    }
  }
  if (type === 'accounts') return dialog('账号管理', <Accounts {...{ providers, setProviders }} />)
  if (type === 'team')
    return dialog('我的团队', <TeamPresets {...{ session, providers, patch, close, project }} />)
  if (type === 'skills')
    return dialog(
      '本机 Skills 与运行限制',
      <Skills session={{ ...session, mode: id || session.mode }} {...{ patch, close }} />,
      true,
    )
  if (type === 'usage') return dialog('用量统计', <UsagePanel {...{ sessions, session }} />, true)
  if (type === 'models')
    return dialog(
      '模型管理',
      <>
        <p>CLI 使用本机登录。API 密钥仅在本次服务进程中使用，也可以通过环境变量提供。</p>
        <button className="row accent" onClick={() => go('accounts')}>
          <Plus />
          添加或批量导入多个账号
          <ChevronRight />
        </button>
        {['本地 CLI', '模型 API'].map((title, i) => (
          <React.Fragment key={title}>
            <h3>{title}</h3>
            {providers
              .filter((x) => !x.parent && (i ? x.protocol !== 'cli' : x.protocol === 'cli'))
              .map((x) => (
                <button className="row" key={x.id} onClick={() => go('model', x.id)}>
                  <Logo id={x.id} size={21} />
                  <b>{x.name}</b>
                  <span className={x.ready && x.id !== 'ollama' ? 'success' : ''}>
                    {x.protocol === 'cli'
                      ? x.ready
                        ? '已检测 · ' + x.version
                        : '未检测'
                      : x.id === 'ollama'
                        ? '本机接口'
                        : x.ready
                          ? '默认已配置'
                          : '默认未配置'}
                    {providers.some((a) => a.parent === x.id)
                      ? ' · ' + providers.filter((a) => a.parent === x.id).length + ' 个账号'
                      : ''}
                  </span>
                  <ChevronRight />
                </button>
              ))}
          </React.Fragment>
        ))}
      </>,
    )
  if (type === 'model')
    return dialog(
      p.name,
      <div className="form">
        {p.protocol === 'cli' ? (
          <>
            <p>
              {p.ready
                ? '已检测到 ' + p.name + ' ' + p.version + '。安装状态不代表已登录。'
                : '请先安装对应 CLI 并重启工作台。'}
            </p>
            <p>
              在项目终端运行 <code>{p.id}</code> 完成登录。在成员设置中留空模型 ID 将使用 CLI 默认模型。
            </p>
          </>
        ) : (
          <>
            <label>
              接口基址<code className="block">{p.base || '启动前请设置 HIVE_BASE_URL'}</code>
            </label>
            {id === 'custom' && (
              <p>
                填写兼容 Chat Completions 的服务根地址，通常以 /v1 结尾。使用启动环境变量 HIVE_BASE_URL 和
                HIVE_MODEL，重启服务后生效。
              </p>
            )}
            {id === 'ollama' ? (
              <p>
                请先运行 Ollama，选择成员时填入已下载的模型名称。可通过 <code>ollama list</code> 检查。
              </p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (key.trim()) updateKey(key)
                }}
              >
                <label>
                  API Key
                  <input
                    data-focus
                    autoComplete="off"
                    type="password"
                    placeholder={p.hasKey ? '已配置，输入可临时替换' : '输入 API Key'}
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                  />
                </label>
                <p>
                  也可以在启动前设置 <code>{p.env}</code>。清除临时密钥后会恢复环境变量。
                </p>
                <div className="actions">
                  {p.hasKey && (
                    <button type="button" disabled={pending} onClick={() => updateKey('')}>
                      清除临时密钥
                    </button>
                  )}
                  <button className="primary" disabled={pending || !key.trim() || !p.base}>
                    保存到内存
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>,
    )
  if (type === 'roles')
    return dialog(
      '调整分工',
      <>
        <p>
          {brief
            ? '成员先独立提案，再交叉评审，最后由纪要员汇总。本轮共 ' + (extra ? 7 : 5) + ' 次成员调用。'
            : mode === 'meeting'
              ? '主持人拟定议程，成员依次完成提案、互评和回应，纪要员记录共识与分歧并交付。每轮共 ' +
                (extra ? 11 : 8) +
                ' 次成员调用，会共享会议内容。'
              : mode === 'swarm'
                ? '规划师先拆解任务，中间成员并行独立作答，整合者读取所有结果并交付。'
                : '点击成员可切换模型并修改提示词。'}
        </p>
        {ids.map((key) => {
          const node = session.config[key]
          return (
            <button className="row" key={key} onClick={() => go('role', key)}>
              <Bot compact color={roles[key].color} />
              <b>{roleName(mode, key)}</b>
              <span>
                <Logo id={node.provider} />
                {find(node.provider)?.name || '请重新导入'}
              </span>
              <ChevronRight />
            </button>
          )
        })}
        {mode !== 'single' && (
          <button className="row accent" onClick={() => patch({ extra: !extra })}>
            {extra ? <Minus /> : <Plus />}
            {extra ? '移除额外成员' : '添加并行成员'}
          </button>
        )}
        {(mode === 'swarm' || (mode === 'meeting' && !brief)) && (
          <label className="check">
            <input
              type="checkbox"
              checked={session.review}
              onChange={() => patch({ review: !session.review })}
            />
            {mode === 'meeting'
              ? '主持人发言后暂停，由我确认或修改议程'
              : '规划完成后暂停，由我确认或修改计划'}
          </label>
        )}
        <div className="actions">
          <button className="primary" onClick={close}>
            完成
          </button>
        </div>
      </>,
    )
  if (type === 'role')
    return dialog(
      roleName(mode, id) + '设置',
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          patch({ config: { ...session.config, [id]: { ...config, model: config.model.trim() } } })
          if (back) back()
          else close()
        }}
      >
        <label>
          模型服务
          <select
            value={parent || ''}
            onChange={(e) => {
              const value = e.target.value
              const provider = find(value).ready
                ? value
                : providers.find((x) => x.parent === value)?.id || value
              setConfig({ ...config, provider, model: '' })
            }}
          >
            {!p && (
              <option value="" disabled>
                原账号不在本次服务中，请重新导入或切换
              </option>
            )}
            {providers
              .filter((x) => !x.parent)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                  {x.protocol === 'cli' ? ' · CLI' : ''}
                  {!x.ready && !providers.some((a) => a.parent === x.id) ? '（未接入）' : ''}
                </option>
              ))}
          </select>
        </label>
        {(p?.env || aliases.length > 0) && (
          <label>
            使用账号
            <select
              value={config.provider}
              onChange={(e) => setConfig({ ...config, provider: e.target.value, model: '' })}
            >
              <option value={parent}>默认账号{!find(parent)?.ready ? '（未配置）' : ''}</option>
              {aliases.map((a) => (
                <option value={a.id} key={a.id}>
                  {a.alias} · {a.model || '独立 CLI 配置'}
                </option>
              ))}
            </select>
          </label>
        )}
        {!p ? (
          <button type="button" className="accent" onClick={() => open('accounts')}>
            重新导入账号
          </button>
        ) : (
          !p.ready && (
            <button
              type="button"
              className="accent"
              onClick={() => (p.parent === 'codex' ? open('accounts') : open('model', p.id, 'models'))}
            >
              前往接入 {p.name}
              <ChevronRight />
            </button>
          )
        )}
        <label>
          模型 ID
          <input
            maxLength={150}
            value={config.model}
            placeholder={p?.model || (p?.protocol === 'cli' ? '留空使用 CLI 默认模型' : '填写模型名称')}
            onChange={(e) => setConfig({ ...config, model: e.target.value })}
          />
        </label>
        <label>
          角色提示词
          <textarea
            maxLength={2000}
            rows={5}
            value={config.task}
            placeholder={instruction(mode, id, brief)}
            onChange={(e) => setConfig({ ...config, task: e.target.value })}
          />
        </label>
        <div className="actions">
          <button type="button" onClick={() => setConfig({ ...config, task: '', model: '' })}>
            恢复默认
          </button>
          <button className="primary">
            <Check />
            保存设置
          </button>
        </div>
      </form>,
    )
  if (type === 'templates')
    return dialog(
      '工作流模板',
      <>
        <p>在新会话中使用预设分工，保留当前角色的模型选择。</p>
        {templates.map((t) => (
          <button
            className="row template"
            key={t.name}
            onClick={() => {
              const config = structuredClone(session.config)
              for (const key of Object.keys(config)) config[key].task = ''
              t.tasks?.forEach((task, i) => {
                config[['plan', 'build', 'review', 'final'][i]].task = task
              })
              create({ config, mode: t.mode, title: t.name, review: t.mode === 'swarm' }, t.prompt)
            }}
          >
            <t.icon />
            <div>
              <b>{t.name}</b>
              <p>{t.desc}</p>
            </div>
            <ChevronRight />
          </button>
        ))}
      </>,
    )
  if (type === 'search') {
    const list = sessions.filter((s) =>
      [s.title, ...s.turns.map((t) => t.prompt)].join(' ').toLowerCase().includes(query.toLowerCase()),
    )
    return dialog(
      '搜索会话',
      <>
        <label className="search">
          <Search />
          <input
            data-focus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索标题或任务内容"
          />
        </label>
        {!list.length && <p>没有匹配的会话</p>}
        {list.map((s) => (
          <button className="row" key={s.id} onClick={() => select(s.id)}>
            <b>{s.title}</b>
            <span>{s.turns.length} 轮</span>
            <ChevronRight />
          </button>
        ))}
      </>,
    )
  }
  if (type === 'rename')
    return dialog(
      '重命名会话',
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (query.trim()) {
            patch({ title: query.trim() })
            close()
          }
        }}
      >
        <input data-focus maxLength={60} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="actions">
          <button className="primary" disabled={!query.trim()}>
            保存
          </button>
        </div>
      </form>,
    )
  if (type === 'changes')
    return dialog(
      '项目改动',
      !info ? (
        <p>{error ? '' : '正在读取 Git 状态…'}</p>
      ) : !info.repo ? (
        <p>当前目录未检测到 Git 工作区。将 Git 项目文件夹拖到「启动 ty.cmd」上，可在新工作台查看改动。</p>
      ) : (
        <>
          <p>当前项目的 Git 状态，包含本轮之前的改动。下方仅展开未暂存的已跟踪文件差异。</p>
          <pre>{info.files || '工作区干净'}</pre>
          {info.diff && (
            <pre>
              {info.diff.split('\n').map((line, i) => (
                <div
                  key={i}
                  className={line.startsWith('+') ? 'success' : line.startsWith('-') ? 'warning' : ''}
                >
                  {line}
                </div>
              ))}
            </pre>
          )}
        </>
      ),
      true,
    )
  if (type === 'write')
    return dialog(
      '确认本轮写入',
      <>
        <p>
          <TriangleAlert /> {find(id).name}{' '}
          可在当前项目内修改文件。请只对可信项目和任务启用。中断不会撤销已经写入的内容。
        </p>
        <code className="block">{project.path}</code>
        <div className="actions">
          <button onClick={close}>取消</button>
          <button
            className="primary"
            onClick={() => {
              close()
              send(false, true)
            }}
          >
            允许本轮写入并发送
          </button>
        </div>
      </>,
    )
  return dialog(
    '使用指南',
    <>
      <h3>选择协作方式</h3>
      <p>蜂群协作先规划，再并行工作，最后汇总。并行对比让各模型独立回答。单独对话适合追问。</p>
      <h3>Agent 会议</h3>
      <p>
        输入 /swarm 加议题，或点「Agent
        会议」。主持人拟定议程，成员提出方案、互评并回应，最后形成纪要。会中可给全体或指定成员发言，自下一阶段起传入，纪要员会看到全部补充。2
        位讨论者基础调用 8 次，3 位基础调用 11 次。演示使用固定案例。
      </p>
      <h3>配置与发送</h3>
      <p>
        轻量会议保留提案、互评和纪要，按人数基础调用 5 或 7
        次。需要确认议程或相互回应时选完整会议。侧栏「我的团队」可保存分工或让所有成员使用指定账号。
      </p>
      <p>
        点击机器人切换模型，或在开头输入 @codex、@claude 等单独点名。Ctrl + Enter 发送，Enter
        换行。试运行仅播放离线示例。
      </p>
      <h3>工作区权限</h3>
      <p>
        HTTP/1.1 模式下，Codex、Claude Code 与远程模型 API 经本机 HTTP 代理发送推理请求。展开成员操作查看
        CONNECT、TLS 协商和实际响应版本。本地模型直连。严格模式不调用无法确认协议的 Antigravity CLI。
      </p>
      <p>
        点击输入框的 Skills，给全员或个别成员手动指定技能，或让每位成员按职责从共享目录选一项，也可以不选。
        启用自动选择后，每位参与选择的成员增加一次只读调用，会议互评和回应复用该成员的选择。
        手动指定优先。技能内容会传给相应模型。可在同一面板设置调用上限、Token 阈值与超时。
      </p>
      <p>用量统计可查看各个模型与账号的已上报用量。终端请运行 node cli.mjs，输入 /help 查看交互命令。</p>
      <p>
        默认只读。只有单独对话或整合者使用本机 CLI 时可以按轮开启写入。请使用可信项目，模型调用可能产生费用。
      </p>
      <h3>记录与隐私</h3>
      <p>
        会话保存在当前浏览器的本机站点中。最近 5 轮成功回答和问题最多截取 15000
        字符，跨模型共享。附件内容会并入问题，请勿提交密钥。刷新可自动重连，所有页面断开 30
        秒后中断，已发生的费用和写入不会回滚。
      </p>
      <button className="row" onClick={() => open('project')}>
        <Settings2 />
        查看项目目录
        <ChevronRight />
      </button>
    </>,
  )
}
