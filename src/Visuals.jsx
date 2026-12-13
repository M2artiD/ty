import React, { useId } from 'react'
import codex from '@lobehub/icons-static-svg/icons/codex-color.svg'
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg'
import qwen from '@lobehub/icons-static-svg/icons/qwen-color.svg'
import kimi from '@lobehub/icons-static-svg/icons/kimi-color.svg'
import glm from '@lobehub/icons-static-svg/icons/zhipu-color.svg'
import grok from '@lobehub/icons-static-svg/icons/grok.svg'
import openrouter from '@lobehub/icons-static-svg/icons/openrouter.svg'
import ollama from '@lobehub/icons-static-svg/icons/ollama.svg'
import agy from '@lobehub/icons-static-svg/icons/antigravity-color.svg'
import { Cable } from 'lucide-react'
const logos = {
  codex,
  claude,
  openai,
  anthropic: claude,
  gemini,
  deepseek,
  qwen,
  kimi,
  glm,
  grok,
  openrouter,
  ollama,
  agy,
}
export function Logo({ id, size = 18 }) {
  id = id.split('-')[0]
  return logos[id] ? (
    <img alt="" width={size} height={size} src={logos[id]} className={'logo ' + id} />
  ) : (
    <Cable size={size} />
  )
}

const colors = {
  purple: ['#eee1ff', '#b595ff', '#7045dd', '#4624a2', '#e4ccff'],
  orange: ['#ffe3b0', '#ffac66', '#df5927', '#982e12', '#ffbb74'],
  green: ['#caffed', '#63e5bd', '#12aa8d', '#006654', '#79ffd9'],
  blue: ['#d5eeff', '#78bdff', '#3772e9', '#233fa0', '#7fdeff'],
  pink: ['#ffe5fa', '#fa96d2', '#d34e99', '#832957', '#ffbdeb'],
}
export function Bot({ color, compact = false }) {
  const id = useId().replace(/[^a-z0-9]/gi, '')
  const paint = (key) => 'url(#' + id + key + ')'
  const [light, mid, dark, shadow, eye] = colors[color]
  return (
    <svg className={compact ? 'bot small' : 'bot'} viewBox="0 0 120 94" aria-hidden="true">
      <defs>
        <linearGradient id={id + 'head'} x1="0.25" y1="0" x2="0.58" y2="1">
          <stop stopColor={light} />
          <stop offset=".26" stopColor={mid} />
          <stop offset=".76" stopColor={dark} />
          <stop offset="1" stopColor={shadow} />
        </linearGradient>
        <linearGradient id={id + 'screen'} x1="0.28" y1="0" x2=".68" y2="1">
          <stop stopColor="#37334f" />
          <stop offset=".42" stopColor="#171829" />
          <stop offset="1" stopColor="#090b18" />
        </linearGradient>
        <radialGradient id={id + 'tip'} cx=".27" cy=".19" r=".85">
          <stop stopColor="#fff" />
          <stop offset=".42" stopColor={mid} />
          <stop offset="1" stopColor={dark} />
        </radialGradient>
        <filter id={id + 'glow'} x="-70%" y="-70%" width="240%" height="240%">
          <feGaussianBlur stdDeviation="2.8" />
        </filter>
      </defs>
      <g stroke={dark} strokeWidth="3" strokeLinecap="round">
        {color === 'orange' ? (
          <path d="M39 28L30 11M81 28L90 11" />
        ) : color === 'blue' ? (
          <path d="M60 22V9" />
        ) : (
          <path d="M60 24V9" />
        )}
      </g>
      {color === 'orange' ? (
        [30, 90].map((x) => <circle key={x} cx={x} cy="10" r="5" fill={paint('tip')} />)
      ) : color === 'purple' ? (
        <path d="M60 0 64 6 71 9 64 12 60 19 56 12 49 9 56 6Z" fill={paint('tip')} />
      ) : (
        <circle cx="60" cy="8" r="6.5" fill={paint('tip')} />
      )}
      <rect x="31" y="69" width="58" height="24" rx="12" fill={paint('head')} />
      {[5, 99].map((x) => (
        <g key={x}>
          <rect x={x} y="40" rx="7" width="16" height="26" fill={paint('head')} />
          <rect x={x + 2} y="46" rx="2" width="12" height="12" fill={light} opacity=".65" />
        </g>
      ))}
      <rect
        x="13"
        y="18"
        rx="27"
        width="94"
        height="62"
        fill={paint('head')}
        stroke={mid}
        strokeWidth="1.25"
      />
      <path
        d="M24 29Q30 20 47 21H71"
        stroke="white"
        strokeWidth="2.6"
        opacity=".55"
        strokeLinecap="round"
        fill="none"
      />
      <rect
        x="20"
        y="29"
        rx="20"
        width="80"
        height="45"
        fill={paint('screen')}
        stroke={shadow}
        strokeWidth="2.2"
      />
      <path d="M25 45 Q28 32 43 32H79Q91 32 95 43Q81 36 62 41T25 45" fill="#fff" opacity=".072" />
      {[true, false].map((glow) => (
        <g
          key={String(glow)}
          stroke={eye}
          strokeWidth="6"
          strokeLinecap="round"
          fill="none"
          filter={glow ? paint('glow') : undefined}
        >
          {color === 'blue' ? (
            <path d="M37 54q6-12 12 0m22 0q6-12 12 0" />
          ) : color === 'orange' ? (
            <path d="M39 45l8 7-8 6m32 0h11" />
          ) : (
            <path d="M42 46v10m36-10v10" />
          )}
        </g>
      ))}
      {color === 'green' && (
        <g stroke={eye} strokeWidth="2.5" fill="none">
          <circle cx="42" cy="51" r="12" />
          <circle cx="78" cy="51" r="12" />
          <path d="M54 50q6-5 12 0" />
        </g>
      )}
      <path d="M55 59q5 5 10 0" stroke={eye} strokeWidth="2.5" strokeLinecap="round" fill="none" />
      {color !== 'green' && (
        <path d="M31 60h5m48 0h5" opacity=".65" stroke={mid} strokeWidth="3" strokeLinecap="round" />
      )}
      {!compact &&
        [15, 80].map((x) => (
          <g key={x}>
            <rect
              x={x}
              y="74"
              width="25"
              height="17"
              rx="8.5"
              fill={paint('head')}
              stroke={shadow}
              strokeWidth="1"
            />
            <path
              d={'M' + (x + 8) + ' 84v5m9-5v5'}
              stroke={shadow}
              opacity=".56"
              strokeLinecap="round"
              strokeWidth="1.5"
            />
            <path
              d={'M' + (x + 5) + ' 79q2-3 8-2'}
              stroke={light}
              opacity=".8"
              strokeLinecap="round"
              strokeWidth="2"
              fill="none"
            />
          </g>
        ))}
    </svg>
  )
}
