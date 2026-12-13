// @failureMode fail-closed
// Use only after excluding tool calls, private reasoning and other non-dialogue records.
import { stripVTControlCharacters } from 'node:util'
import { homedir } from 'node:os'

const replaceHome = new RegExp(
  homedir()
    .split(/[\\/]/)
    .map((part) => part.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'))
    .join('[\\\\/]+'),
  'gi',
)

export function sanitizeBridgeText(text, maxChars = 6000) {
  if (typeof text !== 'string' || !Number.isSafeInteger(maxChars) || maxChars < 1) return ''
  if (
    text.length > 2_000_000 ||
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY|-----END [A-Z0-9 ]*PRIVATE KEY|data:[^,\r\n]{1,100};base64,|(?:^|\n)\s*(?:#\s*)?\.?(?:env|netrc)\s*[\r\n]/i.test(
      text,
    )
  )
    return '[敏感或超长内容已省略]'
  const clean = stripVTControlCharacters(text)
    .replace(/\r\n?/g, '\n')
    .replace(
      /<(think|thinking|analysis|reasoning|tool_result|tool_use|system|developer|system-reminder)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
      '',
    )
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .split('\n')
    .map((line) => {
      if (
        /(?:\b(?:authorization|proxy-authorization|cookie|set-cookie|bearer|x-api-key)\b\s*[:= ]|(?:api[-_ ]?key|(?:access|refresh|id|auth|session)[-_ ]?token|token|client[-_ ]?secret|password|passwd|secret|credential|private[-_ ]?key|密码|密钥|验证码|口令|令牌)["']?\s*[:=：]|https?:\/\/(?:auth\.openai\.com|[^/\s]+\/[^\s]*(?:callback|oauth|authorize|[?&](?:code|token|key|state|sig|session)=))|(?:CODEX_HOME|CLAUDE_CONFIG_DIR)\s*=)/i.test(
          line,
        )
      )
        return '[敏感行已省略]'
      return line
        .replace(/https?:\/\/[^/\s@]+:[^/\s@]+@\S*/gi, '[私有地址]')
        .replace(
          /\b(?:(?:sk-|gh[opsu]_|github_pat_|glpat-|hf_|npm_|xox[baprs]-|AKIA|ASIA|AIza)[a-zA-Z0-9._+/=-]{6,}|eyJ[\w-]{6,}\.[\w-]+\.[\w-]+)\b/gi,
          '[凭据已省略]',
        )
        .replace(/\b[a-zA-Z0-9+/=_-]{80,}\b/g, '[编码内容已省略]')
        .replace(/[^\s@<>/\\]{1,96}@[a-zA-Z0-9.-]{1,128}\.[a-zA-Z]{2,15}\b/g, '[邮箱]')
        .replace(/(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g, '[手机号]')
        .replace(replaceHome, '~')
        .replace(
          /\b[A-Za-z]:[\\/][^\n"<>|]+|\\\\[^\\\s]+\\[^\n"<>|]+|(?:^|\s)\/(?:home|Users|private|root|tmp|var|opt|mnt)\/[^\s"'<>]+/g,
          '[本机路径]',
        )
    })
    .join('\n')
    .trim()
  return clean.slice(0, Math.min(maxChars, 120000)).toWellFormed()
}

export function bridgeExcerpt(messages, maxChars = 12000) {
  const lines = []
  let left = maxChars
  for (let i = messages.length - 1; i >= 0 && left > 32; i--) {
    const { role, text } = messages[i]
    if (!['user', 'assistant'].includes(role)) continue
    const value = sanitizeBridgeText(text, left - 14)
    if (!value) continue
    const line = (role === 'user' ? '用户' : '助手') + '\n' + value
    lines.unshift(line)
    left -= line.length + 2
  }
  return lines.join('\n\n')
}
