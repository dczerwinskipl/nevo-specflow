import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import type { AppLocale } from '../../../i18n';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { SettingFilesProvider } from '../parts/SettingOrigin';
import { GitHosting } from './GitHosting';
import { hostingStates, type HostingState } from './gitHosting.stories-support';

const files = { project: '.nevo/config.yaml', local: '.nevo/local/config.yaml' };

function Hosting({ states, locale }: { states: readonly HostingState[]; locale: AppLocale }) {
  return (
    <StoryLocalization locale={locale}>
      <SettingFilesProvider value={files}>
        <div className="grid gap-x-10 bg-surface-page px-4 pb-6 lg:grid-cols-2">
          {states.map((state) => (
            <div key={state} data-state={state} className="@container/settings min-w-0">
              <GitHosting hosting={hostingStates[state]} files={files} />
            </div>
          ))}
        </div>
      </SettingFilesProvider>
    </StoryLocalization>
  );
}

const meta = {
  title: 'SpecFlow/Settings/Git hosting',
  component: Hosting,
  parameters: { layout: 'fullscreen' },
  args: { states: Object.keys(hostingStates) as HostingState[], locale: 'pl' },
} satisfies Meta<typeof Hosting>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every state of the host; without a remote the section is left out. */
export const States: Story = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
};

export const StatesInEnglish: Story = { args: { locale: 'en' } };

/** What to add to have an own server read stands under the level of the project. */
export const UnknownServerOpen: Story = {
  tags: ['contract'],
  args: { states: ['unknown'], locale: 'en' },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Provider, source: SpecFlow' }));
    const levels = within(canvasElement.ownerDocument.body);
    // The popover fades in.
    await waitFor(() => expect(levels.getByText('Add to .nevo/config.yaml:')).toBeVisible());
  },
};

export const SignedOutOpen: Story = {
  args: { states: ['signed-out'], locale: 'en' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Sign-in, source: SpecFlow' }));
  },
};
