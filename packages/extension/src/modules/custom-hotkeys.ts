import { getSettingsValue } from 'browser-extension-settings'
import { $, $$ } from 'browser-extension-utils'

import { type UserTagMeta } from '../types'
import { type EventListenerManager } from '../utils/event-listener-manager'
import { toggleNoteDrawer } from './custom-note-ui'
import { isPromptOpen, openTagAndNotePrompt } from './custom-prompt-flow'

export type ParsedHotkey = {
  alt: boolean
  meta: boolean
  ctrl: boolean
  shift: boolean
  code: string
}

export type ResolvedProfileTarget = {
  site: 'xiaohongshu' | 'x'
  key: string
  meta: UserTagMeta
  existingButton?: HTMLElement | undefined
}

const X_SYSTEM_PATHS = new Set([
  'home',
  'explore',
  'notifications',
  'messages',
  'tos',
  'privacy',
  'settings',
  'search',
  'compose',
  'i',
  'intent',
  'login',
  'logout',
  'signup',
  'hashtag',
])

/**
 * 将用户填写的快捷键字符串（例如 "Option+1"、"Alt+Shift+2"、"Cmd+9"）解析为物理键位匹配结构
 * 使用 event.code（Digit0~Digit9 / KeyA~KeyZ）可避免 macOS 按 Option+数字产生 ¡™£ 等特殊字符导致失灵
 */
export function parseHotkeyString(raw: string | undefined): ParsedHotkey | undefined {
  if (!raw || typeof raw !== 'string') {
    return undefined
  }

  const parts = raw
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean)

  if (parts.length === 0) {
    return undefined
  }

  let alt = false
  let meta = false
  let ctrl = false
  let shift = false
  let code = ''

  for (const part of parts) {
    const lower = part.toLowerCase()
    if (lower === 'option' || lower === 'opt' || lower === 'alt' || lower === '⌥') {
      alt = true
    } else if (
      lower === 'command' ||
      lower === 'cmd' ||
      lower === 'meta' ||
      lower === 'super' ||
      lower === '⌘'
    ) {
      meta = true
    } else if (lower === 'control' || lower === 'ctrl' || lower === '⌃') {
      ctrl = true
    } else if (lower === 'shift' || lower === '⇧') {
      shift = true
    } else if (/^[0-9]$/.test(lower)) {
      code = `Digit${lower}`
    } else if (/^digit[0-9]$/.test(lower)) {
      code = `Digit${lower.slice(5)}`
    } else if (/^[a-z]$/.test(lower)) {
      code = `Key${lower.toUpperCase()}`
    } else if (/^key[a-z]$/.test(lower)) {
      code = `Key${lower.slice(3).toUpperCase()}`
    } else if (/^f([1-9]|1[0-2])$/.test(lower)) {
      code = lower.toUpperCase()
    } else {
      code = part
    }
  }

  if (!code) {
    return undefined
  }

  // 至少需要一个修饰键，避免普通打字误触发
  if (!alt && !meta && !ctrl) {
    return undefined
  }

  return { alt, meta, ctrl, shift, code }
}

export function matchesHotkeyEvent(
  event: KeyboardEvent,
  parsed: ParsedHotkey | undefined
): boolean {
  if (!parsed) {
    return false
  }

  return (
    event.altKey === parsed.alt &&
    event.metaKey === parsed.meta &&
    event.ctrlKey === parsed.ctrl &&
    event.shiftKey === parsed.shift &&
    event.code === parsed.code
  )
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  if (target.isContentEditable) {
    return true
  }

  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true
  }

  return Boolean(target.closest('[contenteditable="true"], [role="textbox"]'))
}

function escapeAttrValue(val: string): string {
  if (typeof globalThis.CSS?.escape === 'function') {
    return globalThis.CSS.escape(val)
  }

  return val.replaceAll(/["\\]/g, String.raw`\$&`)
}

/**
 * 解析当前页面是否为小红书或 X 用户主页，并返回目标 key 与兜底元数据
 */
export function resolveProfileTargetFromUrl(
  urlStr: string,
  docRef: Document = document
): ResolvedProfileTarget | undefined {
  let url: URL
  try {
    url = new URL(urlStr)
  } catch {
    return undefined
  }

  const hostname = url.hostname.toLowerCase()

  // 1. 小红书用户主页：https://www.xiaohongshu.com/user/profile/<id>
  if (hostname === 'www.xiaohongshu.com' || hostname.endsWith('.xiaohongshu.com')) {
    const match = /^\/user\/profile\/([a-zA-Z0-9]+)/.exec(url.pathname)
    if (!match) {
      return undefined
    }

    const userId = match[1]
    const key = `https://www.xiaohongshu.com/user/profile/${userId}`
    const nameEl = $('.user-info .user-name', docRef)
    const nameText = (nameEl?.textContent || '').trim()
    const titleFallback = (docRef.title || '')
      .replace(/\s*[-–—]\s*小红书.*$/i, '')
      .trim()

    const existingButton = $(
      `button[data-utags_key="${escapeAttrValue(key)}"]`,
      docRef
    )

    return {
      site: 'xiaohongshu',
      key,
      meta: {
        type: 'user',
        title: nameText || titleFallback || userId,
      },
      existingButton,
    }
  }

  // 2. X (Twitter) 用户主页：https://x.com/<handle>（排除系统路由与具体推文 /status/）
  if (
    hostname === 'x.com' ||
    hostname === 'twitter.com' ||
    hostname === 'www.x.com' ||
    hostname === 'www.twitter.com'
  ) {
    const segments = url.pathname.split('/').filter(Boolean)
    if (segments.length === 0) {
      return undefined
    }

    // 推文详情页 /<handle>/status/<id> 不是主页（只在主页和主页 Tab 如 replies/media/likes 生效）
    if (
      segments.length >= 2 &&
      !['with_replies', 'highlights', 'articles', 'media', 'likes'].includes(
        segments[1].toLowerCase()
      )
    ) {
      return undefined
    }

    const handle = segments[0]
    if (!/^\w{1,30}$/.test(handle) || X_SYSTEM_PATHS.has(handle.toLowerCase())) {
      return undefined
    }

    const key = `https://x.com/${handle}`
    let displayTitle = `@${handle}`
    const userNameContainer = $('[data-testid="UserName"]', docRef)
    if (userNameContainer) {
      const spans = $$('span', userNameContainer)
      const firstText = spans
        .map((s) => (s.textContent || '').trim())
        .find((t) => t && !t.startsWith('@'))
      if (firstText) {
        displayTitle = `${firstText} (@${handle})`
      }
    }

    const existingButton = $(
      `button[data-utags_key="${escapeAttrValue(key)}"]`,
      docRef
    )

    return {
      site: 'x',
      key,
      meta: {
        type: 'user',
        title: displayTitle,
      },
      existingButton,
    }
  }

  return undefined
}

export function registerCustomHotkeys(
  eventManager: EventListenerManager,
  onPromptSaved?: () => void
): void {
  const handler = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isPromptOpen()) {
      return
    }

    if (isEditableElement(event.target)) {
      return
    }

    // 1. 底部备注抽屉快捷键
    const drawerHotkey = parseHotkeyString(
      getSettingsValue<string>('hotkeyNoteDrawer') || 'Option+0'
    )
    if (matchesHotkeyEvent(event, drawerHotkey)) {
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      toggleNoteDrawer()
      return
    }

    // 2. 小红书 / X 用户主页快捷键
    const profileTarget = resolveProfileTargetFromUrl(location.href)
    if (!profileTarget) {
      return
    }

    const settingKey =
      profileTarget.site === 'xiaohongshu'
        ? 'hotkeyXiaohongshuProfile'
        : 'hotkeyXProfile'
    const fallbackHotkey =
      profileTarget.site === 'xiaohongshu' ? 'Option+1' : 'Option+2'
    const profileHotkey = parseHotkeyString(
      getSettingsValue<string>(settingKey) || fallbackHotkey
    )

    if (!matchesHotkeyEvent(event, profileHotkey)) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()

    // 优先使用页面上已挂载的主页 🏷️ 按钮元数据，否则用 URL 兜底直唤弹窗
    const existingBtn = profileTarget.existingButton
    let meta: UserTagMeta = profileTarget.meta
    if (existingBtn?.dataset.utags_meta) {
      try {
        meta = {
          ...profileTarget.meta,
          ...(JSON.parse(existingBtn.dataset.utags_meta) as UserTagMeta),
        }
      } catch {
        // 忽略解析异常，保留兜底 meta
      }
    }

    void openTagAndNotePrompt({
      key: profileTarget.key,
      meta,
      returnFocusTo: existingBtn,
      onSaved: onPromptSaved,
    })
  }

  eventManager.addEventListener(document, 'keydown', handler as EventListener, true)
}
