import { useId } from 'react';

import { MenuLabel, MenuRadioGroup, MenuRadioItem } from './Menu';

export interface MenuChoiceOption<Value extends string = string> {
  readonly value: Value;
  readonly label: string;
}

export interface MenuChoiceGroupProps<Value extends string> {
  /** The visible heading, which also names the group. */
  readonly label: string;
  readonly options: readonly MenuChoiceOption<Value>[];
  readonly value: Value;
  readonly onValueChange: (value: Value) => void;
}

/** One setting chosen in a menu, under its heading. Internal: products use the settings built on it. */
export function MenuChoiceGroup<Value extends string>({
  label,
  options,
  value,
  onValueChange,
}: MenuChoiceGroupProps<Value>) {
  const labelId = useId();

  return (
    <>
      <MenuLabel id={labelId}>{label}</MenuLabel>
      <MenuRadioGroup
        aria-labelledby={labelId}
        value={value}
        onValueChange={(next) => {
          const option = options.find((candidate) => candidate.value === next);
          if (option) {
            onValueChange(option.value);
          }
        }}
      >
        {options.map((option) => (
          <MenuRadioItem key={option.value} value={option.value}>
            {option.label}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </>
  );
}
