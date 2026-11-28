import {
  getSettingsValue,
  saveSettingsValues,
} from 'browser-extension-settings'
import { addElement } from 'browser-extension-utils'

import { i } from '../messages'
import { formatHotkeyFromEvent } from './custom-hotkeys'
import { DEFAULT_NOTE_TAG } from './custom-prompt-flow'

type HotkeyFieldSpec = {
  key: 'hotkeyXiaohongshuProfile' | 'hotkeyXProfile' | 'hotkeyNoteDrawer'
  label: string
  defaultValue: string
}

const SECTION_CLASS = 'utags_custom_settings_group'
const STYLE_ID = 'utags_custom_settings_style'

/**
 * 在官方 browser-extension-settings 弹窗内注入与原生完全一致的分组卡片样式
 * 注意：官方 .option_groups 使用 background-color 作 1px 分割线、子元素纯白背景，
 * 因此绝不覆盖 .option_groups 的 padding/gap，样式表也挂载在容器外层，保持原生 Apple 设置风格。
 */
export function renderCustomSettingsSection(
  settingsMainView: HTMLElement
): void {
  const existing = settingsMainView.querySelector(`.${SECTION_CLASS}`)
  if (existing) {
    syncCustomSettingsInputs(existing as HTMLElement)
    return
  }

  // 将样式注入到 settingsMainView 同级（shadowRoot 内），避免成为 .option_groups 子元素导致多余分割线
  const root = settingsMainView.getRootNode() as ShadowRoot | Document
  if (!root.querySelector(`#${STYLE_ID}`)) {
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = `
      .utags_cs_caption {
        font-size: 12px;
        font-weight: 500;
        color: #6e6e73;
        margin: 12px 0 -4px 12px;
        line-height: 1.4;
      }
      .utags_cs_row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        padding: 6px 0;
        font-size: 14px;
        color: var(--browser-extension-settings-text-color, #444444);
        background-color: var(--browser-extension-settings-group-background-color, #ffffff);
      }
      .utags_cs_label {
        flex: 1;
        min-width: 0;
        line-height: 1.4;
      }
      .utags_cs_input {
        flex-shrink: 0;
        width: 98px;
        height: 26px;
        box-sizing: border-box;
        padding: 0 8px;
        font-size: 12px;
        font-weight: 500;
        line-height: 24px;
        color: var(--browser-extension-settings-text-color, #444444);
        background-color: var(--browser-extension-settings-background-color, #f2f2f7);
        border: 1px solid #d1d1d6;
        border-radius: 6px;
        text-align: center;
        font-family: -apple-system, BlinkMacSystemFont, ui-monospace, SFMono-Regular, Menlo, sans-serif;
        outline: none;
        transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
      }
      .utags_cs_input:hover {
        border-color: #a1a1aa;
      }
      .utags_cs_input:focus {
        background-color: var(--browser-extension-settings-group-background-color, #ffffff);
        border-color: var(--browser-extension-settings-link-color, #217dfc);
        box-shadow: 0 0 0 2px rgba(33, 125, 252, 0.18);
      }
      .utags_cs_footer_tip {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 8px;
        font-size: 11px;
        color: #8e8e93;
        line-height: 1.45;
        margin: 6px 12px 2px;
      }
      .utags_cs_saved {
        flex-shrink: 0;
        color: #34c759;
        font-weight: 500;
      }
    `
    if (root instanceof ShadowRoot) {
      root.append(style)
    } else {
      settingsMainView.prepend(style)
    }
  }

  // 分组上方极简标题（苹果系统设置风格）
  const caption = document.createElement('div')
  caption.className = 'utags_cs_caption'
  caption.textContent = i('settings.customSectionTitle')

  // 原生 .option_groups 卡片，完全沿用官方圆角、白底、1px 分割线
  const group = document.createElement('div')
  group.className = `option_groups ${SECTION_CLASS}`

  // 分组下方提示文字与保存反馈
  const footerTip = document.createElement('div')
  footerTip.className = 'utags_cs_footer_tip'
  addElement(footerTip, 'span', {
    textContent: i('settings.hotkeyRecordTip'),
  })
  const statusText = addElement(footerTip, 'span', {
    class: 'utags_cs_saved',
    textContent: '',
  }) as HTMLSpanElement

  let statusTimer: number | undefined
  const flashSaved = (msg: string) => {
    statusText.textContent = msg
    if (statusTimer !== undefined) {
      clearTimeout(statusTimer)
    }

    statusTimer = globalThis.setTimeout(() => {
      statusText.textContent = ''
    }, 1800) as unknown as number
  }

  // 1. 仅填写备注未填标签时自动补充的默认标签
  const noteRow = addElement(group, 'div', { class: 'bes_option utags_cs_row' })
  addElement(noteRow, 'span', {
    class: 'utags_cs_label',
    textContent: i('settings.noteDefaultTag'),
  })
  const noteInput = addElement(noteRow, 'input', {
    type: 'text',
    class: 'utags_cs_input',
    'data-custom-key': 'noteDefaultTag',
    placeholder: DEFAULT_NOTE_TAG,
  }) as HTMLInputElement
  noteInput.value =
    getSettingsValue<string>('noteDefaultTag') || DEFAULT_NOTE_TAG
  noteInput.addEventListener('change', async () => {
    const val = noteInput.value.trim() || DEFAULT_NOTE_TAG
    noteInput.value = val
    await saveSettingsValues({ noteDefaultTag: val })
    flashSaved(i('settings.customSaved'))
  })

  // 2. 快捷键配置（点进输入框直接按下组合键自动录制）
  const hotkeyFields: HotkeyFieldSpec[] = [
    {
      key: 'hotkeyXiaohongshuProfile',
      label: i('settings.hotkeyXiaohongshuProfile'),
      defaultValue: 'Option+`',
    },
    {
      key: 'hotkeyXProfile',
      label: i('settings.hotkeyXProfile'),
      defaultValue: 'Option+`',
    },
    {
      key: 'hotkeyNoteDrawer',
      label: i('settings.hotkeyNoteDrawer'),
      defaultValue: 'Option+0',
    },
  ]

  for (const spec of hotkeyFields) {
    const row = addElement(group, 'div', { class: 'bes_option utags_cs_row' })
    addElement(row, 'span', {
      class: 'utags_cs_label',
      textContent: spec.label,
    })
    const input = addElement(row, 'input', {
      type: 'text',
      class: 'utags_cs_input',
      'data-custom-key': spec.key,
      placeholder: spec.defaultValue,
      title: i('settings.hotkeyRecordTip'),
    }) as HTMLInputElement
    input.value = getSettingsValue<string>(spec.key) || spec.defaultValue

    input.addEventListener('keydown', async (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        return
      }

      if (event.key === 'Escape') {
        event.stopPropagation()
        input.blur()
        return
      }

      if (
        (event.key === 'Backspace' || event.key === 'Delete') &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey
      ) {
        event.preventDefault()
        event.stopPropagation()
        input.value = ''
        await saveSettingsValues({ [spec.key]: '' })
        flashSaved(i('settings.customSaved'))
        return
      }

      const recorded = formatHotkeyFromEvent(event)
      if (!recorded) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      input.value = recorded
      await saveSettingsValues({ [spec.key]: recorded })
      flashSaved(`✓ ${recorded}`)
    })

    input.addEventListener('change', async () => {
      const val = input.value.trim()
      await saveSettingsValues({ [spec.key]: val })
      flashSaved(i('settings.customSaved'))
    })
  }

  const externalLinkEl = settingsMainView.querySelector('.bes_external_link')
  const externalLinkGroup = externalLinkEl?.closest('.option_groups')
  if (externalLinkGroup && externalLinkGroup.parentElement === settingsMainView) {
    externalLinkGroup.before(caption, group, footerTip)
  } else {
    const footer = settingsMainView.querySelector('footer')
    if (footer) {
      footer.before(caption, group, footerTip)
    } else {
      settingsMainView.append(caption, group, footerTip)
    }
  }
}

function syncCustomSettingsInputs(container: HTMLElement): void {
  const inputs = container.querySelectorAll<HTMLInputElement>(
    'input[data-custom-key]'
  )
  for (const input of inputs) {
    if (document.activeElement === input) {
      continue
    }

    const key = input.dataset.customKey
    if (!key) {
      continue
    }

    const val = getSettingsValue<string>(key)
    if (typeof val === 'string') {
      input.value = val
    }
  }
}
