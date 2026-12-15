import type { Meta, StoryObj } from '@storybook/react-vite';

import { Button } from '../components/actions/Button';
import { TextInput } from '../components/forms/TextInput';
import { AppBackground, WorkspaceSurface } from '../components/foundations/Environment';
import { Typography } from '../components/foundations/Typography';
import { NavigationRow } from '../components/navigation/SideNavigation/NavigationRow';
import { themeNames, type ThemeName } from './themes';

const meta = {
  title: 'Nevo UI/Foundations/Themes',
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const swatches = [
  'canvas',
  'workspace-material',
  'surface-raised',
  'action-primary',
  'surface-primary',
  'content-primary',
  'content-secondary',
  'content-muted',
  'content-link',
  'action-danger',
  'status-success',
  'status-attention',
] as const;

const materials = [
  ['material-frosted', 'Frosted · menus'],
  ['material-dense', 'Dense · dialogs'],
  ['material-inspector', 'Inspector · drawers'],
] as const;

function ThemeColumn({ theme }: { theme: ThemeName }) {
  return (
    // A nested scope: each column sets its own theme, whatever the page theme is.
    <AppBackground data-nevo-theme={theme} className="flex flex-col gap-4 p-5 text-content-primary">
      <Typography as="h2" variant="title-sm">
        {theme === 'dark' ? 'Dark' : 'Light'}
      </Typography>
      <div className="grid grid-cols-4 gap-2">
        {swatches.map((role) => (
          <div key={role} className="grid gap-1">
            <span
              className="h-8 rounded-control border border-border-default"
              style={{ background: `var(--color-${role})` }}
            />
            <Typography className="text-content-muted" variant="body-sm">
              {role}
            </Typography>
          </div>
        ))}
      </div>
      <WorkspaceSurface className="grid gap-4 rounded-surface border border-workspace-edge p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="secondary" disabled>
            Disabled
          </Button>
          <Button variant="secondary" className="workspace-floating-pill">
            Floating pill
          </Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <TextInput aria-label="Recessed field" placeholder="Recessed field" />
          <TextInput aria-label="Disabled field" placeholder="Disabled field" disabled />
        </div>
        <ul className="m-0 grid w-60 gap-1 p-0">
          <NavigationRow
            active
            label="Active row"
            selectionTreatment="surface"
            renderLink={(children, className) => (
              <a href="#active" className={className}>
                {children}
              </a>
            )}
          />
          <NavigationRow
            label="Row"
            renderLink={(children, className) => (
              <a href="#row" className={className}>
                {children}
              </a>
            )}
          />
        </ul>
        <div className="grid gap-3 sm:grid-cols-3">
          {materials.map(([material, label]) => (
            <div
              key={material}
              className={`${material} rounded-composite border border-border-default p-3`}
            >
              <Typography variant="label-sm">{label}</Typography>
              <Typography className="text-content-secondary" variant="body-sm">
                Secondary text
              </Typography>
              <Typography className="text-content-muted" variant="body-sm">
                Muted text
              </Typography>
            </div>
          ))}
        </div>
      </WorkspaceSurface>
    </AppBackground>
  );
}

/** Both themes side by side as nested scopes: palette, materials, control depth, active row. */
export const Matrix: Story = {
  tags: ['visual', '!autodocs'],
  // The columns set their own theme, so the dark page mode covers both. Parameters deep-merge, so
  // the global light mode is switched off explicitly.
  parameters: {
    chromatic: { disableSnapshot: false, modes: { light: { disable: true } } },
  },
  render: () => (
    <div className="grid min-h-screen lg:grid-cols-2">
      {themeNames.map((theme) => (
        <ThemeColumn key={theme} theme={theme} />
      ))}
    </div>
  ),
};
