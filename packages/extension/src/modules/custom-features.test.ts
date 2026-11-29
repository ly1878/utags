import { describe, expect, it } from 'vitest'

import {
  formatHotkeyFromEvent,
  matchesHotkeyEvent,
  parseHotkeyString,
  resolveProfileTargetFromUrl,
} from './custom-hotkeys'
import { buildSavedBookmarkPayload, DEFAULT_NOTE_TAG } from './custom-prompt-flow'
import { computeBookmarkTagStats, getTagEffectHint } from './custom-tag-stats'

describe('custom-hotkeys', () => {
  it('parses Option+1 and Alt+2 into physical Digit codes', () => {
    expect(parseHotkeyString('Option+1')).toEqual({
      alt: true,
      meta: false,
      ctrl: false,
      shift: false,
      code: 'Digit1',
    })
    expect(parseHotkeyString('Alt+Shift+2')).toEqual({
      alt: true,
      meta: false,
      ctrl: false,
      shift: true,
      code: 'Digit2',
    })
    expect(parseHotkeyString('Command+9')).toEqual({
      alt: false,
      meta: true,
      ctrl: false,
      shift: false,
      code: 'Digit9',
    })
    expect(parseHotkeyString('Option+`')).toEqual({
      alt: true,
      meta: false,
      ctrl: false,
      shift: false,
      code: 'Backquote',
    })
    expect(parseHotkeyString('Option+~')).toEqual({
      alt: true,
      meta: false,
      ctrl: false,
      shift: false,
      code: 'Backquote',
    })
    // 无修饰键的单字符应拒绝，避免打字误触
    expect(parseHotkeyString('1')).toBeUndefined()
  })

  it('matches macOS Option+` (Backquote) even when event.key is Dead', () => {
    const parsed = parseHotkeyString('Option+`')
    const ev = {
      altKey: true,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      key: 'Dead',
      code: 'Backquote',
    } as KeyboardEvent
    expect(matchesHotkeyEvent(ev, parsed)).toBe(true)
    expect(formatHotkeyFromEvent(ev)).toBe('Option+`')
  })

  it('matches macOS Option+1 even when event.key is special character ¡', () => {
    const parsed = parseHotkeyString('Option+1')
    const ev = {
      altKey: true,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      key: '¡',
      code: 'Digit1',
    } as KeyboardEvent
    expect(matchesHotkeyEvent(ev, parsed)).toBe(true)
  })

  it('resolves Xiaohongshu and X profile & post author URLs accurately', () => {
    const xhs = resolveProfileTargetFromUrl(
      'https://www.xiaohongshu.com/user/profile/5a1b2c3d4e?xsec_token=abc'
    )
    expect(xhs?.site).toBe('xiaohongshu')
    expect(xhs?.key).toBe('https://www.xiaohongshu.com/user/profile/5a1b2c3d4e')

    // 小红书帖子详情页：解析发帖作者并指向作者主页 key
    const mockXhsDoc = document.implementation.createHTMLDocument('笔记标题 - 小红书')
    mockXhsDoc.body.innerHTML = `
      <div id="noteContainer">
        <div class="author-container">
          <div class="author-wrapper">
            <a class="name" href="/user/profile/61ffa115000000001000d605?xsec_token=xyz">测试博主</a>
          </div>
        </div>
      </div>
    `
    const xhsPostAuthor = resolveProfileTargetFromUrl(
      'https://www.xiaohongshu.com/explore/6b082d9e0000000025010d80?xsec_token=abc',
      mockXhsDoc
    )
    expect(xhsPostAuthor?.site).toBe('xiaohongshu')
    expect(xhsPostAuthor?.key).toBe(
      'https://www.xiaohongshu.com/user/profile/61ffa115000000001000d605'
    )
    expect(xhsPostAuthor?.meta.title).toBe('测试博主')

    const xUser = resolveProfileTargetFromUrl('https://x.com/elonmusk')
    expect(xUser?.site).toBe('x')
    expect(xUser?.key).toBe('https://x.com/elonmusk')

    // X 推文详情页：解析发帖主人并指向该作者主页 key
    const xPostAuthor = resolveProfileTargetFromUrl(
      'https://x.com/elonmusk/status/1234567890'
    )
    expect(xPostAuthor?.site).toBe('x')
    expect(xPostAuthor?.key).toBe('https://x.com/elonmusk')

    // X 系统路径仍应忽略
    expect(resolveProfileTargetFromUrl('https://x.com/home')).toBeUndefined()
    expect(resolveProfileTargetFromUrl('https://x.com/explore')).toBeUndefined()
  })
})

describe('custom-prompt-flow payload builder', () => {
  it('auto-adds default note tag when note is provided with empty tags', () => {
    const res = buildSavedBookmarkPayload({
      existingTags: [],
      existingMeta: undefined,
      inputTags: [],
      inputNote: '很实用的一位博主',
      incomingMeta: { type: 'user', title: '测试用户' },
      currentUrl: 'https://www.xiaohongshu.com/explore/123',
      currentTitle: '某篇笔记 - 小红书',
      noteDefaultTag: DEFAULT_NOTE_TAG,
    })

    expect(res.tags).toEqual([DEFAULT_NOTE_TAG])
    expect(res.meta.note).toBe('很实用的一位博主')
    expect(res.meta.sourceUrl).toBe('https://www.xiaohongshu.com/explore/123')
    expect(res.meta.sourceTitle).toBe('某篇笔记 - 小红书')
  })

  it('preserves original sourceUrl on subsequent edits unless explicitly updated', () => {
    const preserved = buildSavedBookmarkPayload({
      existingTags: ['关注'],
      existingMeta: {
        sourceUrl: 'https://x.com/orig/status/1',
        sourceTitle: '最初发现页',
      },
      inputTags: ['关注', '优质'],
      inputNote: '更新了备注',
      currentUrl: 'https://x.com/someone',
      currentTitle: '主页',
      noteDefaultTag: DEFAULT_NOTE_TAG,
    })

    expect(preserved.meta.sourceUrl).toBe('https://x.com/orig/status/1')
    expect(preserved.meta.sourceTitle).toBe('最初发现页')

    const updated = buildSavedBookmarkPayload({
      existingTags: ['关注'],
      existingMeta: {
        sourceUrl: 'https://x.com/orig/status/1',
        sourceTitle: '最初发现页',
      },
      inputTags: ['关注'],
      inputNote: '更新来源',
      updateSourceToCurrent: true,
      currentUrl: 'https://x.com/someone',
      currentTitle: '新来源主页',
      noteDefaultTag: DEFAULT_NOTE_TAG,
    })

    expect(updated.meta.sourceUrl).toBe('https://x.com/someone')
    expect(updated.meta.sourceTitle).toBe('新来源主页')
  })
})

describe('custom-tag-stats & special tag effect hints', () => {
  it('computes frequent tags with counts and recent tags from synced bookmarks', () => {
    const res = computeBookmarkTagStats(
      {
        'https://x.com/u1': {
          tags: ['闲鱼', '好心人'],
          meta: { created: 100, updated: 300 },
        },
        'https://x.com/u2': {
          tags: ['闲鱼', 'block'],
          meta: { created: 100, updated: 200 },
        },
        'https://x.com/u3': {
          tags: ['新标签'],
          meta: { created: 100, updated: 500 },
        },
        'https://x.com/deleted': {
          tags: ['._DELETED_', '闲鱼'],
          meta: { created: 100, updated: 999 },
        },
      },
      [],
      ['本机刚加']
    )

    expect(res.frequentTags[0]).toEqual({ tag: '闲鱼', count: 2, lastUsed: 300 })
    expect(res.tagCounts.get('闲鱼')).toBe(2)
    expect(res.tagCounts.has('._DELETED_')).toBe(false)
    expect(res.recentTags[0]).toBe('本机刚加')
    expect(res.recentTags[1]).toBe('新标签')
  })

  it('returns accurate effect hints for built-in special tags', () => {
    expect(getTagEffectHint('block')).toBe('隐藏')
    expect(getTagEffectHint('屏蔽')).toBe('隐藏')
    expect(getTagEffectHint('推广')).toBe('变极淡')
    expect(getTagEffectHint('sb')).toBe('变极淡')
    expect(getTagEffectHint('已阅')).toBe('变半淡')
    expect(getTagEffectHint('收藏')).toBe('红底高亮')
    expect(getTagEffectHint('稍后阅读')).toBe('黄底高亮')
    expect(getTagEffectHint('★')).toBe('强显')
    expect(getTagEffectHint('!重要提醒')).toBe('强显')
    expect(getTagEffectHint('闲鱼')).toBe('')
  })
})
