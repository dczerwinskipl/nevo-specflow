import type { Meta, StoryObj } from '@storybook/react-vite';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, waitFor, within } from 'storybook/test';
import { NotificationProvider } from '../../../../../shared/notifications/notifications';
import { StoryLocalization } from '../../../../../i18n/StoryLocalization';
import { settleViewport } from '../../../../../test-support/viewportSettle.stories-support';
import { fixtureSessionId } from '../../managedSession.stories-support';
import { NARROW_VIEWPORT, WIDE_VIEWPORT } from '../../managedSession.storyHelpers.stories-support';
import { SessionArtifactsProvider } from '../sessionArtifacts';
import { ArtifactPage } from './ArtifactPage';
import { htmlFixtures, htmlSessionApi, htmlSnapshot } from './htmlArtifacts.stories-support';

const { picker, rooms } = htmlFixtures;
const client = new QueryClient();

/** A version at its own address: the full preview as a page, without the application around it. */
const meta = {
  title: 'SpecFlow/Screens/Managed Session/Artifact Page',
  component: ArtifactPage,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <StoryLocalization locale="pl">
        <QueryClientProvider client={client}>
          <NotificationProvider>
            <SessionArtifactsProvider
              sessionId={fixtureSessionId}
              owner="artifact-page-story"
              api={htmlSessionApi(htmlSnapshot([])).artifacts}
              ready
            >
              <Story />
            </SessionArtifactsProvider>
          </NotificationProvider>
        </QueryClientProvider>
      </StoryLocalization>
    ),
  ],
  args: {
    artifactId: picker.artifact.artifactId,
    version: 1,
    onVersion: () => undefined,
    onShowInConversation: () => undefined,
  },
} satisfies Meta<typeof ArtifactPage>;
export default meta;
type Story = StoryObj<typeof meta>;

const shown = (canvasElement: HTMLElement) =>
  waitFor(async () => {
    await expect(canvasElement.querySelector('iframe')).toBeVisible();
    await expect(
      getComputedStyle(canvasElement.querySelector('iframe')!.parentElement!).opacity,
    ).toBe('1');
  });

export const Desktop: Story = {
  globals: WIDE_VIEWPORT,
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    await settleViewport();
    await shown(canvasElement);
    await expect(within(canvasElement).getByRole('heading', { level: 1 })).toHaveTextContent(
      'Wybór godziny',
    );
    await expect(document.title).toBe('Wybór godziny');
  },
};

export const Phone: Story = {
  globals: NARROW_VIEWPORT,
  tags: ['contract'],
  args: { artifactId: rooms.artifact.artifactId },
  play: async ({ canvasElement }) => {
    await settleViewport(390, 844);
    await shown(canvasElement);
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  },
};
