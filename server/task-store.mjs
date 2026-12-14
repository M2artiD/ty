// @failureMode fail-closed
// A writer must have a committed reservation before dispatch. Read-only work
// can continue with a visible warning. No prompt, path, provider or log columns.
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { modeNames as modes } from '../workflow.mjs'

const windows = process.platform === 'win32'
const idFormat = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const validId = (id) => typeof id === 'string' && idFormat.test(id)
const hash = (path) => createHash('sha256').update(windows ? path.toLowerCase() : path).digest('hex')
const stat = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false })
const unavailable = '任务记录不可用，请检查本机存储目录、权限和 Node.js 的 SQLite 支持'
const finished = new Set(['done', 'failed', 'stopped', 'paused'])
const checkStates = new Set(['passed', 'failed', 'unverified'])
const reviewStates = new Set(['reviewed', 'skipped', 'unconfirmed'])
const verdicts = new Set(['no_issue_seen', 'needs_changes', 'inconclusive'])
class TaskError extends Error {}

// Node 22 emits a warning synchronously on first loading the built-in. Do not
// change any warning policy for the rest of the CLI or its child processes.
let Database
function sqlite() {
  if (Database) return Database
  const emit = process.emitWarning
  try {
    process.emitWarning = function (message, type, ...args) {
      if (type === 'ExperimentalWarning' && String(message).startsWith('SQLite is an experimental')) return
      return emit.call(this, message, type, ...args)
    }
    Database = process.getBuiltinModule('node:sqlite')?.DatabaseSync
  } finally {
    process.emitWarning = emit
  }
  if (!Database) throw Error()
  return Database
}

function contains(parent, child) {
  const part = relative(parent, child)
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
}

// No Git subprocess or project-specified gitdir is followed. Linked worktrees
// have a .git file and are locked independently of their common repository.
function scopeFor(cwd) {
  let root = cwd
  for (let path = cwd; ; path = dirname(path)) {
    const marker = stat(join(path, '.git'))
    if (marker?.isDirectory() || marker?.isFile()) {
      root = path
      break
    }
    if (dirname(path) === path) break
  }
  const chain = []
  for (let p = root; ; p = dirname(p)) {
    chain.push(hash(p))
    if (dirname(p) === p) break
  }
  return chain
}

function localDirectory(path) {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) throw Error()
  const real = realpathSync.native(path)
  if (/^[\\/]{2}/.test(real) || !stat(real)?.isDirectory()) throw Error()
  return real
}

function storage(cwd, home, create) {
  const base = localDirectory(home)
  const dir = join(base, '.hiveflow', 'tasks')
  if (base !== resolve(home) || contains(cwd, dir) || contains(dir, cwd)) throw Error()
  for (const path of [dirname(dir), dir]) {
    if (!stat(path)) {
      if (!create) return
      try {
        mkdirSync(path, { mode: 0o700 })
      } catch (e) {
        if (e.code !== 'EEXIST') throw e
      }
    }
    const s = stat(path)
    if (!s?.isDirectory() || s.isSymbolicLink() || realpathSync.native(path) !== path) throw Error()
    if (!windows && (s.uid !== BigInt(process.getuid()) || s.mode & (path === dir ? 0o077n : 0o022n)))
      throw Error()
  }
  const file = join(dir, 'tasks.sqlite')
  if (!stat(file)) {
    if (!create) return
    try {
      closeSync(openSync(file, 'wx', 0o600))
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const path = file + suffix
    const s = stat(path)
    if (!s && suffix) continue
    if (!s?.isFile() || s.nlink !== 1n || s.isSymbolicLink()) throw Error()
    if (!windows && (s.uid !== BigInt(process.getuid()) || s.mode & 0o077n)) throw Error()
  }
  if (realpathSync.native(file) !== file) throw Error()
  return file
}

const schema = `
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, project TEXT NOT NULL, scope TEXT, ancestors TEXT,
  pid INTEGER, mode TEXT NOT NULL, writable INTEGER NOT NULL, demo INTEGER NOT NULL,
  calls INTEGER NOT NULL, stage INTEGER NOT NULL DEFAULT 0, completed INTEGER NOT NULL DEFAULT 0,
  total INTEGER, state TEXT NOT NULL, started INTEGER NOT NULL, updated INTEGER NOT NULL, ended INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS task_history ON tasks(project, started DESC);
CREATE INDEX IF NOT EXISTS task_status ON tasks(state, writable);
CREATE TABLE IF NOT EXISTS task_receipts (
  id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  local_check TEXT, word_review TEXT, verdict TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS task_execution (
  id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  attempts INTEGER NOT NULL, reused INTEGER NOT NULL, reported INTEGER NOT NULL
) STRICT;`

// Probe only for existence. An inaccessible or recycled PID blocks release.
export function exited(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error.code === 'ESRCH'
  }
}

function detectInterruptions(db) {
  for (const { pid } of db.prepare("SELECT DISTINCT pid FROM tasks WHERE state='running'").all()) {
    if (exited(pid))
      db.prepare("UPDATE tasks SET state='interrupted',pid=NULL WHERE pid=? AND state='running'").run(pid)
  }
}

function prune(db) {
  // Keep 500 recent historical rows globally. Never evict an active task or
  // an unresolved write lock, even if thousands of newer tasks have finished.
  db.exec(`DELETE FROM tasks WHERE rowid IN (
    SELECT rowid FROM tasks WHERE state IN ('done','failed','stopped','reviewed','unconfirmed','paused')
      OR (state='interrupted' AND writable=0)
    ORDER BY updated DESC, rowid DESC LIMIT -1 OFFSET 500)`)
}

export function transaction(cwd, home, create, fn) {
  const real = localDirectory(cwd)
  const Sqlite = sqlite()
  const file = storage(real, home, create)
  if (!file) return
  const db = new Sqlite(file)
  try {
    db.exec('PRAGMA busy_timeout=2000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
    if (create) db.exec(schema)
    const value = fn(db, hash(real), real)
    db.exec('COMMIT')
    return value
  } finally {
    // Closing a connection with an uncommitted transaction rolls it back.
    db.close()
  }
}

function checkWriters(db, chain) {
  const active = db.prepare(
    "SELECT scope, ancestors, state FROM tasks WHERE writable=1 AND state IN ('running','interrupted')",
  )
  for (const row of active.all()) {
    if (!chain.includes(row.scope) && !row.ancestors.split(',').includes(chain[0])) continue
    if (row.state === 'interrupted')
      throw new TaskError('重叠工作区有异常中断的写任务。请回到原任务目录核对进程和文件改动，再手动解除写锁')
    throw new TaskError('同一工作树或重叠目录已有写任务，请等待完成后再试')
  }
}

function metric(value, max = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= 0 && value <= max ? value : null
}

export function createTaskStore(cwd, { home = homedir() } = {}) {
  const access = (fn) => transaction(cwd, home, false, fn)
  function begin({ id = randomUUID(), mode, write = false, demo = false, calls }) {
    const writable = !demo && write
    try {
      if (!validId(id) || typeof mode !== 'string' || !Object.hasOwn(modes, mode) || !metric(calls, 100))
        throw new TaskError('任务编号、模式或调用数无效')
      if (typeof demo !== 'boolean' || typeof write !== 'boolean') throw new TaskError('任务权限无效')
      transaction(cwd, home, true, (db, project, real) => {
        detectInterruptions(db)
        const chain = writable ? scopeFor(real) : []
        if (writable) checkWriters(db, chain)
        const now = Date.now()
        db.prepare(`INSERT INTO tasks
          (id,project,scope,ancestors,pid,mode,writable,demo,calls,state,started,updated)
          VALUES(?,?,?,?,?,?,?,?,?,'running',?,?)`).run(
          id, project, chain[0] ?? null, chain.join(','), process.pid, mode, +writable, +demo, calls, now, now,
        )
        prune(db)
      })
    } catch (error) {
      if (error instanceof TaskError) throw error
      if (writable) throw new TaskError(unavailable + '，未取得写锁，未启动任务')
      return { id, warning: unavailable + '，本轮只读任务不留记录', update: () => '', finish: () => '' }
    }
    function save(data, end) {
      try {
        const { stage, completed, total, state } = data
        if (end && !finished.has(state) && !(writable ? state === 'interrupted' : state === 'unconfirmed')) throw Error()
        const release = end && state !== 'interrupted'
        const result = access((db, project) => {
          const now = Date.now()
          // A missing field means no new sample. Explicit null invalidates the
          // previous total, including a partial value seen while streaming.
          const updated = db.prepare(`UPDATE tasks SET stage=max(stage,?),completed=max(completed,?),
            total=CASE WHEN ? THEN ? ELSE total END,state=?,updated=?,ended=?,pid=?,
            scope=CASE WHEN ? THEN NULL ELSE scope END,
            ancestors=CASE WHEN ? THEN NULL ELSE ancestors END
            WHERE id=? AND project=? AND state='running' AND pid=?`).run(
            metric(stage, calls) ?? 0,
            metric(completed, calls) ?? 0,
            +Object.hasOwn(data, 'total'),
            demo ? null : metric(total),
            end ? state : 'running',
            now,
            end ? now : null,
            end ? null : process.pid,
            +release,
            +release,
            id,
            project,
            process.pid,
          )
          // A checkpoint may replay many outputs at zero new provider calls.
          // Keep activity and fresh usage separate from workflow completion.
          if (updated.changes === 1 && metric(data.attempts, calls) !== null &&
              metric(data.reused, calls - data.attempts) !== null && metric(data.reported, data.attempts) !== null) {
            db.prepare(`INSERT INTO task_execution(id,attempts,reused,reported) VALUES(?,?,?,?)
              ON CONFLICT(id) DO UPDATE SET attempts=excluded.attempts,reused=excluded.reused,reported=excluded.reported`)
              .run(id, data.attempts, data.reused, data.reported)
          }
          if (end && updated.changes === 1) {
            const local = checkStates.has(data.verification) ? data.verification : null
            const review = reviewStates.has(data.independentReview) ? data.independentReview : null
            const verdict = review === 'reviewed' && verdicts.has(data.reviewVerdict) ? data.reviewVerdict : null
            if (local || review)
              db.prepare('INSERT INTO task_receipts(id,local_check,word_review,verdict) VALUES(?,?,?,?)')
                .run(id, local, review, verdict)
            prune(db)
          }
          return updated.changes
        })
        if (result !== 1) throw Error()
        return ''
      } catch {
        return end && writable ? '任务结束记录未确认，请核对文件与本机写锁状态' : '任务进度记录未更新'
      }
    }
    return { id, warning: '', update: (data) => save(data, false), finish: (data) => save(data, true) }
  }

  function list(limit = 50) {
    try {
      if (!metric(limit, 500)) throw Error()
      const items = access((db, project) => {
        detectInterruptions(db)
        // Older ledgers remain readable before any new task migrates the schema.
        const receipts = !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='task_receipts'").get()
        const selectReceipt = receipts ? ',r.local_check,r.word_review,r.verdict' : ''
        const joinReceipt = receipts ? ' LEFT JOIN task_receipts r ON r.id=t.id' : ''
        const counts = !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='task_execution'").get()
        const selectCounts = counts ? ',e.attempts,e.reused,e.reported' : ''
        const joinCounts = counts ? ' LEFT JOIN task_execution e ON e.id=t.id' : ''
        return db.prepare(`SELECT t.id,t.mode,t.writable AS "write",t.demo,t.calls,t.stage,t.completed,
          t.total,t.state,t.started,t.updated,t.ended${selectReceipt}${selectCounts}
          FROM tasks t${joinReceipt}${joinCounts} WHERE t.project=? ORDER BY (t.state='interrupted' AND t.writable=1) DESC,
          (t.state='running') DESC, t.started DESC, t.rowid DESC LIMIT ?`)
          .all(project, limit)
          .map(({ local_check, word_review, verdict, attempts, reused, reported, ...row }) => ({
            ...row, write: !!row.write, demo: !!row.demo,
            ...(attempts != null && { attempts, reused, reported }),
            ...(checkStates.has(local_check) && { verification: local_check }),
            ...(reviewStates.has(word_review) && { independentReview: word_review }),
            ...(word_review === 'reviewed' && verdicts.has(verdict) && { reviewVerdict: verdict }),
          }))
      })
      return { items: items || [], warning: '' }
    } catch {
      return { items: [], warning: unavailable }
    }
  }

  // The caller must require explicit local confirmation. This never terminates
  // a process, retries model calls, changes project files, or restores a grant.
  function review(id) {
    try {
      if (!validId(id)) throw new TaskError('请提供完整的任务编号')
      const changed = access((db, project) => {
        detectInterruptions(db)
        const result = db.prepare(`UPDATE tasks SET state='reviewed',updated=?,scope=NULL,ancestors=NULL
          WHERE id=? AND project=? AND state='interrupted'`).run(Date.now(), id, project)
        prune(db)
        return result.changes
      })
      if (changed !== 1) throw new TaskError('仅可核对当前项目已异常中断的任务，请检查编号和进程状态')
      return { id, state: 'reviewed' }
    } catch (error) {
      if (error instanceof TaskError) throw error
      throw new TaskError(unavailable + '，未能确认写锁状态')
    }
  }
  return { begin, list, review, openResume: (options) => resumeLedger(cwd, home, options) }
}

// Opt-in ledger; never reconstruct a paid request from task history counters.
// Unknown rows survive crashes and pruning. Only the original claiming handle
// can complete them. No prompts, provider settings, or grants are serialized.
const resumeSchema = `
CREATE TABLE IF NOT EXISTS resume_runs (
  id TEXT PRIMARY KEY, project TEXT NOT NULL, fingerprint TEXT NOT NULL,
  slots INTEGER NOT NULL DEFAULT 0 CHECK(slots BETWEEN 0 AND 100)
) STRICT;
CREATE TABLE IF NOT EXISTS resume_slots (
  run TEXT NOT NULL REFERENCES resume_runs(id), slot TEXT NOT NULL,
  owner TEXT NOT NULL, output TEXT, total INTEGER, digest TEXT,
  PRIMARY KEY(run,slot)
) STRICT;`

export function checkOutput(text, total) {
  if (typeof text !== 'string' || text.length > 64000 || !text.trim() ||
      !text.isWellFormed() || text.includes('\0') || (total !== null && metric(total) === null))
    throw new TaskError('断点输出或用量异常，未保存')
  const credentials = [
    /(?:sk-|AIza|gh[opsu]_|github_pat_|xox[baprs]-|AKIA)[\w-]{10,}/i,
    /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/i,
    /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{5,}/,
    /\b(?:bearer|basic)\s+[\w.+/=-]{6,}/i,
    /(?:api[_ -]?key|token|password|secret|authorization|cookie|密码|密钥)["']?\s*[:=：]\s*\S/i,
    /https?:\/\/[^\s/]+@/i,
  ]
  if (credentials.some((pattern) => pattern.test(text)))
    throw new TaskError('断点输出可能含有凭据，未保存')
}

function resumeLedger(cwd, home, { id, fingerprint, create }) {
  if (!validId(id) || typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint) ||
      typeof create !== 'boolean') throw new TaskError('断点编号或指纹无效')
  id = id.toLowerCase()
  const owner = randomUUID()
  const digest = (slot, text, total) => createHash('sha256')
    .update(JSON.stringify([id, fingerprint, slot, text, total])).digest('hex')

  function run(init, fn) {
    try {
      const result = transaction(cwd, home, init, (db, project) => {
        if (init) {
          db.exec(resumeSchema)
          db.prepare('INSERT INTO resume_runs(id,project,fingerprint) VALUES(?,?,?)').run(id, project, fingerprint)
        }
        const row = db.prepare('SELECT slots FROM resume_runs WHERE id=? AND project=? AND fingerprint=?')
          .get(id, project, fingerprint)
        if (!row) throw new TaskError('当前项目没有匹配的断点，请核对编号和配置指纹')
        const counts = db.prepare(`SELECT count(*) AS n,
          count(output) AS done, count(*) FILTER (WHERE output IS NULL AND owner<>?) AS uncertain
          FROM resume_slots WHERE run=?`).get(owner, id)
        if (counts.n !== row.slots || counts.n > 100) throw Error()
        return fn(db, counts)
      })
      if (result === undefined) throw Error()
      return result
    } catch (error) {
      if (error instanceof TaskError) throw error
      throw new TaskError('断点记录不可用，未自动重发')
    }
  }
  run(create, () => true)

  function read(slot, claim) {
    if (typeof slot !== 'string' || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(slot))
      throw new TaskError('断点位置无效')
    checkOutput(slot, null)
    return run(false, (db, counts) => {
      const row = db.prepare('SELECT output,total,digest FROM resume_slots WHERE run=? AND slot=?').get(id, slot)
      if (row) {
        const { output: text, total } = row
        if (text === null) return { state: 'unknown' }
        checkOutput(text, total)
        if (digest(slot, text, total) !== row.digest) throw Error()
        return { state: 'complete', text, total }
      }
      if (claim) {
        if (counts.uncertain || (!create && !counts.done)) return { state: 'unknown' }
        if (counts.n >= 100) throw new TaskError('已达到单次工作流的断点上限')
        db.prepare('INSERT INTO resume_slots(run,slot,owner) VALUES(?,?,?)').run(id, slot, owner)
        db.prepare('UPDATE resume_runs SET slots=slots+1 WHERE id=?').run(id)
      }
      return { state: 'new' }
    })
  }

  function finish(slot, { text, total }) {
    if (typeof slot !== 'string' || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(slot))
      throw new TaskError('断点位置无效')
    checkOutput(text, total)
    run(false, (db) => {
      const result = db.prepare(`UPDATE resume_slots SET output=?,total=?,digest=?
        WHERE run=? AND slot=? AND owner=? AND output IS NULL`)
        .run(text, total, digest(slot, text, total), id, slot, owner)
      if (result.changes !== 1) throw Error()
      return true
    })
  }
  return { peek: (slot) => read(slot, false), claim: (slot) => read(slot, true), finish }
}
