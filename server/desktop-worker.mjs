// @failureMode fail-closed
import { main } from './terminal.mjs'
import { desktopLease } from './desktop.mjs'
import { desktopInstance } from './desktop-instance.mjs'

if (!process.send || !process.connected) throw Error('此入口由 ty 启动')
const expire = desktopLease()
const args = process.argv.slice(2)
const separate = args.includes('--new-window')
let timer, instance
try {
  await main(['--gui', '--no-open', '--mode', 'swarm', ...args.filter((v) => v !== '--new-window')], {
    onReady(gui, busy, close, read) {
      if (!process.connected) return close()
      if (!separate) instance = desktopInstance(gui, read, () => expire.wake(Date.now()))
      async function announce() {
        const url = instance ? await instance.locate() : gui.url
        if (!process.connected) return close()
        // Losing a concurrent claim must release this temporary server. Only
        // the elected worker stays alive after the launcher disconnects.
        if (url !== gui.url) return process.send({ url, reconnected: true }, close)
        process.send({ url }, (error) => {
          if (error) close()
        })
        timer = setInterval(() => {
          if (expire(Date.now(), gui.connected, busy() || gui.processing)) {
            instance?.close()
            close()
          } else instance?.refresh()
        }, 1000)
      }
      announce().catch(() => {
        if (process.connected) process.send({ error: 'discovery' }, close)
        else close()
      })
      return () => {
        // Observe even tasks shorter than the periodic close check.
        expire(Date.now(), gui.connected, busy() || gui.processing)
        instance?.refresh()
      }
    },
  })
} finally {
  instance?.close()
  clearInterval(timer)
}
