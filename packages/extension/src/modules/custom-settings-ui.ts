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

/**
 * 在官方 browser-extension-settings 弹窗内注入单行输入框与快捷键录制区
 * （browser-extension-settings v0.9 仅内置 switch/textarea/select/action/externalLink/tip，不渲染 type:'input'）
 */
export function renderCustomSettingsSection(
  settingsMainView: HTMLElement
): void {
  const existing = settingsMainView.querySelector(`.${SECTION_CLASS}`)
  if (existing) {
    // 已有节点时只刷新显示值，避免重复插入
    syncCustomSettingsInputs(existing as HTMLElement)
    return
  }

  const group = document.createElement('div')
  group.className = `option_groups ${SECTION_CLASS}`

  const style = document.createElement('style')
  style.textContent = `
    .${SECTION_CLASS} {
      padding: 8px 12px !important;
      display: flex !important;
      flex-direction: column !important;
      gap: 10px !important;
    }
    .${SECTION_CLASS} .utags_cs_heading {
      font-size: 12px;
      font-weight: 600;
      color: #6b7280;
      margin: 0 0 2px 0;
    }
    .${SECTION_CLASS} .utags_cs_row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 13px;
    }
    .${SECTION_CLASS} .utags_cs_label {
      flex: 1;
      line-height: 1.35;
    }
    .${SECTION_CLASS} .utags_cs_ctrl {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .${SECTION_CLASS} .utags_cs_input {
      width: 126px;
      padding: 4px 8px;
      font-size: 12px;
      border-radius: 5px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #111827;
      text-align: center;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      outline: none;
    }
    .${SECTION_CLASS} .utags_cs_input:focus {
      border-color: #2563eb;
      box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.2);
    }
    .${SECTION_CLASS} .utags_cs_hint {
      font-size: 11px;
      color: #6b7280;
      line-height: 1.4;
      margin-top: -2px;
    }
    .${SECTION_CLASS} .utags_cs_saved {
      font-size: 11px;
      color: #16a34a;
      min-height: 14px;
    }
  `
  group.append(style)

  addElement(group, 'div', {
    class: 'utags_cs_heading',
    textContent: i('settings.customSectionTitle'),
  })

  const statusText = addElement(group, 'div', {
    class: 'utags_cs_saved',
    textContent: '',
  }) as HTMLDivElement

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
  const noteRow = addElement(group, 'div', { class: 'utags_cs_row' })
  addElement(noteRow, 'span', {
    class: 'utags_cs_label',
    textContent: i('settings.noteDefaultTag'),
  })
  const noteCtrl = addElement(noteRow, 'div', { class: 'utags_cs_ctrl' })
  const noteInput = addElement(noteCtrl, 'input', {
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

  // 2. 快捷键配置（支持点进输入框直接按下组合键自动录制）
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
    const row = addElement(group, 'div', { class: 'utags_cs_row' })
    addElement(row, 'span', {
      class: 'utags_cs_label',
      textContent: spec.label,
    })
    const ctrl = addElement(row, 'div', { class: 'utags_cs_ctrl' })
    const input = addElement(ctrl, 'input', {
      type: 'text',
      class: 'utags_cs_input',
      'data-custom-key': spec.key,
      placeholder: spec.defaultValue,
      title: i('settings.hotkeyRecordTip'),
    }) as HTMLInputElement
    input.value = getSettingsValue<string>(spec.key) || spec.defaultValue

    input.addEventListener('keydown', async (event: KeyboardEvent) => {
      // 允许 Backspace/Delete 清空，Tab 切焦点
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
      flashSaved(`${i('settings.customSaved')}: ${recorded}`)
    })

    input.addEventListener('change', async () => {
      const val = input.value.trim()
      await saveSettingsValues({ [spec.key]: val })
      flashSaved(i('settings.customSaved'))
    })
  }

  addElement(group, 'div', {
    class: 'utags_cs_hint',
    textContent: i('settings.hotkeyRecordTip'),
  })

  // 将提示移到组尾，放在 externalLink 组之前
  group.append(statusText)
  const externalLinkEl = settingsMainView.querySelector('.bes_external_link')
  const externalLinkGroup = externalLinkEl?.closest('.option_groups')
  if (externalLinkGroup && externalLinkGroup.parentElement === settingsMainView) {
    externalLinkGroup.before(group)
  } else {
    const footer = settingsMainView.querySelector('footer')
    if (footer) {
      footer.before(group)
    } else {
      settingsMainView.append(group)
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
