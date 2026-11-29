import { getCachedUrlMap, DELETED_BOOKMARK_TAG } from '../storage/bookmarks'
import { getMostUsedTags, getRecentAddedTags } from '../storage/tags'
import { type BookmarksData } from '../types/bookmarks'
import { TAG_VISITED } from './visited'

export type TagFrequencyItem = {
  tag: string
  count: number
  lastUsed: number
}

// 依据 packages/extension/src/content.scss 中的官方规则，映射每个内置特效标签的实际视觉效果
const TAG_EFFECT_HINTS: Record<string, string> = {
  // 彻底隐藏（display: none; opacity: 5%）
  block: '隐藏',
  hide: '隐藏',
  隐藏: '隐藏',
  隱藏: '隐藏',
  屏蔽: '隐藏',
  封鎖: '隐藏',
  不再显示: '隐藏',

  // 极淡变灰（opacity: 10%，悬停恢复）
  标题党: '变极淡',
  標題黨: '变极淡',
  推广: '变极淡',
  推廣: '变极淡',
  无聊: '变极淡',
  忽略: '变极淡',
  ignore: '变极淡',
  clickbait: '变极淡',
  promotion: '变极淡',
  sb: '变极淡',

  // 半透明变灰（opacity: 50%，悬停恢复）
  已阅: '变半淡',
  已閱: '变半淡',
  已讀: '变半淡',
  已读: '变半淡',
  新用户: '变半淡',

  // 高亮背景 + 强制显示（不被隐藏/变淡覆盖）
  热门: '红底高亮',
  收藏: '红底高亮',
  重要: '红底高亮',
  关注: '红底高亮',
  關注: '黄底高亮',
  稍后阅读: '黄底高亮',

  // 强制显示（覆盖屏蔽/变淡）
  '★': '强显',
  '★★': '强显',
  '★★★': '强显',
  '☆': '强显',
  '☆☆': '强显',
  '☆☆☆': '强显',
}

/**
 * 获取官方内置特殊标签的附加视觉效果短提示（无特殊效果返回空字符串）
 */
export function getTagEffectHint(tag: string): string {
  if (!tag) {
    return ''
  }

  if (TAG_EFFECT_HINTS[tag]) {
    return TAG_EFFECT_HINTS[tag]
  }

  // 官方规则：[data-utags_list_node*=",!"] 以 ! 开头的标签会强制显示（opacity 100% + display 恢复）
  if (tag.startsWith('!')) {
    return '强显'
  }

  return ''
}

function isSystemTag(tag: string): boolean {
  return !tag || tag === DELETED_BOOKMARK_TAG || tag === TAG_VISITED
}

/**
 * 从全量书签数据中统计所有标签的真实使用频次与最近使用时间
 * 这样即使数据是从坚果云同步过来的（未在本机逐条手动打过），也能完整展示高频常用与最近使用标签
 */
export function computeBookmarkTagStats(
  urlMap: BookmarksData,
  localMostUsed: string[] = [],
  localRecentAdded: string[] = []
): {
  frequentTags: TagFrequencyItem[]
  recentTags: string[]
  tagCounts: Map<string, number>
} {
  const statsMap = new Map<string, TagFrequencyItem>()

  for (const bookmark of Object.values(urlMap || {})) {
    if (!bookmark || !Array.isArray(bookmark.tags)) {
      continue
    }

    if (bookmark.tags.includes(DELETED_BOOKMARK_TAG)) {
      continue
    }

    const ts =
      (typeof bookmark.meta?.updated === 'number' ? bookmark.meta.updated : 0) ||
      (typeof bookmark.meta?.created === 'number' ? bookmark.meta.created : 0)

    const seenInBookmark = new Set<string>()
    for (const rawTag of bookmark.tags) {
      const tag = typeof rawTag === 'string' ? rawTag.trim() : ''
      if (isSystemTag(tag) || seenInBookmark.has(tag)) {
        continue
      }

      seenInBookmark.add(tag)
      const prev = statsMap.get(tag)
      if (prev) {
        prev.count += 1
        if (ts > prev.lastUsed) {
          prev.lastUsed = ts
        }
      } else {
        statsMap.set(tag, { tag, count: 1, lastUsed: ts })
      }
    }
  }

  // 合并本机记录的最近常用（以防有尚未同步的本机新标签）
  for (const tag of localMostUsed) {
    if (!isSystemTag(tag) && !statsMap.has(tag)) {
      statsMap.set(tag, { tag, count: 1, lastUsed: 0 })
    }
  }

  // 我的常用：按真实出现次数从高到低，次数相同按最近使用时间从新到旧
  const frequentTags = [...statsMap.values()].sort((a, b) => {
    if (b.count !== a.count) {
      return b.count - a.count
    }

    return b.lastUsed - a.lastUsed
  })

  // 最近使用：本机最新添加优先，再接全库按 updated 时间从新到旧补齐
  const recentSet = new Set<string>()
  const recentTags: string[] = []
  for (const tag of localRecentAdded) {
    if (!isSystemTag(tag) && !recentSet.has(tag)) {
      recentSet.add(tag)
      recentTags.push(tag)
    }
  }

  const byLastUsed = [...statsMap.values()].sort(
    (a, b) => b.lastUsed - a.lastUsed
  )
  for (const item of byLastUsed) {
    if (!recentSet.has(item.tag)) {
      recentSet.add(item.tag)
      recentTags.push(item.tag)
    }
  }

  const tagCounts = new Map<string, number>()
  for (const item of frequentTags) {
    tagCounts.set(item.tag, item.count)
  }

  return { frequentTags, recentTags, tagCounts }
}

/**
 * 异步加载弹窗候选标签统计数据
 */
export async function loadPromptTagStats(): Promise<{
  frequentTags: TagFrequencyItem[]
  recentTags: string[]
  tagCounts: Map<string, number>
}> {
  const [urlMap, localMostUsed, localRecentAdded] = await Promise.all([
    getCachedUrlMap(),
    getMostUsedTags(),
    getRecentAddedTags(),
  ])

  return computeBookmarkTagStats(urlMap, localMostUsed, localRecentAdded)
}
