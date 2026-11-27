import { addElement, createElement, doc } from 'browser-extension-utils'

import { i } from '../messages'
import { getBookmark } from '../storage/bookmarks'
import { openTagAndNotePrompt } from './custom-prompt-flow'
import { getAllRegisteredUtagsUls } from './utags-registry'

export type NoteDisplayEntry = {
  index: number
  key: string
  title: string
  note: string
  tags: string[]
  sourceUrl?: string
  sourceTitle?: string
  updated?: number
  elements: HTMLElement[]
  cursor: number
}

// 同一页面内保持编号稳定（key -> #序号）
const pageKeyIndexMap = new Map<string, number>()
let nextPageNoteIndex = 1
let currentEntries: NoteDisplayEntry[] = []
let currentEntriesMap = new Map<string, NoteDisplayEntry>()

// UI 容器引用
let pillButton: HTMLButtonElement | undefined
let drawerContainer: HTMLDivElement | undefined
let popoverContainer: HTMLDivElement | undefined
let isDrawerOpen = false
let popoverHideTimer: number | undefined
let activePopoverKey: string | undefined
let popoverPinned = false
let refreshTimer: number | undefined

function formatTimestamp(ts?: number): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) {
    return ''
  }

  try {
    const d = new Date(ts)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  } catch {
    return ''
  }
}

export function getOrAssignNoteIndex(key: string): number {
  let idx = pageKeyIndexMap.get(key)
  if (!idx) {
    idx = nextPageNoteIndex++
    pageKeyIndexMap.set(key, idx)
  }

  return idx
}

export function resetPageNoteIndices(): void {
  pageKeyIndexMap.clear()
  nextPageNoteIndex = 1
  currentEntries = []
  currentEntriesMap.clear()
  hideNotePopover(true)
  if (isDrawerOpen) {
    isDrawerOpen = false
    if (drawerContainer) {
      drawerContainer.style.display = 'none'
    }
  }

  updatePillAndDrawer()
}

/**
 * 为带备注的目标创建行内高辨识度徽章（📝 #序号）
 */
export function createNoteBadgeElement(
  key: string,
  note: string
): HTMLButtonElement {
  const index = getOrAssignNoteIndex(key)
  const badge = createElement('button', {
    type: 'button',
    class: 'utags_note_badge',
    'data-utags_note_key': key,
    'data-utags_note_index': String(index),
    'data-utags_exclude': '',
    title: note,
    textContent: `📝 #${index}`,
  }) as HTMLButtonElement

  badge.addEventListener('mouseenter', () => {
    cancelPopoverHide()
    showNotePopoverForKey(key, badge)
  })
  badge.addEventListener('mouseleave', () => {
    if (!popoverPinned) {
      schedulePopoverHide()
    }
  })
  badge.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    cancelPopoverHide()
    // 鼠标刚悬停展开浮卡后立刻点击徽章时，将其固定打开，不会误关；再次点击已固定的徽章才收起
    if (
      popoverPinned &&
      popoverContainer &&
      popoverContainer.style.display !== 'none' &&
      activePopoverKey === key
    ) {
      hideNotePopover(true)
    } else {
      popoverPinned = true
      showNotePopoverForKey(key, badge)
    }
  })

  return badge
}

function ensurePopoverContainer(): HTMLDivElement {
  if (popoverContainer && popoverContainer.isConnected) {
    return popoverContainer
  }

  popoverContainer = addElement(doc.documentElement, 'div', {
    id: 'utags_note_popover',
    class: 'utags_note_popover',
    'data-utags_exclude': '',
    style: 'display: none;',
  }) as HTMLDivElement

  popoverContainer.addEventListener('mouseenter', () => {
    cancelPopoverHide()
  })
  popoverContainer.addEventListener('mouseleave', () => {
    if (!popoverPinned) {
      schedulePopoverHide()
    }
  })

  // 点击浮卡和徽章以外区域时自动收起已固定的浮卡
  doc.addEventListener(
    'click',
    (event) => {
      const target = event.target as HTMLElement | null
      if (
        popoverContainer &&
        popoverContainer.style.display !== 'none' &&
        target &&
        !target.closest('#utags_note_popover') &&
        !target.closest('.utags_note_badge')
      ) {
        hideNotePopover(true)
      }
    },
    true
  )

  return popoverContainer
}

function cancelPopoverHide(): void {
  if (popoverHideTimer !== undefined) {
    clearTimeout(popoverHideTimer)
    popoverHideTimer = undefined
  }
}

function schedulePopoverHide(): void {
  cancelPopoverHide()
  popoverHideTimer = globalThis.setTimeout(() => {
    hideNotePopover(true)
  }, 220) as unknown as number
}

export function hideNotePopover(immediate = false): void {
  if (!immediate) {
    schedulePopoverHide()
    return
  }

  cancelPopoverHide()
  activePopoverKey = undefined
  popoverPinned = false
  if (popoverContainer) {
    popoverContainer.style.display = 'none'
  }
}

function buildEntryFromKey(key: string): NoteDisplayEntry | undefined {
  const existing = currentEntriesMap.get(key)
  if (existing) {
    return existing
  }

  const bookmark = getBookmark(key)
  const note = (bookmark.meta?.note as string | undefined)?.trim() || ''
  if (!note) {
    return undefined
  }

  return {
    index: getOrAssignNoteIndex(key),
    key,
    title: (bookmark.meta?.title as string | undefined) || key,
    note,
    tags: bookmark.tags || [],
    sourceUrl: bookmark.meta?.sourceUrl as string | undefined,
    sourceTitle: bookmark.meta?.sourceTitle as string | undefined,
    updated: bookmark.meta?.updated || bookmark.meta?.created,
    elements: [],
    cursor: 0,
  }
}

function showNotePopoverForKey(key: string, anchor: HTMLElement): void {
  const entry = buildEntryFromKey(key)
  if (!entry) {
    return
  }

  const pop = ensurePopoverContainer()
  activePopoverKey = key
  pop.textContent = ''

  const header = addElement(pop, 'div', { class: 'utags_note_popover_header' })
  addElement(header, 'span', {
    class: 'utags_note_popover_title',
    textContent: `📝 #${entry.index} ${entry.title}`,
    title: entry.title,
  })
  addElement(header, 'button', {
    type: 'button',
    class: 'utags_note_popover_edit',
    textContent: i('note.edit'),
    onclick(event: Event) {
      event.preventDefault()
      event.stopPropagation()
      hideNotePopover(true)
      void openTagAndNotePrompt({
        key: entry.key,
        focusNote: true,
      })
    },
  })

  addElement(pop, 'div', {
    class: 'utags_note_popover_body',
    textContent: entry.note,
  })

  const metaBox = addElement(pop, 'div', { class: 'utags_note_popover_meta' })
  const timeText = formatTimestamp(entry.updated)
  if (timeText) {
    addElement(metaBox, 'div', {
      class: 'utags_note_popover_time',
      textContent: `${i('note.updatedAt')}: ${timeText}`,
    })
  }

  if (entry.sourceUrl) {
    const sourceLine = addElement(metaBox, 'div', {
      class: 'utags_note_popover_source',
    })
    addElement(sourceLine, 'span', {
      textContent: `${i('note.source')}: `,
    })
    addElement(sourceLine, 'a', {
      href: entry.sourceUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
      title: entry.sourceUrl,
      textContent: entry.sourceTitle || entry.sourceUrl,
    })
  }

  // 先显示再按视口边界计算就近定位，避免超出屏幕
  pop.style.display = 'block'
  pop.style.visibility = 'hidden'
  const rect = anchor.getBoundingClientRect()
  const popRect = pop.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight

  let left = rect.left
  if (left + popRect.width > vw - 12) {
    left = Math.max(12, vw - popRect.width - 12)
  }

  let top = rect.bottom + 6
  if (top + popRect.height > vh - 12) {
    top = Math.max(12, rect.top - popRect.height - 6)
  }

  pop.style.left = `${Math.round(left)}px`
  pop.style.top = `${Math.round(top)}px`
  pop.style.visibility = 'visible'
}

function highlightAndScrollToTarget(element: HTMLElement): void {
  const scrollTarget =
    element.previousElementSibling instanceof HTMLElement
      ? element.previousElementSibling
      : element

  scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'center' })
  scrollTarget.classList.add('utags_note_flash_highlight')
  element.classList.add('utags_note_flash_highlight')
  globalThis.setTimeout(() => {
    scrollTarget.classList.remove('utags_note_flash_highlight')
    element.classList.remove('utags_note_flash_highlight')
  }, 1800)
}

function ensurePillButton(): HTMLButtonElement {
  if (pillButton && pillButton.isConnected) {
    return pillButton
  }

  pillButton = addElement(doc.documentElement, 'button', {
    id: 'utags_note_pill',
    type: 'button',
    class: 'utags_note_pill',
    'data-utags_exclude': '',
    style: 'display: none;',
    onclick(event: Event) {
      event.preventDefault()
      event.stopPropagation()
      toggleNoteDrawer()
    },
  }) as HTMLButtonElement

  return pillButton
}

function ensureDrawerContainer(): HTMLDivElement {
  if (drawerContainer && drawerContainer.isConnected) {
    return drawerContainer
  }

  drawerContainer = addElement(doc.documentElement, 'div', {
    id: 'utags_note_drawer',
    class: 'utags_note_drawer',
    'data-utags_exclude': '',
    style: 'display: none;',
  }) as HTMLDivElement

  return drawerContainer
}

function renderDrawerContent(): void {
  const drawer = ensureDrawerContainer()
  drawer.textContent = ''

  const header = addElement(drawer, 'div', {
    class: 'utags_note_drawer_header',
  })
  addElement(header, 'span', {
    class: 'utags_note_drawer_title',
    textContent: `📝 ${i('note.drawerTitle')} (${currentEntries.length})`,
  })
  addElement(header, 'button', {
    type: 'button',
    class: 'utags_note_drawer_close',
    textContent: i('note.close'),
    onclick(event: Event) {
      event.preventDefault()
      event.stopPropagation()
      toggleNoteDrawer(false)
    },
  })

  const list = addElement(drawer, 'div', {
    class: 'utags_note_drawer_list',
  })

  for (const entry of currentEntries) {
    const row = addElement(list, 'div', {
      class: 'utags_note_drawer_item',
      onclick(event: Event) {
        const target = event.target as HTMLElement
        if (target.closest('a, button')) {
          return
        }

        const connectedEls = entry.elements.filter((el) => el.isConnected)
        if (connectedEls.length === 0) {
          return
        }

        const el = connectedEls[entry.cursor % connectedEls.length]
        entry.cursor = (entry.cursor + 1) % connectedEls.length
        highlightAndScrollToTarget(el)
      },
    })

    const left = addElement(row, 'div', { class: 'utags_note_drawer_item_main' })
    const topLine = addElement(left, 'div', {
      class: 'utags_note_drawer_item_top',
    })
    addElement(topLine, 'span', {
      class: 'utags_note_drawer_num',
      textContent: `#${entry.index}`,
    })
    addElement(topLine, 'span', {
      class: 'utags_note_drawer_name',
      textContent: entry.title,
      title: entry.key,
    })
    if (entry.elements.length > 1) {
      addElement(topLine, 'span', {
        class: 'utags_note_drawer_count',
        textContent: i('note.occurrences').replace(
          '{count}',
          String(entry.elements.length)
        ),
      })
    }

    addElement(left, 'div', {
      class: 'utags_note_drawer_text',
      textContent: entry.note,
    })

    if (entry.sourceUrl) {
      const srcLine = addElement(left, 'div', {
        class: 'utags_note_drawer_source',
      })
      addElement(srcLine, 'span', {
        textContent: `${i('note.source')}: `,
      })
      addElement(srcLine, 'a', {
        href: entry.sourceUrl,
        target: '_blank',
        rel: 'noopener noreferrer',
        title: entry.sourceUrl,
        textContent: entry.sourceTitle || entry.sourceUrl,
      })
    }

    const actions = addElement(row, 'div', {
      class: 'utags_note_drawer_item_actions',
    })
    addElement(actions, 'button', {
      type: 'button',
      class: 'utags_note_drawer_edit',
      textContent: i('note.edit'),
      onclick(event: Event) {
        event.preventDefault()
        event.stopPropagation()
        void openTagAndNotePrompt({
          key: entry.key,
          focusNote: true,
        })
      },
    })
  }
}

export function toggleNoteDrawer(forceState?: boolean): void {
  if (currentEntries.length === 0) {
    isDrawerOpen = false
    if (drawerContainer) {
      drawerContainer.style.display = 'none'
    }

    return
  }

  isDrawerOpen =
    typeof forceState === 'boolean' ? forceState : !isDrawerOpen

  const drawer = ensureDrawerContainer()
  if (isDrawerOpen) {
    renderDrawerContent()
    drawer.style.display = 'flex'
  } else {
    drawer.style.display = 'none'
  }
}

function updatePillAndDrawer(): void {
  if (currentEntries.length === 0) {
    if (pillButton) {
      pillButton.style.display = 'none'
    }

    if (drawerContainer) {
      drawerContainer.style.display = 'none'
      isDrawerOpen = false
    }

    return
  }

  const pill = ensurePillButton()
  pill.textContent = `📝 ${i('note.drawerButton')} (${currentEntries.length})`
  pill.style.display = 'inline-flex'

  if (isDrawerOpen) {
    renderDrawerContent()
    const drawer = ensureDrawerContainer()
    drawer.style.display = 'flex'
  }
}

/**
 * 扫描当前页面已挂载的 UTags 容器，汇总所有带备注的对象并更新右下角胶囊与底部抽屉
 */
export function refreshPageNotesSummary(): void {
  const byKey = new Map<string, NoteDisplayEntry>()

  for (const utagsUl of getAllRegisteredUtagsUls()) {
    if (!utagsUl.isConnected) {
      continue
    }

    const key = utagsUl.dataset.utags_key
    if (!key) {
      continue
    }

    const bookmark = getBookmark(key)
    const note = (bookmark.meta?.note as string | undefined)?.trim() || ''
    if (!note) {
      continue
    }

    let entry = byKey.get(key)
    if (!entry) {
      const prev = currentEntriesMap.get(key)
      const index = getOrAssignNoteIndex(key)
      // 尽量取可读名称（书签标题 -> 关联节点文本 -> URL）
      const prevSiblingText = (
        utagsUl.previousElementSibling?.textContent || ''
      ).trim()
      const displayTitle =
        (bookmark.meta?.title as string | undefined)?.trim() ||
        prevSiblingText.slice(0, 60) ||
        key

      entry = {
        index,
        key,
        title: displayTitle,
        note,
        tags: bookmark.tags || [],
        sourceUrl: bookmark.meta?.sourceUrl as string | undefined,
        sourceTitle: bookmark.meta?.sourceTitle as string | undefined,
        updated: bookmark.meta?.updated || bookmark.meta?.created,
        elements: [],
        cursor: prev ? prev.cursor : 0,
      }
      byKey.set(key, entry)
    }

    entry.elements.push(utagsUl)
  }

  const sorted = [...byKey.values()].sort((a, b) => a.index - b.index)
  currentEntries = sorted
  currentEntriesMap = byKey
  updatePillAndDrawer()
}

export function scheduleRefreshPageNotesSummary(): void {
  if (refreshTimer !== undefined) {
    return
  }

  refreshTimer = globalThis.setTimeout(() => {
    refreshTimer = undefined
    refreshPageNotesSummary()
  }, 120) as unknown as number
}

export function getPageNoteEntries(): NoteDisplayEntry[] {
  return currentEntries
}
