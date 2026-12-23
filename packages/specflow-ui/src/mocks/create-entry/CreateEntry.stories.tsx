import type { Meta, StoryObj } from '@storybook/react-vite';
import { providerLimitsScenario } from '../../features/sessions/limits/providerLimits.stories-support';
import { CreateStartFixture } from '../../features/specs/creation/start/createStart.stories-support';
import { startWayKey } from '../../features/specs/creation/start/useStartWay';
import { withLocale } from '../../i18n/StoryLocalization';
import { CreateEntryMock } from './CreateEntryMock.stories-support';

/**
 * The first visit to Create, for the owner's comparison: the form at once (what the product does)
 * or a screen with two tiles before it. Every later visit is the same in both.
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
  beforeEach: () => {
    sessionStorage.clear();
    localStorage.removeItem(startWayKey);
  },
} satisfies Meta<typeof CreateEntryMock>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FirstVisitWithoutAScreen: Story = { args: { firstVisitScreen: false } };

export const FirstVisitWithAScreen: Story = { args: { firstVisitScreen: true } };
