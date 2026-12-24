import { Button } from '../../actions/Button';
import { Menu, MenuContent, MenuTrigger } from '../../overlays/Menu';
import { MenuChoiceGroup } from '../../overlays/Menu/MenuChoiceGroup';

export interface LanguageOption<Language extends string = string> {
  readonly value: Language;
  /** The language's own name, for example "Polski". */
  readonly label: string;
}

export interface LanguageMenuLabels {
  /** Heading of the group and name of the menu. */
  language: string;
  /** Describes the button, which shows only the chosen language. */
  changeLanguage: string;
}

const defaultLanguageMenuLabels: LanguageMenuLabels = {
  language: 'Language',
  changeLanguage: 'Change language',
};

export interface LanguageMenuItemsProps<Language extends string> {
  readonly languages: readonly LanguageOption<Language>[];
  readonly value: Language;
  readonly onValueChange: (value: Language) => void;
  readonly labels?: Partial<Pick<LanguageMenuLabels, 'language'>>;
}

export interface LanguageMenuProps<Language extends string> extends Omit<
  LanguageMenuItemsProps<Language>,
  'labels'
> {
  readonly labels?: Partial<LanguageMenuLabels>;
}

/** The language choice inside a `MenuContent`, for example in an `AccountMenu`. */
export function LanguageMenuItems<Language extends string>({
  languages,
  value,
  onValueChange,
  labels,
}: LanguageMenuItemsProps<Language>) {
  return (
    <MenuChoiceGroup
      label={labels?.language ?? defaultLanguageMenuLabels.language}
      options={languages}
      value={value}
      onValueChange={onValueChange}
    />
  );
}

/** A button with the chosen language and its menu, for pages without navigation. */
export function LanguageMenu<Language extends string>({
  labels: labelsProp,
  ...choice
}: LanguageMenuProps<Language>) {
  const labels = { ...defaultLanguageMenuLabels, ...labelsProp };

  return (
    <Menu>
      <MenuTrigger asChild>
        <Button
          aria-description={labels.changeLanguage}
          size="sm"
          trailingIcon="chevron-down"
          variant="ghost"
        >
          {choice.languages.find((language) => language.value === choice.value)?.label ??
            choice.value}
        </Button>
      </MenuTrigger>
      <MenuContent align="end" aria-label={labels.language}>
        <LanguageMenuItems {...choice} labels={labels} />
      </MenuContent>
    </Menu>
  );
}
