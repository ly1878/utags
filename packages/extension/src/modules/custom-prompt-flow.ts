import { getSettingsValue } from 'browser-extension-settings'
import { splitTags } from 'utags-utils'

import { i } from '../messages'
import { getBookmark, saveTags } from '../storage/bookmarks'
import { getEmojiTags } from '../storage/tags'
import { type NullOrUndefined, type UserTagMeta } from '../types'
import { filterTags, sortTags } from '../utils'
import {
  advancedPrompt,
  type AdvancedPromptResult,
} from './advanced-tag-manager'
import { simplePrompt } from './simple-tag-manger'
import { addVisited, removeVisited, TAG_VISITED } from './visited'

export const DEFAULT_NOTE_TAG = '📝'

export type OpenTagPromptOptions = {
  key: string
  initialTags?: string
  meta?: UserTagMeta
  focusNote?: boolean
  returnFocusTo?: HTMLElement | undefined
  onSaved?: () => void
}

let isCustomPromptShown = false

export function isPromptOpen(): boolean {
  return isCustomPromptShown
}

/**
 * 获取“只写备注未填标签”时自动补充的默认标签
 */
export function getNoteDefaultTag(): string {
  const configured = getSettingsValue<string>('noteDefaultTag')
  const trimmed = typeof configured === 'string' ? configured.trim() : ''
  return trimmed || DEFAULT_NOTE_TAG
}

/**
 * 统一计算保存后的标签数组与扩展元数据（含 note、sourceUrl、sourceTitle）
 */
export function buildSavedBookmarkPayload(params: {
  existingTags: string[]
  existingMeta?: Record<string, any>
  inputTags: string[]
  inputNote?: string
  incomingMeta?: UserTagMeta
  updateSourceToCurrent?: boolean
  currentUrl: string
  currentTitle: string
  noteDefaultTag: string
}): { tags: string[]; meta: UserTagMeta } {
  const trimmedNote = (params.inputNote || '').trim()
  const finalTags = params.inputTags.slice()

  // 只写了备注但没打任何标签时，自动附带默认标签，避免触发官方“空标签即删除”机制
  if (finalTags.length === 0 && trimmedNote) {
    finalTags.push(params.noteDefaultTag || DEFAULT_NOTE_TAG)
  }

  const mergedMeta: UserTagMeta = {
    ...params.incomingMeta,
  }

  if (params.inputNote !== undefined) {
    mergedMeta.note = trimmedNote
  }

  const existingSourceUrl = params.existingMeta?.sourceUrl as string | undefined
  const existingSourceTitle = params.existingMeta?.sourceTitle as
    | string
    | undefined

  // 首次添加、原条目缺少来源、或用户手动点击“更新为当前页”时写入来源页
  if (params.updateSourceToCurrent || !existingSourceUrl) {
    if (params.currentUrl) {
      mergedMeta.sourceUrl = params.currentUrl
      mergedMeta.sourceTitle = params.currentTitle || params.currentUrl
    }
  } else {
    mergedMeta.sourceUrl = existingSourceUrl
    if (existingSourceTitle) {
      mergedMeta.sourceTitle = existingSourceTitle
    }
  }

  return { tags: finalTags, meta: mergedMeta }
}

/**
 * 统一的打标签 + 备注弹窗入口（按钮点击、悬停卡编辑、底部抽屉编辑、快捷键统一复用）
 */
export async function openTagAndNotePrompt(
  options: OpenTagPromptOptions
): Promise<boolean> {
  const { key, meta, focusNote, returnFocusTo, onSaved } = options
  if (!key || isCustomPromptShown) {
    return false
  }

  isCustomPromptShown = true

  try {
    const existing = getBookmark(key)
    const initialTags =
      options.initialTags !== undefined
        ? options.initialTags
        : (existing.tags || []).join(', ')
    const existingNote = (existing.meta?.note as string | undefined) || ''
    const existingSourceUrl = existing.meta?.sourceUrl as string | undefined
    const existingSourceTitle = existing.meta?.sourceTitle as string | undefined

    const useSimple = Boolean(getSettingsValue('useSimplePrompt'))

    let newTagsString: string | NullOrUndefined
    let newNote: string | undefined
    let updateSourceToCurrent = false

    if (useSimple) {
      newTagsString = (await simplePrompt(i('prompt.addTags'), initialTags)) as
        | string
        | NullOrUndefined
    } else {
      const result: AdvancedPromptResult | null = await advancedPrompt(
        i('prompt.addTags'),
        initialTags,
        {
          note: existingNote,
          sourceUrl: existingSourceUrl,
          sourceTitle: existingSourceTitle,
          focusNote,
        }
      )

      if (result) {
        newTagsString = result.tags
        newNote = result.note
        updateSourceToCurrent = Boolean(result.updateSourceToCurrent)
      }
    }

    isCustomPromptShown = false

    if (returnFocusTo && returnFocusTo.isConnected) {
      returnFocusTo.focus()
    }

    // eslint-disable-next-line eqeqeq
    if (newTagsString != undefined) {
      const emojiTags = await getEmojiTags()
      const parsedTags = sortTags(
        filterTags(splitTags(newTagsString), TAG_VISITED),
        emojiTags
      )

      if (
        initialTags.includes(TAG_VISITED) &&
        !newTagsString.includes(TAG_VISITED)
      ) {
        removeVisited(key)
      } else if (
        !initialTags.includes(TAG_VISITED) &&
        newTagsString.includes(TAG_VISITED)
      ) {
        addVisited(key)
      }

      const payload = buildSavedBookmarkPayload({
        existingTags: existing.tags || [],
        existingMeta: existing.meta,
        inputTags: parsedTags,
        inputNote: newNote,
        incomingMeta: meta,
        updateSourceToCurrent,
        currentUrl: location.href,
        currentTitle: document.title,
        noteDefaultTag: getNoteDefaultTag(),
      })

      await saveTags(key, payload.tags, payload.meta)
      onSaved?.()
      return true
    }

    return false
  } finally {
    isCustomPromptShown = false
  }
}
