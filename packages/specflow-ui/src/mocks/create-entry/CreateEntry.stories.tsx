import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { providerLimitsScenario } from '../../features/sessions/limits/providerLimits.stories-support';
import { CreateStartFixture } from '../../features/specs/creation/start/createStart.stories-support';
import { withLocale } from '../../i18n/StoryLocalization';
import { CreateEntryMock } from './CreateEntryMock.stories-support';

/**
 * Prototypes of the entry to Create, for the owner's choice (A, B or C). Everything below the entry
 * is the production form, so switching, typing and Back behave as they would in the product.
 */
const meta = {
  title: 'SpecFlow/Mocks/Create entry',
  component: CreateEntryMock,
  decorators: [
    (Story) => (
      <CreateStartFixture limits={providerLimitsScenario('typical')}>
        <Story />
      </CreateStartFixture>
    ),
    withLocale('pl'),
  ],
  parameters: { layout: 'fullscreen' },
  beforeEach: () => sessionStorage.clear(),
} satisfies Meta<typeof CreateEntryMock>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A: a separate start screen, then the form. */
export const ASeparateScreen: Story = { args: { variant: 'separate' } };

/** B: one screen, the way to start is its first decision. */
export const BInlineChoice: Story = { args: { variant: 'inline' } };

/** C, the first visit: the tiles. */
export const CHybridFirstVisit: Story = { args: { variant: 'hybrid' } };

/** C, every later visit: the form with the last way and a switch; the entries survive the switch. */
export const CHybridLaterVisit: Story = {
  args: { variant: 'hybrid', remembered: 'agent' },
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    const name = await canvas.findByRole('textbox', { name: 'Nazwa specyfikacji' });
    await canvas.findByRole('heading', { name: 'Agent' });
    await userEvent.type(name, 'Limity');
    await userEvent.click(canvas.getByRole('radio', { name: 'Ręcznie' }));
    await expect(canvas.queryByRole('heading', { name: 'Agent' })).toBeNull();
    await userEvent.click(canvas.getByRole('radio', { name: 'Z agentem' }));
    await expect(await canvas.findByRole('heading', { name: 'Agent' })).toBeVisible();
    await expect(name).toHaveValue('Limity');
  },
};
