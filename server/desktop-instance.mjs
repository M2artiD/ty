// @failureMode fail-closed
// The local listener is the ownership claim. Nothing about a session, including
// its port or token, is stored in the workspace or in a reusable registry.
import { createHash } from 'node:crypto'
import { createConnection, createServer } from 'node:net'
import { homedir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import packageInfo from '../package.json' with { type: 'json' }

function endpoint({ cwd, demo, autoSkills, recording }) {
  // cwd has already been resolved with realpath by the workspace owner.
  const id = createHash('sha256')
    .update(JSON.stringify([import.meta.url, packageInfo.version, homedir(), process.getuid?.(), cwd, !!demo, !!autoSkills, !!recording]))
    .digest('hex')
    .slice(0, 40)
  const name = 'ty-desktop-v1-' + id
  if (process.platform === 'win32') return '\\\\.\\pipe\\' + name
  if (process.platform === 'linux') return '\0' + name
  return '/tmp/' + name + '.sock'
}

// Read only a bounded port announcement. Never take an arbitrary URL, path,
// shell argument or credentials from another process.
async function discover(path) {
  const port = await new Promise((resolve) => {
    const socket = createConnection(path)
    let reply = ''
    const timer = setTimeout(() => socket.destroy(), 1200)
    socket.setEncoding('ascii')
    socket.on('data', (chunk) => {
      reply += chunk
      if (reply.length > 32) socket.destroy()
    })
    socket.on('error', () => socket.destroy())
    socket.on('end', () => {
      const value = Number(/^ty-desktop-v1 ([1-9]\d{0,4})$/.exec(reply)?.[1])
      if (value <= 65535) resolve(value)
    })
    socket.on('close', () => {
      clearTimeout(timer)
      resolve(null)
    })
  })
  if (!port) return null
  const url = 'http://127.0.0.1:' + port
  // Check the public HTML endpoint only. Discovery must not read chat data
  // or fetch the capability from /api/gui. Never follow a redirect.
  try {
    const page = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) })
    await page.body?.cancel()
    if (
      page.status === 200 &&
      page.headers.get('content-type') === 'text/html' &&
      page.headers.get('cross-origin-opener-policy') === 'same-origin' &&
      page.headers.get('content-security-policy')?.includes("frame-ancestors 'none'")
    ) return url
  } catch {}
  return null
}

export function desktopInstance(gui, read, wake) {
  let binding, closed = false
  function release() {
    const previous = binding
    binding = null
    previous?.server.close()
  }
  // Switching an existing window never takes over another user's active
  // view. If two windows select the same project, the first keeps its name.
  function refresh() {
    if (closed) return
    const state = read()
    if (state.picking) return binding
    const path = endpoint(state)
    if (binding?.path === path) return binding
    release()
    const server = createServer((socket) => {
      socket.on('error', () => socket.destroy())
      socket.setTimeout(1200, () => socket.destroy())
      const current = read()
      if (binding?.server !== server || current.picking || endpoint(current) !== path)
        return socket.end()
      wake()
      socket.end('ty-desktop-v1 ' + gui.port)
    })
    const ready = Promise.withResolvers()
    binding = { server, path, ready: ready.promise }
    server.on('error', () => {
      if (binding?.server === server) binding = null
      ready.resolve(false)
    })
    server.listen(path, () => {
      if (binding?.server !== server) server.close()
      ready.resolve(binding?.server === server)
    })
    return binding
  }
  async function locate() {
    // A peer may be shutting down or in the middle of a workspace switch.
    for (let attempt = 0; attempt < 4 && !closed; attempt++) {
      const claim = refresh()
      if (claim) {
        if (await claim.ready) return gui.url
        const existing = await discover(claim.path)
        if (existing) return existing
      }
      await delay(80)
    }
    throw Error('无法确认原窗口状态，请稍后重试或用 ty --new-window 打开独立会话')
  }
  return {
    locate,
    refresh,
    close() {
      closed = true
      release()
    },
  }
}
