import type { Meta, StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';
import { ManagedSession } from './ManagedSession';
import { fixtureSessionId } from './managedSession.stories-support';
import {
  Environment,
  NARROW_VIEWPORT,
  WIDE_VIEWPORT,
} from './managedSession.storyHelpers.stories-support';
import {
  attemptContext,
  attemptWorkingApi,
  repositoryReadApi,
  repositoryReadContext,
} from './managedSession.readme.stories-support';

/**
 * The README captures of the Session screen, in English and in the README's single sign-on
 * example: a Specification-level conversation that reads the repository (desktop and phone), and
 * the second Implementation attempt while its agent works, with the owner's message Delivered.
 * Capture-only (no assertions): the behaviour is covered by the transcript and attempt-message
 * contract stories.
 */
const meta = {
  title: 'SpecFlow/Screens/Managed Session',
  component: ManagedSession,
  tags: ['capture'],
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <Environment locale="en">
        <Story />
      </Environment>
    ),
  ],
  args: {
    sessionId: fixtureSessionId,
    owner: 'readme-capture',
    api: repositoryReadApi(),
    sessionContext: repositoryReadContext(),
    onOpenSpecification: fn(),
    onOpenDocuments: fn(),
    onReviewChanges: fn(),
  },
} satisfies Meta<typeof ManagedSession>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Claude reads the callback handler for the Specification and explains what it found. */
export const ReadmeRepositoryRead: Story = { globals: WIDE_VIEWPORT };

/** The same Session on a phone (its Context and Work history open from the header menu). */
export const ReadmeRepositoryReadPhone: Story = { globals: NARROW_VIEWPORT };

/** Attempt 2 of Implementation while the agent works; the owner's message reads Delivered. */
export const ReadmeAgentWorking: Story = {
  args: {
    owner: 'readme-capture-attempt',
    api: attemptWorkingApi(),
    sessionContext: attemptContext(),
  },
  globals: WIDE_VIEWPORT,
};
