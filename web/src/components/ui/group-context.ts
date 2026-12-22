import type { Ref } from 'vue'

/** BaseRadioGroup 注入给 BaseRadio 的上下文。 */
export interface BaseRadioContext {
  model: Ref<string | number | undefined>
  name: Ref<string | undefined>
  disabled: Ref<boolean | undefined>
}

/** BaseCheckboxGroup 注入给 BaseCheckbox 的上下文。 */
export interface BaseCheckboxGroupContext<T extends string | number = string | number> {
  model: Ref<T[] | undefined>
  toggle: (value: T, checked: boolean) => void
}
