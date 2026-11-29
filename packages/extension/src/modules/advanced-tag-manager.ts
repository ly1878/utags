import { getSettingsValue, showSettings } from 'browser-extension-settings'
import {
  $,
  $$,
  addClass,
  addElement,
  addEventListener,
  doc,
  removeClass,
  removeEventListener,
} from 'browser-extension-utils'
import { splitTags } from 'utags-utils'

import createModal from '../components/modal'
import createTag from '../components/tag'
import { i } from '../messages'
import {
  getEmojiTags,
  getPinnedTags,
} from '../storage/tags'
import { copyText, sortTags } from '../utils'
import {
  getTagEffectHint,
  loadPromptTagStats,
} from './custom-tag-stats'
import { createTimeout } from './timer-manager'

let pinnedTags: string[]
let mostUsedTags: string[]
let recentAddedTags: string[]
let emojiTags: string[]
let tagCounts = new Map<string, number>()
let displayedTags = new Set()
let currentTags = new Set<string>()
let disableTagStyleInPrompt = false

/**
 * Clears all tag manager global variables to free memory
 * Should be called when the extension is being unloaded or reset
 */
export function clearTagManagerCache(): void {
  pinnedTags = []
  mostUsedTags = []
  recentAddedTags = []
  emojiTags = []
  tagCounts = new Map()
  displayedTags = new Set()
  currentTags = new Set()
}

// eslint-disable-next-line @typescript-eslint/no-restricted-types
function onSelect(selected: string | null, input: HTMLInputElement) {
  if (selected) {
    input.value = ''

    const tags = splitTags(selected)
    for (const tag of tags) {
      currentTags.add(tag)
    }

    updateLists()
  }
}

function removeTag(tag: string | undefined) {
  if (tag) {
    tag = tag.trim()
    currentTags.delete(tag)

    updateLists()
  }
}

function updateLists(container?: HTMLElement) {
  displayedTags = new Set()
  const ul1 = $('.utags_modal_content ul.utags_current_tags', container)
  if (ul1) {
    updateCurrentTagList(ul1)
  }

  // 列顺序：我的常用（按真实书签频次，带次数） | 最近使用 | 置顶 | 符号
  const ul2 = $(
    '.utags_modal_content ul.utags_select_list.utags_most_used',
    container
  )
  if (ul2) {
    updateCandidateTagList(ul2, mostUsedTags, {
      limitSize: 50,
      showCount: true,
      dedupe: true,
    })
  }

  // 「最近使用」独立展示按时间倒序的最近标签（不因已被常用列展示而空掉），但排除当前已选中的标签
  const ul3 = $(
    '.utags_modal_content ul.utags_select_list.utags_recent_added',
    container
  )
  if (ul3) {
    updateCandidateTagList(ul3, recentAddedTags, {
      limitSize: 15,
      showCount: false,
      dedupe: false,
    })
  }

  const ul = $(
    '.utags_modal_content ul.utags_select_list.utags_pined_list',
    container
  )
  if (ul) {
    updateCandidateTagList(ul, pinnedTags, {
      limitSize: 50,
      showCount: false,
      dedupe: false,
    })
  }

  const ul4 = $(
    '.utags_modal_content ul.utags_select_list.utags_emoji_list',
    container
  )
  if (ul4) {
    updateCandidateTagList(ul4, emojiTags, {
      limitSize: 1000,
      isEmoji: true,
      showCount: false,
      dedupe: true,
    })
  }
}

type CandidateListOptions = {
  limitSize?: number
  isEmoji?: boolean
  showCount?: boolean
  dedupe?: boolean
}

function getTagValueFromListItem(element: HTMLElement | null): string | null {
  if (!element) {
    return null
  }

  const li = element.closest('li') as HTMLElement | null
  if (li?.dataset.utags_tag) {
    return li.dataset.utags_tag
  }

  const tagSpan = li?.querySelector<HTMLElement>('.utags_text_tag[data-utags_tag]')
  if (tagSpan?.dataset.utags_tag) {
    return tagSpan.dataset.utags_tag
  }

  return element.textContent
}

function updateCandidateTagList(
  ul: HTMLElement,
  candidateTags: string[],
  options: CandidateListOptions = {}
) {
  ul.textContent = ''

  const { limitSize = 50, isEmoji = false, showCount = false, dedupe = true } = options
  const seenInThisList = new Set<string>()
  let index = 0
  for (const text of candidateTags) {
    if (!text || currentTags.has(text) || seenInThisList.has(text)) {
      continue
    }

    if (dedupe && displayedTags.has(text)) {
      continue
    }

    seenInThisList.add(text)
    if (dedupe) {
      displayedTags.add(text)
    }

    const li = addElement(ul, 'li', {
      'data-utags_tag': text,
    })
    addElement(li, 'span', {
      class: 'utags_text_tag' + (isEmoji ? ' utags_emoji_tag' : ''),
      textContent: text,
      'data-utags_tag': text,
    })

    // 显示官方内置特殊标签的附加效果灰色提示（如：隐藏、变极淡、变半淡、红底高亮、强显）
    const effectHint = getTagEffectHint(text)
    if (effectHint) {
      addElement(li, 'span', {
        class: 'utags_tag_effect_hint',
        textContent: effectHint,
      })
    }

    // 在「我的常用」列显示真实使用次数（轻灰色小数字，点击只取纯标签名）
    if (showCount) {
      const count = tagCounts.get(text)
      if (count && count > 0) {
        addElement(li, 'span', {
          class: 'utags_tag_count_hint',
          textContent: `(${count})`,
        })
      }
    }

    index++
    if (index >= limitSize) {
      break
    }
  }
}

function getNextList(parentElement: HTMLElement) {
  let parentNext = parentElement.nextElementSibling as HTMLElement
  while (parentNext && parentNext.children.length === 0) {
    parentNext = parentNext.nextElementSibling as HTMLElement
  }

  return parentNext
}

function getPreviousList(parentElement: HTMLElement) {
  let parentPrevious = parentElement.previousElementSibling as HTMLElement
  while (parentPrevious && parentPrevious.children.length === 0) {
    parentPrevious = parentPrevious.previousElementSibling as HTMLElement
  }

  return parentPrevious
}

function updateCurrentTagList(ul: HTMLElement) {
  ul.textContent = ''

  const sortedTags = sortTags([...currentTags], emojiTags)
  for (const tag of sortedTags) {
    displayedTags.add(tag)
    const li = addElement(ul, 'li')
    const a = createTag(tag, { isEmoji: emojiTags.includes(tag), noLink: true })
    if (li) li.append(a)
  }
}

/**
 * @param type 0, 1, 2
 */
function removeAllActive(type?: number) {
  if (type !== 2) {
    const selector = '.utags_modal_content ul.utags_select_list .utags_active'
    for (const li of $$(selector)) {
      removeClass(li, 'utags_active')
    }
  }

  if (type !== 1) {
    const selector = '.utags_modal_content ul.utags_select_list .utags_active2'
    for (const li of $$(selector)) {
      removeClass(li, 'utags_active2')
    }
  }
}

async function copyCurrentTags(input: HTMLInputElement) {
  const value = sortTags([...currentTags], emojiTags).join(', ')
  await copyText(value)
  input.value = value
  input.focus()
  input.select()
}

function stopEventPropagation(event: Event) {
  event.preventDefault()
  event.stopPropagation()
  event.stopImmediatePropagation()
}

export type AdvancedPromptOptions = {
  note?: string
  sourceUrl?: string
  sourceTitle?: string
  focusNote?: boolean
}

export type AdvancedPromptResult = {
  tags: string
  note: string
  updateSourceToCurrent?: boolean
}

function createPromptView(
  message: string,
  value: string | undefined,
  options: AdvancedPromptOptions | undefined,
  // eslint-disable-next-line @typescript-eslint/no-restricted-types
  resolve: (value: AdvancedPromptResult | null) => void
) {
  let closed = false
  let selectMode = false
  let updateSourceToCurrent = false
  const modal = createModal({ class: 'utags_prompt' })
  const content = modal.getContentElement()
  value = value || ''

  addElement(content, 'span', {
    class: 'utags_title',
    textContent: message,
  })

  const currentTagsWrapper = addElement(content, 'div', {
    class: 'utags_current_tags_wrapper',
  })
  addElement(currentTagsWrapper, 'span', {
    textContent: '',
    style: 'display: none;',
    'data-utags': '',
  })
  addElement(currentTagsWrapper, 'ul', {
    class: 'utags_current_tags utags_ul',
    'data-utags_exclude': '',
  })

  let enableCloseModalOnBlur = false
  const input = addElement(content, 'input', {
    type: 'text',
    placeholder: `foo, bar  (${i('prompt.tagsShortcutHint')})`,
    onblur(event: FocusEvent) {
      // console.log('onblur', event.relatedTarget, doc.activeElement, Date.now())
      // relatedTarget is null when Escape key pressed
      if (event.relatedTarget) {
        // focusToInput()
        // stopEventPropagation(event)
      }

      createTimeout(() => {
        // When press 'Escape' key
        // Chrome, Firefox 需要按两次 Escape 键才能在 keydonwHandler 里捕获, 而 Safari 只需要按一次
        // 所以这里模拟第一次按 Escape 键，Safari 不会进入这里
        // Same as keydonwHandler logic
        if (doc.activeElement === doc.body) {
          if (selectMode) {
            selectMode = false
            removeAllActive()
            focusToInput()
            stopEventPropagation(event)
          } else if (enableCloseModalOnBlur) {
            // 取消默认动作，从而避免处理两次。
            stopEventPropagation(event)
            closeModal()
          }
        }
      }, 1)
    },
  }) as HTMLInputElement

  // 备注输入区：支持 Tab 从标签框直接切换，浅灰占位文字提示全部快捷键
  const noteSection = addElement(content, 'div', {
    class: 'utags_note_section',
  })
  const noteTextarea = addElement(noteSection, 'textarea', {
    class: 'utags_note_textarea',
    rows: '3',
    placeholder: i('prompt.notePlaceholder'),
    value: options?.note || '',
  }) as HTMLTextAreaElement
  noteTextarea.value = options?.note || ''

  // 来源页回溯显示（有记录时展示，附带“更新为当前页”按钮）
  if (options?.sourceUrl) {
    const sourceRow = addElement(noteSection, 'div', {
      class: 'utags_source_row',
    })
    addElement(sourceRow, 'span', {
      class: 'utags_source_label',
      textContent: `${i('prompt.sourceLabel')}: `,
    })
    const sourceLink = addElement(sourceRow, 'a', {
      class: 'utags_source_link',
      href: options.sourceUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
      title: options.sourceUrl,
      textContent: options.sourceTitle || options.sourceUrl,
    })
    const updateSourceBtn = addElement(sourceRow, 'button', {
      type: 'button',
      class: 'utags_source_update_btn',
      textContent: i('prompt.sourceUpdate'),
      onclick(event: Event) {
        stopEventPropagation(event)
        updateSourceToCurrent = true
        if (sourceLink) {
          sourceLink.setAttribute('href', location.href)
          sourceLink.setAttribute('title', location.href)
          sourceLink.textContent = document.title || location.href
        }

        if (updateSourceBtn) {
          updateSourceBtn.textContent = i('prompt.sourceUpdated')
          updateSourceBtn.setAttribute('disabled', 'true')
        }
      },
    })
  }

  const focusToNote = () => {
    if (closed) {
      return
    }

    noteTextarea.focus()
    const end = noteTextarea.value.length
    noteTextarea.setSelectionRange(end, end)
  }

  setTimeout(() => {
    if (options?.focusNote) {
      focusToNote()
    } else {
      focusToInput(true)
    }
  }, 1) // After focus-trap-lite init
  // Try again
  setTimeout(() => {
    if (options?.focusNote) {
      focusToNote()
    } else {
      focusToInput(true)
    }
  }, 10) // After focus-trap-lite init

  // Workaround for Vimium conflict:
  // Vimium may reclaim focus if an input element is focused before any user interaction occurs on the page.
  // See: https://github.com/philc/vimium/blob/master/content_scripts/vimium_frontend.js#L47
  // We temporarily disable closing the modal on blur to prevent immediate dismissal when Vimium steals focus.
  setTimeout(() => {
    enableCloseModalOnBlur = true
  }, 1000)

  const focusToInput = (select = false) => {
    if (closed) {
      return
    }

    input.focus()
    if (select) {
      input.select()
    }
  }

  addElement(currentTagsWrapper, 'button', {
    type: 'button',
    class: 'utags_button_copy',
    tabIndex: '0',
    textContent: i('prompt.copy'),
    async onclick() {
      await copyCurrentTags(input)
    },
  })

  const listWrapper = addElement(content, 'div', {
    class: 'utags_list_wrapper',
    tabIndex: '-1',
  })

  // 列顺序：我的常用 | 最近使用 | 置顶 | 符号
  addElement(listWrapper, 'ul', {
    class:
      'utags_select_list utags_most_used' +
      (disableTagStyleInPrompt ? ' utags_disable_tag_style' : ''),
    'data-utags_list_name': i('prompt.myFrequentTags'),
  })

  addElement(listWrapper, 'ul', {
    class:
      'utags_select_list utags_recent_added' +
      (disableTagStyleInPrompt ? ' utags_disable_tag_style' : ''),
    'data-utags_list_name': i('prompt.recentUsedTags'),
  })

  addElement(listWrapper, 'ul', {
    class:
      'utags_select_list utags_pined_list' +
      (disableTagStyleInPrompt ? ' utags_disable_tag_style' : ''),
    'data-utags_list_name': i('prompt.pinnedTags'),
  })

  addElement(listWrapper, 'ul', {
    class:
      'utags_select_list utags_emoji_list' +
      (disableTagStyleInPrompt ? ' utags_disable_tag_style' : ''),
    'data-utags_list_name': i('prompt.emojiTags'),
  })

  updateLists(content)

  const buttonWrapper = addElement(content, 'div', {
    class: 'utags_buttons_wrapper',
  })

  const closeModal = (result?: AdvancedPromptResult) => {
    if (closed) {
      return
    }

    closed = true
    removeEventListener(input, 'keydown', keydonwHandler, true)
    removeEventListener(noteTextarea, 'keydown', keydonwHandler, true)
    removeEventListener(doc, 'keydown', keydonwHandler, true)
    removeEventListener(doc, 'mousedown', mousedownHandler, true)
    removeEventListener(doc, 'click', clickHandler, true)
    removeEventListener(doc, 'mousemove', mouseoverHandler, true)
    // https://github.com/utags/utags/issues/138
    // use setTimeout to resolve Safari issue
    // Scroll to end because focus to input element, but input element is not visible or removed from dom
    // modal.remove()
    setTimeout(() => {
      modal.remove()
    }, 10)
    // eslint-disable-next-line eqeqeq, no-eq-null
    resolve(result == null ? null : result)
  }

  const okHandler = () => {
    if (input.value.trim()) {
      onSelect(input.value.trim(), input)
    }

    closeModal({
      tags: Array.from(currentTags).join(','),
      note: noteTextarea.value.trim(),
      updateSourceToCurrent,
    })
  }

  addElement(buttonWrapper, 'button', {
    type: 'button',
    tabIndex: '0',
    textContent: i('prompt.cancel'),
    onclick() {
      closeModal()
    },
  })
  addElement(buttonWrapper, 'button', {
    type: 'button',
    class: 'utags_primary',
    tabIndex: '0',
    textContent: i('prompt.ok'),
    onclick() {
      onSelect(input.value.trim(), input)
      okHandler()
    },
  })

  const keydonwHandler = (event: KeyboardEvent) => {
    // console.log(event, event.target, event.defaultPrevented)
    if (event.defaultPrevented || !$('.utags_modal_content')) {
      return // 如果事件已经在进行中，则不做任何事。
    }

    const isNoteFocused =
      event.target === noteTextarea || doc.activeElement === noteTextarea

    // 备注框内键盘流：Enter 换行、Cmd/Ctrl+Enter 保存、Shift+Tab 回标签框、Esc 关闭
    if (isNoteFocused) {
      if (event.key === 'Escape') {
        stopEventPropagation(event)
        closeModal()
        return
      }

      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        stopEventPropagation(event)
        okHandler()
        return
      }

      if (event.key === 'Tab' && event.shiftKey) {
        stopEventPropagation(event)
        focusToInput()
        return
      }

      // 备注框内其余按键（含普通 Enter 换行、方向键移动光标、退格、输入法）全部放行给 textarea 自身处理
      return
    }

    let current = $('.utags_modal_content ul.utags_select_list .utags_active')

    switch (event.key) {
      case 'Escape': {
        if (selectMode) {
          selectMode = false
          removeAllActive()
          focusToInput()
          stopEventPropagation(event)
        } else {
          // 取消默认动作，从而避免处理两次。
          stopEventPropagation(event)
          closeModal()
        }

        break
      }

      case 'Enter': {
        selectMode = false
        // 取消默认动作，从而避免处理两次。
        stopEventPropagation(event)
        focusToInput()

        if (event.metaKey || event.ctrlKey) {
          okHandler()
        } else if (current) {
          onSelect(getTagValueFromListItem(current), input)
        } else if (input.value.trim()) {
          onSelect(input.value.trim(), input)
        } else {
          okHandler()
        }

        break
      }

      case 'Tab': {
        // 标签输入框按 Tab 直接切换到备注框；先将已输入未回车的标签加入列表
        if (!event.shiftKey) {
          stopEventPropagation(event)
          selectMode = false
          removeAllActive()
          if (input.value.trim()) {
            onSelect(input.value.trim(), input)
          }

          focusToNote()
        }

        break
      }

      case 'ArrowDown': {
        selectMode = true
        // 取消默认动作，从而避免处理两次。
        stopEventPropagation(event)
        focusToInput()
        current = $(
          '.utags_modal_content ul.utags_select_list .utags_active,.utags_modal_content ul.utags_select_list .utags_active2'
        )
        if (current) {
          const next = current.nextElementSibling as HTMLElement
          if (next) {
            next.scrollIntoView({ block: 'end' })
            removeAllActive()
            addClass(next, 'utags_active')
          }
        } else {
          // set first item as active
          const next = $('.utags_modal_content ul.utags_select_list li')
          if (next) {
            next.scrollIntoView({ block: 'end' })
            removeAllActive()
            addClass(next, 'utags_active')
          }
        }

        break
      }

      case 'ArrowUp': {
        // 取消默认动作，从而避免处理两次。
        stopEventPropagation(event)
        focusToInput()
        current = $(
          '.utags_modal_content ul.utags_select_list .utags_active,.utags_modal_content ul.utags_select_list .utags_active2'
        )
        if (current) {
          const previous = current.previousElementSibling as HTMLElement
          if (previous) {
            previous.scrollIntoView({ block: 'end' })
            removeAllActive()
            addClass(previous, 'utags_active')
          }
        }

        break
      }

      case 'ArrowLeft': {
        if (!selectMode) {
          return
        }

        // 取消默认动作，从而避免处理两次。
        stopEventPropagation(event)
        focusToInput()
        current = $(
          '.utags_modal_content ul.utags_select_list .utags_active,.utags_modal_content ul.utags_select_list .utags_active2'
        )
        if (current) {
          const parentElement = current.parentElement!
          const index = Array.prototype.indexOf.call(
            parentElement.children,
            current
          ) as number
          const parentPrevious = getPreviousList(parentElement)
          if (parentPrevious) {
            removeAllActive()
            const newIndex = Math.min(parentPrevious.children.length - 1, index)
            const next = parentPrevious.children[newIndex] as HTMLElement
            next.scrollIntoView({ block: 'end' })
            addClass(next, 'utags_active')
          }
        }

        break
      }

      case 'ArrowRight': {
        if (!selectMode) {
          return
        }

        // 取消默认动作，从而避免处理两次。
        stopEventPropagation(event)
        focusToInput()
        current = $(
          '.utags_modal_content ul.utags_select_list .utags_active,.utags_modal_content ul.utags_select_list .utags_active2'
        )
        if (current) {
          const parentElement = current.parentElement!
          const index = Array.prototype.indexOf.call(
            parentElement.children,
            current
          ) as number
          const parentNext = getNextList(parentElement)
          if (parentNext) {
            removeAllActive()
            const newIndex = Math.min(parentNext.children.length - 1, index)
            const next = parentNext.children[newIndex] as HTMLElement
            next.scrollIntoView({ block: 'end' })
            addClass(next, 'utags_active')
          }
        }

        break
      }

      default: {
        selectMode = false
        removeAllActive()
        break
      }
    }
  }

  addEventListener(input, 'keydown', keydonwHandler, true)
  addEventListener(noteTextarea, 'keydown', keydonwHandler, true)
  addEventListener(doc, 'keydown', keydonwHandler, true)

  const mousedownHandler = (event: Event) => {
    // console.log(event, event.target)
    if (event.defaultPrevented || !$('.utags_modal_content')) {
      return // 如果事件已经在进行中，则不做任何事。
    }

    // event.preventDefault()
    const target = event.target as HTMLElement
    if (!target) {
      return
    }

    if (target.closest('.utags_modal_content')) {
      if (
        target === input ||
        target === noteTextarea ||
        target.closest('.utags_source_row')
      ) {
        return
      }

      event.preventDefault()
      focusToInput()
    } else {
      event.preventDefault()
      focusToInput()
      // closeModal()
    }
  }

  addEventListener(doc, 'mousedown', mousedownHandler, true)

  const clickHandler = (event: PointerEvent) => {
    if (
      event.defaultPrevented ||
      !event.isTrusted ||
      !$('.utags_modal_content')
    ) {
      // 如果事件是模拟的，或者输入模态窗不存在，则不做任何事。
      // 如果事件已经在进行中，则不做任何事。
      return
    }

    // event.preventDefault()
    const target = event.target as HTMLElement
    if (!target) {
      return
    }

    if (
      !target.closest('.utags_modal_content button') &&
      !target.closest('.utags_modal_content .utags_footer a') &&
      !target.closest('.utags_modal_content .utags_source_link')
    ) {
      stopEventPropagation(event)
    }

    if (target.closest('.utags_modal_content')) {
      if (
        target === noteTextarea ||
        target.closest('.utags_source_row')
      ) {
        return
      }

      focusToInput()
      const clickedLi = target.closest(
        '.utags_modal_content ul.utags_select_list li'
      ) as HTMLElement | null
      if (clickedLi) {
        onSelect(getTagValueFromListItem(clickedLi), input)
      }

      if (target.closest('.utags_modal_content ul.utags_current_tags li a')) {
        removeTag(target.dataset.utags_tag)
      }
    } else {
      closeModal()
    }
  }

  addEventListener(doc, 'click', clickHandler, true)

  const mouseoverHandler = (event: Event) => {
    const target = event.target as HTMLElement
    if (!target?.closest('.utags_modal_content')) {
      return
    }

    const li = target.closest('ul.utags_select_list li') as
      | HTMLElement
      | undefined
    if (li) {
      removeAllActive()
      addClass(li, 'utags_active2')
    } else {
      removeAllActive(2)
    }
  }

  addEventListener(doc, 'mousemove', mouseoverHandler, true)

  const footer = addElement(content, 'div', {
    class: 'utags_footer',
  })

  addElement(footer, 'a', {
    class: 'utags_link_settings',
    tabIndex: '0',
    textContent: i('prompt.settings'),
    async onclick() {
      closeModal()
      createTimeout(showSettings, 1)
    },
  })

  modal.append()
}

export async function advancedPrompt(
  message: string,
  value: string | undefined,
  options?: AdvancedPromptOptions
): Promise<AdvancedPromptResult | null> {
  const [pinned, emoji, stats] = await Promise.all([
    getPinnedTags(),
    getEmojiTags(),
    loadPromptTagStats(),
  ])
  pinnedTags = pinned
  emojiTags = emoji
  mostUsedTags = stats.frequentTags.map((item) => item.tag)
  recentAddedTags = stats.recentTags
  tagCounts = stats.tagCounts
  currentTags = new Set(splitTags(value))
  disableTagStyleInPrompt = !getSettingsValue<boolean>('enableTagStyleInPrompt')

  return new Promise((resolve) => {
    createPromptView(message, value, options, resolve)
  })
}
