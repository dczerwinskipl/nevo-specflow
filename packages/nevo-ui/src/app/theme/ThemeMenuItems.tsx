import { MenuChoiceGroup } from '../../components/overlays/Menu/MenuChoiceGroup';
import type { ThemePreference } from '../../design-system/themePreference';
import { useTheme } from './ThemeProvider';

export interface ThemeMenuLabels extends Record<ThemePreference, string> {
  /** Heading of the group. */
  theme: string;
}

const defaultThemeMenuLabels: ThemeMenuLabels = {
  theme: 'Theme',
  light: 'Light',
  dark: 'Dark',
  system: 'System',
};

/** Menu order: the two themes, then System. */
const themePreferences = ['light', 'dark', 'system'] as const satisfies readonly ThemePreference[];

export interface ThemeMenuItemsProps {
  readonly labels?: Partial<ThemeMenuLabels>;
}

/** The theme choice inside a `MenuContent`. It reads and changes the nearest `ThemeProvider`. */
export function ThemeMenuItems({ labels: labelsProp }: ThemeMenuItemsProps) {
  const { preference, setPreference } = useTheme();
  const labels = { ...defaultThemeMenuLabels, ...labelsProp };

  return (
    <MenuChoiceGroup
      label={labels.theme}
      options={themePreferences.map((value) => ({ value, label: labels[value] }))}
      value={preference}
      onValueChange={setPreference}
    />
  );
}
