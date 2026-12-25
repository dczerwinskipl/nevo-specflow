import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';
import { settingsSetups } from './settings.stories-support';
import { SettingsApplication } from './SettingsApplication.stories-support';

const meta = {
  title: 'SpecFlow/Screens/Settings',
  component: SettingsApplication,
  parameters: { layout: 'fullscreen' },
  args: {
    path: '/settings/general',
    setup: 'repository',
    read: 'answered',
    agents: 'ready',
    fromSpecification: false,
    locale: 'pl',
  },
  argTypes: {
    path: { control: 'text' },
    setup: { control: 'select', options: Object.keys(settingsSetups) },
    read: {
      control: 'inline-radio',
      options: ['answered', 'loading', 'failed', 'stale', 'forbidden'],
    },
    agents: {
      control: 'inline-radio',
      options: ['ready', 'unavailable', 'held', 'checking', 'failed'],
    },
    fromSpecification: { control: 'boolean' },
    locale: { control: 'inline-radio', options: ['pl', 'en'] },
  },
  // A place, a setup or an answer is chosen when the application starts.
  render: (args) => <SettingsApplication key={JSON.stringify(args)} {...args} />,
} satisfies Meta<typeof SettingsApplication>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

const visual = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
} satisfies Partial<Story>;

/** The steps of a workflow in order, each with the role that does it. */
export const Workflow: Story = { ...visual, args: { path: '/settings/workflows' } };

/** Values from the project, from the host over the project's, and long ones. */
export const GitOnSharedServer: Story = {
  ...visual,
  args: { path: '/settings/git', setup: 'full' },
};

/** Search by meaning with every optional setting, and a second model without its key. */
export const DocumentationWithSearchByMeaning: Story = {
  ...visual,
  args: { path: '/settings/documentation', setup: 'full', locale: 'en' },
};

/** Nothing is set: defaults, "Not set" and what that means. */
export const MinimalProject: Story = {
  ...visual,
  args: { path: '/settings/git', setup: 'minimal' },
};

export const AgentSignedOut: Story = {
  ...visual,
  args: { path: '/settings/agents/claude', agents: 'unavailable' },
};

/** A program its own limit stopped is not ready, though it is installed and signed in. */
export const AgentHeldByItsLimit: Story = {
  tags: ['contract'],
  args: { path: '/settings/agents/claude', agents: 'held', locale: 'en' },
  play: async ({ canvas }) => {
    // In the list and at the title, both with the time; the other two agents are ready.
    await waitFor(() => expect(canvas.getAllByText('Start blocked by limit')).toHaveLength(2));
    await expect(canvas.getAllByText(/^Limit resets /)).toHaveLength(2);
    await expect(canvas.getAllByText('Ready to work')).toHaveLength(2);
  },
};

/** Its own effort, model and tools for an agent; every step starts a new conversation. */
export const AgentRole: Story = {
  ...visual,
  args: { path: '/settings/agent-roles/implementer', setup: 'full', locale: 'en' },
};

/** Reached from the Documents of a Specification: it stays in the navigation. */
export const FromSpecification: Story = {
  ...visual,
  args: { path: '/settings/sign-in', setup: 'full', fromSpecification: true },
};

/** One file cannot be read, another works with a note, and the file of a role has an error. */
export const DefinitionProblems: Story = {
  ...visual,
  args: { path: '/settings/workflows/task-standard', setup: 'faulty' },
};

/** An address with credentials in the project's file, which the Runtime hides. */
export const HiddenAddress: Story = {
  ...visual,
  args: { path: '/settings/documentation', setup: 'hidden-addresses' },
};

export const InvalidGitSettings: Story = {
  ...visual,
  args: { path: '/settings/git', setup: 'faulty' },
};

/** A worktrees folder inside the repository is not used: said in its place, with what to do. */
export const RefusedWorktreesFolder: Story = {
  ...visual,
  args: { path: '/settings/git', setup: 'refused-worktrees-folder' },
};

export const MissingDocumentationFolder: Story = {
  ...visual,
  args: { path: '/settings/documentation', setup: 'missing-docs-folder' },
};

export const Loading: Story = {
  ...visual,
  args: { path: '/settings/specification-types', read: 'loading' },
};

export const ReadFailed: Story = { ...visual, args: { read: 'failed' } };

/** The last answer stays, with why it may be old. */
export const RefreshFailed: Story = { ...visual, args: { read: 'stale' } };

export const Forbidden: Story = { ...visual, args: { read: 'forbidden' } };

/** Narrow: the list is a page of its own; Back returns to it from an entry. */
export const NarrowListAndBack: Story = {
  tags: ['contract'],
  args: { path: '/settings/document-types', locale: 'en' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('link', { name: /^Decisions/ }));
    await canvas.findByRole('heading', { level: 1, name: 'Decisions' });
    await userEvent.click(canvas.getByRole('button', { name: /Document types/ }));
    await waitFor(() =>
      expect(canvas.getByRole('heading', { level: 1, name: 'Document types' })).toBeVisible(),
    );
  },
};
