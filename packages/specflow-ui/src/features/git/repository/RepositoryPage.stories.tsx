import type { Meta, StoryObj } from '@storybook/react-vite';
import { pageStates } from './pageStates.stories-support';
import { RepositoryPageStory } from './RepositoryPage.stories-support';

/** The Repository page of a Specification: where its changes are, what waits, and what they are. */
const meta = {
  title: 'SpecFlow/Git/Repository page',
  component: RepositoryPageStory,
  parameters: { layout: 'fullscreen' },
  args: { state: 'everything', search: '', locale: 'pl' },
  argTypes: {
    state: { control: 'select', options: Object.keys(pageStates) },
    search: { control: 'text' },
    locale: { control: 'inline-radio', options: ['pl', 'en'] },
  },
  // The state is chosen when the application starts.
  render: (args) => <RepositoryPageStory key={JSON.stringify(args)} {...args} />,
} satisfies Meta<typeof RepositoryPageStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const visual = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
} satisfies Partial<Story>;
const phone = { viewport: { value: 'mobile1', isRotated: false } };

export const Everything: Story = visual;
export const EverythingOnPhone: Story = { ...visual, globals: phone };
