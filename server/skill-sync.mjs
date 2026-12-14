// @failureMode fail-closed
// Local, user-confirmed promotion. No caller-supplied paths, script execution,
// remote downloads or automatic changes to the policy baseline.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  readlinkSync,
  realpathSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import {
  listSkills,
  autoSkillStatus,
  autoCatalog,
  sensitive,
  trustedRoots,
  validName,
  withoutImplicitPolicy,
  maxSkillManifestBytes,
} from './skills.mjs'

const digest = (value) => createHash('sha256').update(value).digest('hex')
const clients = ['claude', 'codex']
const layers = { claude: '.claude', codex: '.codex', agent: '.agent', agents: '.agents' }
const fixed = ['memory', 'verify', 'worktrees', 'remote-exec']
// Older clients may lack an explicit nativeOnly registry. Keep their
// reserved adapter names out of the distributed list, but still exclude
// exact matches (SHA-256 of the normalized lowercase name) from migration.
const legacyReserved = new Set([
  '297ac45aa32ed37f1cc44c154bc0c71ae0b7fd3c8b9544f1cb1fa0934cceb006',
  '6b27eba5652b46d31ef75f17784c2709ac019809c47ca538e91c0ab54a80892f',
  '9e44b9b6e2035bb6000b5e96c022eaf4968812ac480810f894cb1b349cf91e88',
  'b045b907a9d965f0926febe4ca090f231e0ef2e697473c0eb2c2ce09e040c64b',
  'c1f8b25a93e410620197b6e095ddf83d11ebba58fe083a359e7e7ed34575d3c8',
  'e38d9a1621eaeee93d7418e0867a9b8e809841772d148e6fbdd41d35134eacda',
])
const inspect = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false })
const key = (s) => s.normalize('NFC').toLowerCase()
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino
const relativeName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
function refuse(message) {
  throw new SkillSyncError(message)
}
class SkillSyncError extends Error {}
function check(ok, msg = '目录或文件已发生变化，请刷新后重新预览') {
  if (!ok) refuse(msg)
}

function baseDir(home) {
  const root = realpathSync.native(home)
  check(
    root === resolve(home) && !/^[/\\]{2}/.test(root) && inspect(home)?.isDirectory(),
    '请使用本机真实用户目录',
  )
  return root
}
function safeDir(root, parts, create = false) {
  let path = root
  for (const part of parts) {
    check(part && part !== '.' && part !== '..' && !/[\\/:]/.test(part))
    path = join(path, part)
    if (!inspect(path)) {
      if (!create) return null
      mkdirSync(path, { mode: 0o700 })
    }
    check(
      inspect(path)?.isDirectory() && realpathSync.native(path) === path,
      '技能根目录包含链接或异常路径，已停止',
    )
  }
  return path
}

function regular(path, cap = maxSkillManifestBytes) {
  const info = inspect(path)
  check(
    info?.isFile() && info.nlink === 1n && info.size <= BigInt(cap) && realpathSync.native(path) === path,
    '文件过大、不可用或包含链接，不能自动整合',
  )
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    const current = () => fstatSync(fd, { bigint: true })
    check(same(info, current()))
    const data = Buffer.alloc(Number(info.size))
    let offset = 0
    while (offset < data.length) {
      const n = readSync(fd, data, offset, data.length - offset, offset)
      check(n > 0)
      offset += n
    }
    check(
      same(info, inspect(path)) &&
        info.ctimeNs === current().ctimeNs &&
        info.size === current().size &&
        realpathSync.native(path) === path,
    )
    return { data, mode: Number(info.mode & 0o777n), hash: digest(data) }
  } finally {
    closeSync(fd)
  }
}
function decode(data) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    refuse('仅能预览 UTF-8 文本资源，无法同步此文件')
  }
}
function metadata(root) {
  const dir = safeDir(root, ['.agent'])
  const originals = new Map()
  function read(name, format = 'json') {
    if (!dir || !inspect(join(dir, name))) return null
    const value = regular(join(dir, name))
    originals.set(name, value)
    const text = decode(value.data)
    if (format === 'text') return text
    try {
      return JSON.parse(text)
    } catch {
      refuse('共享技能清单格式异常，未改动任何配置')
    }
  }
  const routing = read('skill-routing.json')
  const topology = read('skill-topology.json')
  const bridges = read('consumer-skill-bridges.json')
  const doc = read('SKILL_ROUTING.md', 'text')
  if (originals.size) {
    check(
      routing?.schemaVersion === 1 &&
        Array.isArray(routing.registry) &&
        topology?.schemaVersion === 1 &&
        topology.sharedSha256 &&
        !Array.isArray(topology.sharedSha256) &&
        typeof topology.sharedSha256 === 'object' &&
        (!bridges || bridges.farmOwner === 'shared'),
      '本机共享库的路由或摘要不完整，先修复清单再同步',
    )
    if (bridges)
      check(
        doc?.includes('## Canonical routing') && doc.includes('## Explicit invocation only'),
        '当前路由说明版本不兼容，未写入',
      )
  }
  return { routing, topology, bridges, doc, originals }
}
function exceptions(meta) {
  const cc = meta.bridges?.claude
  return new Set(
    [
      ...fixed,
      ...(meta.routing?.nativeOnly || []),
      ...(cc?.nativeSpecializations || []),
      ...(cc?.preservedAliases || []),
      ...(cc?.explicitAdapters || []),
      ...(cc?.explicitAliases || []),
      ...Object.keys(cc?.excludedCodex || {}),
    ].map(key),
  )
}
const skillDir = (root, source, name) => join(root, layers[source], 'skills', name)
function linkTo(path, target) {
  const info = inspect(path)
  if (!info?.isSymbolicLink()) return false
  try {
    return resolve(dirname(path), readlinkSync(path)) === target && realpathSync.native(path) === target
  } catch {
    return false
  }
}
function scan(root, meta) {
  const protectedNames = exceptions(meta)
  const dirs = new Map([...trustedRoots(root).values()].map((e) => [e.source, e.dir]))
  const names = new Map()
  const aliasTargets = new Set()
  for (const source of [...clients, 'agent', 'agents', 'codex-system', 'gemini']) {
    const dir = dirs.get(source)
    if (!dir) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const { name } = entry
      // Moving a native directory would break differently named links to
      // it. Inspect the literal link only; never traverse arbitrary targets.
      if (entry.isSymbolicLink()) aliasTargets.add(key(resolve(dir, readlinkSync(join(dir, name)))))
      if (!validName(name)) continue
      const k = key(name)
      if (!names.has(k)) names.set(k, [])
      names.get(k).push({ source, name })
    }
  }
  const results = []
  let local = 0,
    linked = 0
  for (const [k, entries] of names) {
    const natives = entries.filter((entry) => clients.includes(entry.source))
    if (!natives.length) continue
    for (const { source, name } of natives) {
      const dir = skillDir(root, source, name)
      const canonical = skillDir(root, 'agent', name)
      const stat = inspect(dir)
      if (stat?.isSymbolicLink() && dirs.has('agent') && linkTo(dir, canonical)) {
        linked++
        continue
      }
      if (!stat?.isDirectory() || realpathSync.native(dir) !== dir) continue
      const card = inspect(join(dir, 'SKILL.md'))
      if (!card) continue
      if (protectedNames.has(k) || legacyReserved.has(digest(k))) {
        local++
        continue
      }
      let reason = ''
      if (!card.isFile() || card.nlink !== 1n || card.size > 98304n) reason = '文件异常、过大或为链接'
      else if (entries.length !== 1) reason = '多个来源同名，保留各自版本'
      else if (aliasTargets.has(key(dir))) reason = '已有别名指向原目录，需先核对，已保留原位置'
      else if (!relativeName.test(name) || name.length > 64) reason = '共享名需为小写英文、数字或连字符'
      else if (
        meta.routing?.registry.some((row) => key(row.name) === k) ||
        meta.topology?.sharedRoles?.[name]
      )
        reason = '路由清单已有同名项'
      results.push({ source, name, reason, updatedAt: Number(card.mtimeMs) })
    }
  }
  results.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))
  return { items: results, local, linked }
}

export function skillInventory(home = homedir()) {
  const skills = listSkills(home)
  const status = autoSkillStatus(home)
  try {
    const root = baseDir(home)
    const meta = metadata(root)
    return { skills, ...status, sync: { ...scan(root, meta), managed: !!meta.routing } }
  } catch (e) {
    return {
      skills,
      ...status,
      sync: {
        items: [],
        error: e instanceof SkillSyncError ? e.message : '无法核对本机技能目录，请检查权限与清单',
      },
    }
  }
}

// Only portable, fully previewable packages can be promoted. Do not import
// native adapters or runtime policies as generic executable capabilities.
function readPackage(dir, name) {
  const files = []
  let bytes = 0,
    entries = 0
  function visit(path, prefix, depth) {
    check(depth <= 7, '资源层级过深')
    for (const filename of readdirSync(path).sort()) {
      check(
        ++entries <= 80 &&
          !/^[.]|[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(filename) &&
          !/^(?:node_modules|__pycache__|credentials?|auth|accounts?|settings|id_rsa|token|secrets?|hooks?|cookies?)(?:\.|$)/i.test(
            filename,
          ),
        '包含隐藏文件、专用配置或过多资源，需单独审核',
      )
      const file = join(path, filename),
        info = inspect(file),
        rel = prefix + filename
      if (info?.isDirectory()) {
        check(realpathSync.native(file) === file)
        visit(file, rel + '/', depth + 1)
        continue
      }
      check(
        /\.(?:md|txt|csv|rst|json|toml|ya?ml|py|js|mjs|ts|ps1|sh|css|html|tex)$/i.test(filename),
        '包含二进制或不可预览资源，需单独审核',
      )
      const body = regular(file, 98304)
      bytes += body.data.length
      check(bytes <= 256 * 1024, '预览资源总量超过 256 KiB，需单独审核')
      const text = decode(body.data)
      check(
        !sensitive(text) &&
          !sensitive(rel) &&
          !/(?:[a-z]:[\\/](?:users|documents and settings)[\\/]|\/(?:home|Users)\/[^/\s]+\/|\.claude[\\/]|\.codex[\\/]|CLAUDE_PLUGIN_ROOT|CODEX_HOME|CLAUDE_SKILL_DIR|<\s*system-reminder|https?:\/\/(?:auth\.openai\.com|[^\s]+[?&](?:key|code|token|sig)=))/i.test(
            text,
          ),
        '发现疑似凭据、敏感指令或客户端专属依赖，保留在原处',
      )
      files.push({ path: rel, text, ...body })
    }
  }
  visit(dir, '', 0)
  const card = files.find((f) => f.path === 'SKILL.md')
  check(card, '缺少 SKILL.md')
  const header = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n/.exec(card.text)
  check(header && card.text.slice(header[0].length).trim(), '技能需要完整的 YAML 头和正文')
  const meta = header[1]
  const fields = [...meta.matchAll(/^([A-Za-z0-9_-]+)\s*:/gm)].map((m) => m[1])
  check(
    meta.split(/\r?\n/).every((line) => !line.trim() || /^[ \t#]/.test(line) || /^[a-z-]+:/.test(line)) &&
      fields.every((f) => ['name', 'description', 'license', 'metadata', 'compatibility'].includes(f)) &&
      new Set(fields).size === fields.length &&
      !/(?:^|\s)(?:disable-model-invocation|user-invocable|allow_implicit_invocation|context|hooks|allowed-tools|agent|model)\s*:/im.test(
        meta,
      ) &&
      !/^(?![ \t#]|$)[^:\r\n]+$/m.test(meta),
    '含原生权限、手动限制或无法安全合并的配置，需单独审核',
  )
  check(/^name:[ \t]*([a-z0-9-]+)[ \t]*\r?$/m.exec(meta)?.[1] === name, '目录名与技能名称不符')
  check(
    /^description:[ \t]*[^\s]/m.test(meta) && !/^description:[ \t]*(?:""|'')[ \t]*$/m.test(meta),
    '缺少技能描述',
  )
  check(
    !/^(?:\s*["']|[ \t]*<<:|---)|^license:[^\r\n]*\b(?:NC|noncommercial|proprietary)\b/im.test(meta),
    '元数据需要人工核对，不能直接共享',
  )
  check(card.text.length <= 35970, '技能正文超出 ty 的 36000 字符限制，不能同步')
  check(
    !/pointer card|路由指针|codex adapter|native explicit-invocation adapter|\.agent\/skills\//i.test(
      card.text,
    ),
    '原生适配或指针应保留在原客户端',
  )
  const policy = files.find((f) => f.path === 'agents/openai.yaml')
  if (policy) {
    const displayOnly = withoutImplicitPolicy(policy.text)
    check(
      !/allow_implicit_invocation|policy\s*:|dependencies\s*:|tools\s*:/i.test(displayOnly) &&
        displayOnly.split(/\r?\n/).every((line) => !line.trim() || /^(?:interface:|#|[ \t])/.test(line)),
      '存在独立启用策略或外部工具声明，需单独审核',
    )
  }
  check(!files.some((f) => /^agents\//i.test(f.path) && f !== policy), '存在专属 Agent 配置，不能直接共享')
  const insert = !/^@failureMode fail-(?:soft|closed)\s*$/m.test(card.text.slice(0, 1600))
  if (insert) {
    const text = header[0] + '@failureMode fail-closed\n\n' + card.text.slice(header[0].length)
    check(header[0].length < 1500 && Buffer.byteLength(text) <= 98304, '头部过长，无法加入共享失败策略')
    card.text = text
    card.data = Buffer.from(text)
  }
  const paths = new Set(files.map((f) => f.path))
  for (const m of card.text.matchAll(/\]\(([^)\r\n]+)\)/g)) {
    const target = m[1].trim().split('#')[0]
    if (!target || /^(?:https?:\/\/|mailto:)/i.test(target)) continue
    check(
      !target.includes('..') &&
        !target.startsWith('/') &&
        paths.has(target.replace(/^\.\//, '').replaceAll('%20', ' ')),
      '发现未包含的本地引用，请补齐引用文件后重试',
    )
  }
  return { files, insert }
}

function plan(home, source, name) {
  check(
    clients.includes(source) && validName(name) && relativeName.test(name) && name.length <= 64,
    '无效的技能来源或名称',
  )
  const root = baseDir(home)
  const meta = metadata(root)
  const item = scan(root, meta).items.find((row) => row.name === name && row.source === source)
  check(item && !item.reason, item?.reason || '该技能不是可迁移的新技能，或已属于专用入口')
  for (const layer of Object.values(layers)) safeDir(root, [layer, 'skills'])
  const src = skillDir(root, source, name)
  const { files, insert } = readPackage(src, name)
  const stamp = digest(
    JSON.stringify([
      source,
      name,
      String(inspect(src).ino),
      files.map((f) => [f.path, f.hash, f.mode]),
      [...meta.originals].map(([n, v]) => [n, v.hash]),
    ]),
  )
  // Build the proposed records in memory. Reject an oversized result before
  // asking for approval or moving any files, not after a .pending write.
  const changes = policyChanges({ meta, files, name })
  for (const content of changes.values())
    check(content.length <= maxSkillManifestBytes, '同步后共享清单将超过 1 MiB，请先整理清单')
  return { root, meta, src, source, name, files, stamp, insert, changes }
}

function publishPlan({ source, name, files, insert, stamp, meta }) {
  return {
    source,
    name,
    stamp,
    insert,
    managed: !!meta.routing,
    files: files.map(({ path, text }) => ({ path, text })),
    steps: [
      '先将原始目录完整备份到 ~/.hiveflow/skill-backups/，保留原始内容。',
      '将预览版本作为唯一共享源放到 ~/.agent/skills/' + name + '。',
      '建立 ~/.agents/skills/' + name + ' 和 ~/.claude/skills/' + name + ' 到共享源的同名链接。',
      ...(source === 'codex'
        ? ['为避免同名遮挡，Codex 将通过 .agents 读取，原 .codex 入口仅保留在备份中。']
        : []),
      ...(insert ? ['按共享规范补入 @failureMode fail-closed，已显示在下方正文中。'] : []),
      meta.routing
        ? '登记为共享自动候选，仅更新本项的路由和校验摘要，其他技能与启用开关不变。'
        : '当前没有共享路由清单。ty 仅手动选择此项，其他客户端按自己的发现规则加载。',
    ],
  }
}
export function previewSkill(source, name, home = homedir()) {
  try {
    return publishPlan(plan(home, source, name))
  } catch (e) {
    if (e instanceof SkillSyncError) throw e
    refuse('技能读取失败，请检查目录和权限')
  }
}

function policyChanges({ meta, files, name }) {
  const { routing, topology, doc } = meta
  const changes = new Map()
  if (!routing) return changes
  check(
    !topology.farm?.[name] &&
      !Object.keys(topology.sharedSha256).some((k) => k.startsWith(name + '/')) &&
      routing.registry.length < 256,
    '技能已在摘要中登记，或路由清单已满',
  )
  // Only extend the approved record. Never regenerate a baseline from all
  // files on disk; that would silently approve unrelated edits.
  routing.registry.push({ name, invocation: 'auto', signals: [name] })
  const quote = String.fromCharCode(96)
  if (doc) {
    const heading = '## Explicit invocation only'
    const split = doc.indexOf(heading)
    check(
      split >= 0 && split === doc.lastIndexOf(heading) && !doc.includes(quote + name + quote),
      '路由说明含同名项或格式不受支持',
    )
    const nl = doc.includes('\r\n') ? '\r\n' : '\n'
    const line = '| ' + name + ' | ' + quote + name + quote + ' |'
    changes.set(
      'SKILL_ROUTING.md',
      Buffer.from(doc.slice(0, split).trimEnd() + nl + line + nl + nl + doc.slice(split)),
    )
  }
  if (topology.sharedRoles || topology.farm || topology.counts) {
    const { counts, sharedRoles, farm } = topology
    check(
      counts &&
        sharedRoles &&
        farm &&
        ['shared', 'cc', 'farm', 'codex'].every((k) => Number.isSafeInteger(counts[k]) && counts[k] >= 0) &&
        counts.shared === Object.keys(sharedRoles).length &&
        counts.farm === Object.keys(farm).length,
      '共享库统计与基线不一致，请先核对',
    )
    counts.shared++
    counts.farm++
    // Compute consumer totals from the managed baseline. A newly installed
    // source isn't part of that baseline yet, even when it came from Claude.
    counts.cc++
    sharedRoles[name] = 'implementation'
    farm[name] = { kind: 'junction', owner: 'shared', role: 'implementation' }
  }
  for (const f of files) topology.sharedSha256[name + '/' + f.path] = digest(f.data)
  for (const [key, value] of [
    ['skill-routing.json', routing],
    ['skill-topology.json', topology],
  ]) {
    changes.set(key, Buffer.from(JSON.stringify(value, null, 2) + '\n'))
  }
  return changes
}

function persist(path, data, mode = 0o600) {
  writeFileSync(path, data, { flag: 'wx', mode, flush: true })
  check(regular(path).hash === digest(data), '写入后核对失败')
}
function replaceMetadata(path, before, data) {
  const temp = path + '.' + randomUUID() + '.pending'
  persist(temp, data, before.mode)
  check(regular(path).hash === before.hash, '路由或摘要被其他进程更改，未覆盖')
  renameSync(temp, path)
}

function migrate(selected) {
  const { root, name, source, src, files, meta, stamp, changes } = selected
  const staging = safeDir(root, ['.hiveflow', 'skill-backups'], true)
  const id = randomUUID()
  const backup = join(staging, id)
  const canonical = skillDir(root, 'agent', name)
  const cc = skillDir(root, 'claude', name)
  const farm = skillDir(root, 'agents', name)
  const original = join(backup, 'original')
  const shared = safeDir(root, ['.agent'], true)
  const snapshots = []
  const links = []
  const originalId = inspect(src)
  let destinationId
  let archived = false
  const owners = new Map()
  const verifyRoot = () => {
    check(safeDir(root, ['.hiveflow', 'skill-backups', id]) === backup)
    for (const layer of ['.agent', '.agents', '.claude', layers[source]])
      check(safeDir(root, [layer, 'skills']))
    for (const [path, identity] of owners) check(same(identity, inspect(path)))
  }
  mkdirSync(backup, { mode: 0o700 })
  for (const layer of ['.agent', '.agents', '.claude']) safeDir(root, [layer, 'skills'], true)
  for (const path of [backup, shared, dirname(cc), dirname(farm), dirname(canonical), dirname(src)])
    owners.set(path, inspect(path))
  verifyRoot()
  persist(
    join(backup, 'record.json'),
    Buffer.from(
      JSON.stringify(
        {
          version: 1,
          name,
          source,
          stamp,
          files: files.map((f) => ({ path: f.path, old: f.hash, next: digest(f.data) })),
          metadata: [...changes].map(([path, content]) => ({
            path,
            old: meta.originals.get(path).hash,
            next: digest(content),
          })),
        },
        null,
        2,
      ),
    ),
  )
  for (const [filename] of changes) persist(join(backup, filename), meta.originals.get(filename).data)
  try {
    check(plan(root, source, name).stamp === stamp)
    check(!inspect(canonical) && !inspect(farm) && (source === 'claude' || !inspect(cc)))
    check(originalId?.isDirectory() && same(originalId, inspect(src)) && !inspect(original))
    // Move only the exact previewed source to an exclusive backup. The
    // destination is a fresh skill; no existing shared files are overwritten.
    renameSync(src, original)
    archived = true
    check(same(originalId, inspect(original)))
    const saved = readPackage(original, name).files
    check(
      saved.length === files.length &&
        saved.every(
          (f, i) => f.hash === files[i].hash && f.path === files[i].path && f.mode === files[i].mode,
        ),
    )
    mkdirSync(canonical, { mode: 0o700 })
    destinationId = inspect(canonical)
    for (const file of files) {
      const parts = file.path.split('/')
      const leaf = parts.pop()
      const dir = safeDir(canonical, parts, true)
      persist(join(dir, leaf), file.data, file.mode & 0o700)
    }
    for (const path of [farm, cc]) {
      verifyRoot()
      check(!inspect(path) && same(destinationId, inspect(canonical)))
      symlinkSync(canonical, path, process.platform === 'win32' ? 'junction' : 'dir')
      links.push({ path, stat: inspect(path) })
      check(linkTo(path, canonical), '链接创建后核对失败')
    }
    for (const [filename, before] of meta.originals)
      check(regular(join(shared, filename)).hash === before.hash)
    for (const [filename, content] of changes) {
      verifyRoot()
      const path = join(shared, filename)
      const before = meta.originals.get(filename)
      replaceMetadata(path, before, content)
      snapshots.push({ path, before, hash: digest(content) })
    }
    verifyRoot()
    check(
      linkTo(cc, canonical) &&
        linkTo(farm, canonical) &&
        files.every((f) => regular(join(canonical, f.path)).hash === digest(f.data)),
    )
    if (meta.routing) check(autoCatalog(root).choose(name)?.source === 'agent', '路由校验失败')
    check(listSkills(root).some((x) => x.name === name && x.source === 'agent'))
    return { ok: true, name, source, backupId: id, managed: !!meta.routing }
  } catch {
    let recovered = true
    const undo = (fn) => {
      try {
        verifyRoot()
        fn()
      } catch {
        recovered = false
      }
    }
    for (const { path, before, hash } of snapshots.reverse())
      undo(() => replaceMetadata(path, { hash, mode: before.mode }, before.data))
    for (const { path, stat } of links.reverse())
      undo(() => {
        check(same(stat, inspect(path)) && linkTo(path, canonical))
        unlinkSync(path)
      })
    if (destinationId)
      undo(() => {
        check(same(destinationId, inspect(canonical)) && !inspect(join(backup, 'incomplete')))
        renameSync(canonical, join(backup, 'incomplete'))
      })
    if (archived)
      undo(() => {
        check(!inspect(src) && same(originalId, inspect(original)))
        renameSync(original, src)
      })
    refuse(
      recovered
        ? '同步未完成，原技能和配置已恢复。请刷新后重试'
        : '同步中发生并发修改，已保留备份，请检查 skill-backups 下的 ' + id,
    )
  }
}

export function syncSkill({ source, name, stamp, confirmed }, home = homedir()) {
  check(
    confirmed === true && typeof stamp === 'string' && /^[a-f0-9]{64}$/.test(stamp),
    '请先预览并确认本次同步',
  )
  try {
    const prepared = plan(home, source, name)
    check(prepared.stamp === stamp, '预览已过期，文件或配置发生了变化，请重新预览')
    const lockDir = safeDir(prepared.root, ['.hiveflow'], true)
    const lock = join(lockDir, 'skill-sync.lock')
    let fd
    try {
      fd = openSync(lock, 'wx', 0o600)
    } catch {
      refuse('其他同步正在运行，或上次操作异常退出，请检查同步锁')
    }
    const own = fstatSync(fd, { bigint: true })
    try {
      return migrate(prepared)
    } finally {
      closeSync(fd)
      if (same(own, inspect(lock))) unlinkSync(lock)
    }
  } catch (e) {
    if (e instanceof SkillSyncError) throw e
    refuse('无法同步，请检查目录、权限和技能文件')
  }
}

export function createSkillSync({ home = homedir(), busy = () => false, onChange = () => {} } = {}) {
  const previews = new Map()
  return function request(data) {
    const shape = Object.keys(data || {})
      .sort()
      .join()
    if (shape === 'action' && data.action === 'scan') return skillInventory(home)
    if (shape === 'action,name,source' && data.action === 'preview') {
      const result = previewSkill(data.source, data.name, home)
      const ticket = randomUUID()
      previews.set(ticket, {
        source: data.source,
        name: data.name,
        stamp: result.stamp,
        expiresAt: Date.now() + 300000,
      })
      if (previews.size > 16) previews.delete(previews.keys().next().value)
      return { ...result, ticket }
    }
    if (
      shape !== 'action,confirmed,name,source,stamp,ticket' ||
      data.action !== 'sync' ||
      data.confirmed !== true
    )
      refuse('只接受已预览的技能同步操作')
    const old = previews.get(data.ticket)
    previews.delete(data.ticket)
    check(
      old &&
        old.source === data.source &&
        old.name === data.name &&
        old.stamp === data.stamp &&
        old.expiresAt > Date.now(),
      '同步预览已失效，请重新预览',
    )
    check(!busy(), '运行或审批期间不能同步技能，请稍后重试')
    const result = syncSkill(data, home)
    onChange()
    return result
  }
}

export async function skillCommand(args) {
  const [action = 'scan', source, name, ...extra] = args
  const help =
    'ty skills scan [--json]  ·  ty skills preview <claude|codex> <名称>  ·  ty skills sync <claude|codex> <名称>'
  if (action === '--help') return console.log(help)
  const request = createSkillSync()
  if ((action === 'scan' || action === '--json') && !name && (!source || source === '--json')) {
    const { skills, autoCandidates, sync } = request({ action: 'scan' })
    const summary = { visible: skills.length, automatic: autoCandidates.length, ...sync }
    if (args.includes('--json')) return console.log(JSON.stringify(summary))
    console.log('当前可见 ' + summary.visible + ' 项 · 可自动选择 ' + summary.automatic + ' 项')
    if (sync.error) throw Error(sync.error)
    for (const item of sync.items)
      console.log(item.source + '  ' + item.name + '  ' + (item.reason || '可预览'))
    if (!sync.items.length) console.log('暂无需要合并的本机技能。')
    return console.log(help)
  }
  if (!['preview', 'sync'].includes(action) || extra.length || !source || !name) throw Error(help)
  if (action === 'sync' && (!process.stdin.isTTY || !process.stdout.isTTY))
    throw Error('同步须在交互终端预览确认，或在 GUI 的技能管理中完成')
  const candidate = request({ action: 'preview', source, name })
  console.log(source + ' → .agent/skills/' + name + ' → .agents/skills/' + name)
  for (const line of candidate.steps) console.log('· ' + line)
  for (const f of candidate.files) console.log('\n--- ' + f.path + ' ---\n' + f.text)
  if (action !== 'sync') return
  const { createInterface } = await import('node:readline/promises')
  const cli = createInterface({ input: process.stdin, output: process.stdout, historySize: 0 })
  try {
    const answer = await cli.question(
      '\n确认允许上述备份、共享与分发？请输入完整技能名 ' + name + '，其他输入取消。 ',
    )
    if (answer !== name) return console.log('未同步，原目录保持不变。')
    const { stamp, ticket } = candidate
    const result = request({ action: 'sync', source, name, stamp, ticket, confirmed: true })
    console.log('已同步 ' + result.name + ' · 备份在 ~/.hiveflow/skill-backups/' + result.backupId)
  } finally {
    cli.close()
  }
}
