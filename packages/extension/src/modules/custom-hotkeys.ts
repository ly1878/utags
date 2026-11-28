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
    } else if (
      lower === '`' ||
      lower === '~' ||
      lower === 'backquote' ||
      lower === 'backtick' ||
      lower === 'tilde' ||
      lower === 'grave'
    ) {
      code = 'Backquote'
    } else if (lower === '-' || lower === 'minus') {
      code = 'Minus'
    } else if (lower === '=' || lower === 'equal') {
      code = 'Equal'
    } else if (lower === '[' || lower === 'bracketleft') {
      code = 'BracketLeft'
    } else if (lower === ']' || lower === 'bracketright') {
      code = 'BracketRight'
    } else if (lower === '\\' || lower === 'backslash') {
      code = 'Backslash'
    } else if (lower === ';' || lower === 'semicolon') {
      code = 'Semicolon'
    } else if (lower === "'" || lower === 'quote') {
      code = 'Quote'
    } else if (lower === ',' || lower === 'comma') {
      code = 'Comma'
    } else if (lower === '.' || lower === 'period') {
      code = 'Period'
    } else if (lower === '/' || lower === 'slash') {
      code = 'Slash'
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

const CODE_TO_DISPLAY: Record<string, string> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
}

/**
 * 将按下的 KeyboardEvent 格式化为可读快捷键字符串（如 "Option+`"、"Option+0"）
 */
export function formatHotkeyFromEvent(event: KeyboardEvent): string | undefined {
  // 单独按下修饰键时不生成快捷键
  if (
    event.code.startsWith('Alt') ||
    event.code.startsWith('Meta') ||
    event.code.startsWith('Control') ||
    event.code.startsWith('Shift')
  ) {
    return undefined
  }

  if (!event.altKey && !event.metaKey && !event.ctrlKey) {
    return undefined
  }

  const mods: string[] = []
  if (event.ctrlKey) mods.push('Ctrl')
  if (event.altKey) mods.push('Option')
  if (event.shiftKey) mods.push('Shift')
  if (event.metaKey) mods.push('Cmd')

  let keyPart = CODE_TO_DISPLAY[event.code]
  if (!keyPart) {
    if (event.code.startsWith('Digit')) {
      keyPart = event.code.slice(5)
    } else if (event.code.startsWith('Key')) {
      keyPart = event.code.slice(3)
    } else {
      keyPart = event.code
    }
  }

  return [...mods, keyPart].join('+')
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

function extractXhsUserIdFromHref(href: string | null): string | undefined {
  if (!href) {
    return undefined
  }

  const match = /\/user\/profile\/([a-zA-Z0-9]+)/.exec(href)
  return match ? match[1] : undefined
}

/**
 * 在小红书帖子详情页 / 帖子弹窗中提取发帖作者的用户 ID 与昵称
 */
function findXhsPostAuthor(
  docRef: Document
): { userId: string; name: string } | undefined {
  // 优先匹配帖子详情头部的作者区域（避免误抓底部评论区其他用户的链接）
  const authorSelectors = [
    '#noteContainer .author-container a.name[href*="/user/profile/"]',
    '.note-detail-mask .author-container a.name[href*="/user/profile/"]',
    '.author-container .author-wrapper a.name[href*="/user/profile/"]',
    '.author-container a.name[href*="/user/profile/"]',
    '#noteContainer .author-container a[href*="/user/profile/"]',
    '.note-detail-mask .author-container a[href*="/user/profile/"]',
    '.author-container a[href*="/user/profile/"]',
  ]

  for (const selector of authorSelectors) {
    const link = $(selector, docRef) as HTMLAnchorElement | undefined
    if (!link) {
      continue
    }

    const userId = extractXhsUserIdFromHref(link.getAttribute('href'))
    if (!userId) {
      continue
    }

    let name = (link.textContent || '').trim()
    if (!name) {
      const container = link.closest('.author-container')
      const nameNode = container ? $('.username, .name', container) : undefined
      name = (nameNode?.textContent || '').trim()
    }

    return { userId, name: name || userId }
  }

  return undefined
}

/**
 * 解析当前页面是否为小红书或 X 的用户主页 / 帖子详情页，并返回目标用户主页 key 与兜底元数据
 * 在帖子详情页触发时，会给发帖作者打标签/备注，同时来源页自动记录当前帖子 URL 与标题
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

  // 1. 小红书：支持「帖子详情页/帖子弹窗（给发帖人打标）」与「用户主页」
  if (hostname === 'www.xiaohongshu.com' || hostname.endsWith('.xiaohongshu.com')) {
    const isPostPath =
      /^\/explore\/[a-zA-Z0-9]+/.test(url.pathname) ||
      /^\/discovery\/item\/[a-zA-Z0-9]+/.test(url.pathname) ||
      /^\/search_result\/[a-zA-Z0-9]+/.test(url.pathname) ||
      /^\/user\/profile\/[a-zA-Z0-9]+\/[a-zA-Z0-9]+/.test(url.pathname)

    const hasNoteDetailDom = Boolean(
      $('#noteContainer .author-container, .note-detail-mask .author-container', docRef)
    )

    // 优先处理帖子详情页或已打开的帖子弹窗：提取发帖人作为目标用户，来源自动记当前帖子地址
    if (isPostPath || hasNoteDetailDom) {
      const author = findXhsPostAuthor(docRef)
      if (author) {
        const key = `https://www.xiaohongshu.com/user/profile/${author.userId}`
        const existingButton = $(
          `.author-container button[data-utags_key="${escapeAttrValue(key)}"], button[data-utags_key="${escapeAttrValue(key)}"]`,
          docRef
        )

        return {
          site: 'xiaohongshu',
          key,
          meta: {
            type: 'user',
            title: author.name,
          },
          existingButton,
        }
      }
    }

    // 兜底匹配小红书用户主页：https://www.xiaohongshu.com/user/profile/<id>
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

  // 2. X (Twitter)：支持「用户主页」与「推文/帖子详情页（给发帖主人打标，来源记当前推文地址）」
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

    const handle = segments[0]
    if (!/^\w{1,30}$/.test(handle) || X_SYSTEM_PATHS.has(handle.toLowerCase())) {
      return undefined
    }

    const secondSegment = (segments[1] || '').toLowerCase()
    const isProfilePage =
      segments.length === 1 ||
      ['with_replies', 'highlights', 'articles', 'media', 'likes'].includes(
        secondSegment
      )
    const isPostPage =
      segments.length >= 3 && secondSegment === 'status' && /^\d+$/.test(segments[2])

    if (!isProfilePage && !isPostPage) {
      return undefined
    }

    const key = `https://x.com/${handle}`
    let displayTitle = `@${handle}`

    if (isProfilePage) {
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
    } else if (isPostPage) {
      // 在推文详情页，从包含 @handle 的 User-Name 容器中抓取发帖主人的显示名称
      const lowerHandle = `@${handle.toLowerCase()}`
      const containers = $$('[data-testid="User-Name"]', docRef)
      for (const container of containers) {
        const texts = $$('span', container)
          .map((s) => (s.textContent || '').trim())
          .filter(Boolean)
        if (texts.some((t) => t.toLowerCase() === lowerHandle)) {
          const firstText = texts.find(
            (t) => !t.startsWith('@') && t !== '·'
          )
          if (firstText) {
            displayTitle = `${firstText} (@${handle})`
          }

          break
        }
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
    const fallbackHotkey = 'Option+`'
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
