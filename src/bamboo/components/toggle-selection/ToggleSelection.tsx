'use client'

import { Description, Label, Radio, RadioGroup } from '@headlessui/react'
import clsx from 'clsx'
import type { IconComponent } from '../../types/icon'

export type ToggleSelectionOption<T extends string = string> = {
  value: T
  /** Not a text property in Figma yet. */
  label: string
  /** Figma: Icon left + Icon. Either both options have an icon or neither. */
  icon?: IconComponent
}

export type ToggleSelectionProps<T extends string = string> = {
  /** Figma: label. The question, e.g. "Gebäudetyp". */
  label: string
  /** Exactly two opposite values, e.g. "An"/"Aus", "Ja"/"Nein", "Neubau"/"Bestand". */
  options: [ToggleSelectionOption<T>, ToggleSelectionOption<T>]
  /** Selected value. Exactly one option is always selected. */
  value?: T
  defaultValue?: T
  onChange?: (value: T) => void
  /** Figma: Show helper text. Only when the choice would be misunderstood without it; max. 2 sentences. */
  helperText?: string
  /** Form field name for native form submission. */
  name?: string
  className?: string
}

/**
 * Lets the user choose between two opposite values of a form field – also a single on/off setting on its own in a form.
 * Takes the full width of the form column; both options are equally wide. No disabled state.
 * Equal alternatives or 3–4 options → Segmented selection. Outside a form → Toggle.
 */
export function ToggleSelection<T extends string = string>({
  label,
  options,
  value,
  defaultValue,
  onChange,
  helperText,
  name,
  className,
}: ToggleSelectionProps<T>) {
  const showIcons = options.every((option) => option.icon)

  return (
    <RadioGroup
      value={value}
      defaultValue={defaultValue ?? (value === undefined ? options[0].value : undefined)}
      onChange={onChange}
      name={name}
      className={clsx('flex w-full flex-col gap-control-gap-md', className)}
    >
      <div className="flex flex-col">
        <Label className="typo-control-label text-fg-default">{label}</Label>
        <div className="flex w-full rounded-full border border-line-strong bg-surface">
          {options.map((option) => {
            const Icon = option.icon
            return (
              <Radio
                key={option.value}
                value={option.value}
                className={clsx(
                  'flex h-control-height-md min-w-0 flex-1 cursor-pointer items-center justify-center gap-control-gap-md rounded-full px-control-padding-x-md',
                  'typo-control-button-md text-fg-subtle',
                  'outline-none data-focus:outline-solid data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-line-brand',
                  'data-hover:not-data-checked:bg-overlay-hover data-checked:bg-brand data-checked:text-fg-inverse',
                )}
              >
                {showIcons && Icon && <Icon aria-hidden="true" className="size-icon-size-sm shrink-0" />}
                <span className="truncate">{option.label}</span>
              </Radio>
            )
          })}
        </div>
      </div>
      {helperText && <Description className="typo-body-sm text-fg-subtle">{helperText}</Description>}
    </RadioGroup>
  )
}
