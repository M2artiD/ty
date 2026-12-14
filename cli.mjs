#!/usr/bin/env node
// @failureMode fail-closed
import { main } from './server/terminal.mjs'
import { launchDesktop } from './server/desktop.mjs'
import { stripVTControlCharacters } from 'node:util'
import packageInfo from './package.json' with { type: 'json' }

try {
  const args = process.argv.slice(2)
  if (args.length === 1 && ['--version', '-V'].includes(args[0])) {
    console.log(packageInfo.version)
  } else if (args[0] === 'skills') {
    const { skillCommand } = await import('./server/skill-sync.mjs')
    await skillCommand(args.slice(1))
  } else if (args[0] === 'bridge') {
    const { bridgeCommand } = await import('./server/bridge-command.mjs')
    await bridgeCommand(args.slice(1))
  } else if (args.length === 0 || args[0] === '--desktop' || args[0] === '--new-window') {
    const url = await launchDesktop(args[0] === '--new-window' ? args : args.slice(1))
    console.log('ty · 独立窗口  ' + url)
  } else if (args[0] === '--cli') {
    await main(['--interactive', ...args.slice(1)])
  } else await main(args)
} catch (e) {
  const message =
    e.code && e.code !== 'ABORT_ERR' ? '命令执行失败，请检查目录、文件和参数（' + e.code + '）' : e.message
  const error = stripVTControlCharacters(String(message)).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
  if (
    process.argv.some((v) => v === '--json' || v === '--output-format' || v.startsWith('--output-format=')) &&
    !process.argv.includes('text')
  ) {
    console.log(JSON.stringify({ version: 1, type: 'result', state: 'failed', error }))
  } else console.error(error)
  process.exitCode = e.name === 'AbortError' ? 130 : 2
}
