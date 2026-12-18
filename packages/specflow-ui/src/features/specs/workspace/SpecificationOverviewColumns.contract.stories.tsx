import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from '@nevo/ui';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import type { SpecificationWorkspaceData } from '../read-model/model';
import { SpecificationWorkspace } from './SpecificationWorkspace';
import { createFakeWorkspaceRuntime, WorkspaceProvider } from './WorkspaceContext';
import { WorkView } from './WorkView';

type Case = 'attention-session' | 'attention-only' | 'session-only' | 'neither';

function overviewData(kind: Case, history = true): SpecificationWorkspaceData {
  const base = createSpecificationWorkspaceFixture('no-git', 'SPEC-7');
  const attention = kind === 'attention-session' || kind === 'attention-only';
  const session = kind === 'attention-session' || kind === 'session-only';

  return {
    ...base,
    featureAttention: attention
      ? base.featureAttention
      : {
          tasks: { state: 'available', items: [] },
          sessions: { state: 'available', items: [] },
          git: { state: 'unavailable', reason: 'not_implemented' },
        },
    resumeSession: session ? base.resumeSession : undefined,
    sessions: session ? base.sessions : [],
    activityEvents: history ? base.activityEvents : [],
  };
}

function Providers({ children }: { readonly children: React.ReactNode }) {
  const setup = useMemo(
    () => ({ query: createSpecFlowQueryClient(), services: createSpecFlowAppServices({}) }),
    [],
  );

  return (
    <QueryClientProvider client={setup.query}>
      <TestServicesRouterContext services={setup.services}>
        <StoryLocalization locale="en">
          <UiModulesProvider modules={builtInUiModuleRegistry}>{children}</UiModulesProvider>
        </StoryLocalization>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

interface ColumnsFixtureProps {
  /** The Overview content width in CSS px; the threshold is 1040 (two columns down to 1024). */
  readonly contentWidth: number;
  readonly kind: Case;
}

/** WorkView alone at an exact content width, so the threshold is tested to the pixel. */
function ColumnsFixture({ contentWidth, kind }: ColumnsFixtureProps) {
  return (
    <Providers>
      <WorkspaceProvider runtime={createFakeWorkspaceRuntime()}>
        <div className="p-4" style={{ width: contentWidth + 32 }}>
          <WorkView data={overviewData(kind)} />
        </div>
      </WorkspaceProvider>
    </Providers>
  );
}

const meta = {
  title: 'SpecFlow/Screens/Specification Workspace/Overview columns',
  component: ColumnsFixture,
  tags: ['contract'],
  parameters: { layout: 'fullscreen' },
  args: { contentWidth: 1040, kind: 'attention-session' },
} satisfies Meta<typeof ColumnsFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function settle() {
  for (let frame = 0; frame < 4; frame += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

function overview(canvasElement: HTMLElement) {
  const root = canvasElement.querySelector<HTMLElement>('[data-overview-columns]');
  assert(root, 'WorkView renders its column marker.');

  return root;
}

function top(canvasElement: HTMLElement, selector: string) {
  const heading = canvasElement.querySelector<HTMLElement>(selector);
  assert(heading, `${selector} is rendered.`);

  return heading.closest('section')!.getBoundingClientRect().top;
}

function secondary(canvasElement: HTMLElement) {
  const column = canvasElement.querySelector<HTMLElement>('[data-overview-column="secondary"]');
  assert(column, 'Secondary is rendered.');

  return column;
}

/** The first rendered section of each column starts on the same line. */
function assertColumnsStartTogether(canvasElement: HTMLElement, mainSelector: string) {
  const first = [...secondary(canvasElement).children].find((child) => child.childNodes.length);
  assert(first, 'Secondary has a section.');
  const secondaryTop = first.querySelector('section')!.getBoundingClientRect().top;
  const description = canvasElement.querySelector<HTMLElement>('[data-overview-description]');
  const descriptionContent = description?.firstElementChild as HTMLElement | null;
  const mainTop =
    descriptionContent && descriptionContent.getBoundingClientRect().height > 0
      ? descriptionContent.getBoundingClientRect().top
      : top(canvasElement, mainSelector);
  assert(
    Math.abs(secondaryTop - mainTop) <= 1,
    `Both columns start on one line (Main ${mainTop}, Secondary ${secondaryTop}).`,
  );
}

async function verifyOneColumn(canvasElement: HTMLElement) {
  await settle();
  assert(overview(canvasElement).dataset.overviewColumns === '1', 'Below 1040 px: one column.');
}

async function verifyTwoColumns(canvasElement: HTMLElement) {
  await settle();
  assert(overview(canvasElement).dataset.overviewColumns === '2', 'From 1040 px: two columns.');
}

/** Nothing overflows horizontally: no element is wider than the Overview. */
function assertNoHorizontalOverflow(canvasElement: HTMLElement) {
  const root = overview(canvasElement);
  assert(
    root.scrollWidth <= root.clientWidth + 1,
    `No horizontal overflow (${root.scrollWidth} > ${root.clientWidth}).`,
  );
}

/** Two columns exactly when the measured content is at least 1040 px wide. */
async function verifyColumnsFollowWidth(canvasElement: HTMLElement) {
  await settle();
  const root = overview(canvasElement);
  const width = root
    .querySelector<HTMLElement>('[data-overview-sentinel]')!
    .getBoundingClientRect().width;
  const expected = width >= 1040 ? '2' : '1';
  assert(
    root.dataset.overviewColumns === expected,
    `At ${width} px of content: ${expected} column(s).`,
  );
}

export const OneColumnAt1039: Story = {
  args: { contentWidth: 1039 },
  play: async ({ canvasElement }) => {
    await verifyOneColumn(canvasElement);
    assertNoHorizontalOverflow(canvasElement);
    // One column keeps the order: Main (attention, Sessions, Tasks), then Secondary (Documents).
    assert(
      top(canvasElement, '#resume-heading') < top(canvasElement, '#tasks-summary-heading'),
      'Sessions precede Tasks in one column.',
    );
    assert(
      top(canvasElement, '#tasks-summary-heading') <
        top(canvasElement, '#documents-summary-heading'),
      'Tasks precede Documents in one column.',
    );
  },
};

export const TwoColumnsAt1040: Story = {
  args: { contentWidth: 1040 },
  play: async ({ canvasElement }) => {
    await verifyTwoColumns(canvasElement);
    assertNoHorizontalOverflow(canvasElement);
    const attention = canvasElement.querySelector<HTMLElement>('[data-requires-attention] h2');
    assert(attention, 'Requires attention is shown, an h2 under the page title.');
    const attentionBlock = attention.closest('[class*="col-start-1"]')!;
    const mainBlock = canvasElement.querySelector<HTMLElement>('[data-overview-main]')!;
    // No band: Main's sections follow Requires attention directly, whatever Secondary holds.
    const gap =
      mainBlock.getBoundingClientRect().top - attentionBlock.getBoundingClientRect().bottom;
    assert(gap >= 0 && gap <= 1, `Sessions follow Requires attention directly (${gap}px).`);
    assert(
      top(canvasElement, '#resume-heading') < top(canvasElement, '#tasks-summary-heading'),
      'Sessions precede Tasks in Main.',
    );
    // Secondary is 320 px wide.
    const width = secondary(canvasElement).getBoundingClientRect().width;
    assert(Math.abs(width - 320) <= 1, `Secondary is 320 px wide (${width}).`);
    const description = canvasElement.querySelector<HTMLElement>('[data-overview-description]');
    const mainLeadTop =
      description && description.getBoundingClientRect().height > 0
        ? description.getBoundingClientRect().top
        : attentionBlock.getBoundingClientRect().top;
    assert(
      Math.abs(secondary(canvasElement).getBoundingClientRect().top - mainLeadTop) <= 1,
      'Secondary starts on the line of the first Main block.',
    );
  },
};

export const AttentionOnlyAt1040: Story = {
  args: { contentWidth: 1040, kind: 'attention-only' },
  play: async ({ canvasElement }) => {
    await verifyTwoColumns(canvasElement);
    // Without a Session, Sessions keeps its place in Main (its empty state).
    assert(
      canvasElement.querySelector('[data-overview-main] #resume-heading'),
      'Sessions stay in Main without a Session.',
    );
    assert(
      canvasElement.textContent?.includes('This specification has no sessions yet.'),
      'The empty Sessions section says so.',
    );
  },
};

export const SessionOnlyAt1040: Story = {
  // Without Requires attention (h2) the overview section headings are h3 under the page h1: a known
  // open item (see SpecificationSurface.stories PreparingTasks), not this story's subject.
  parameters: { a11y: { config: { rules: [{ id: 'heading-order', enabled: false }] } } },
  args: { contentWidth: 1040, kind: 'session-only' },
  play: async ({ canvasElement }) => {
    await verifyTwoColumns(canvasElement);
    // Nothing requires attention: Sessions start at the top of Main.
    assertColumnsStartTogether(canvasElement, '#resume-heading');
  },
};

export const NeitherAt1040: Story = {
  // Without Requires attention (h2) the overview section headings are h3 under the page h1: a known
  // open item (see SpecificationSurface.stories PreparingTasks), not this story's subject.
  parameters: { a11y: { config: { rules: [{ id: 'heading-order', enabled: false }] } } },
  args: { contentWidth: 1040, kind: 'neither' },
  play: async ({ canvasElement }) => {
    await verifyTwoColumns(canvasElement);
    assertColumnsStartTogether(canvasElement, '#resume-heading');
  },
};

export const NeitherAt1039: Story = {
  // Without Requires attention (h2) the overview section headings are h3 under the page h1: a known
  // open item (see SpecificationSurface.stories PreparingTasks), not this story's subject.
  parameters: { a11y: { config: { rules: [{ id: 'heading-order', enabled: false }] } } },
  args: { contentWidth: 1039, kind: 'neither' },
  play: async ({ canvasElement }) => verifyOneColumn(canvasElement),
};

const viewports = {
  w1920: { name: '1920', styles: { width: '1920px', height: '1080px' }, type: 'desktop' },
} as const;

/** The composed screen: Activity history decides whether Overview keeps the space. */
function ScreenFixture({ history }: { readonly history: boolean }) {
  return (
    <Providers>
      <div className="h-dvh">
        <AppShell navigation={<div className="p-4">Specification navigation</div>}>
          <SpecificationWorkspace
            specId="SPEC-7"
            data={overviewData('attention-session', history)}
          />
        </AppShell>
      </div>
    </Providers>
  );
}

function historyPanel(canvasElement: HTMLElement) {
  return [...canvasElement.querySelectorAll('h2')].find((heading) =>
    heading.textContent?.includes('Activity history'),
  );
}

/** Empty history at 1920: the Secondary stays closed and Overview uses the space (two columns). */
export const EmptyHistoryLeavesSecondaryClosed: StoryObj<typeof ScreenFixture> = {
  render: (args) => <ScreenFixture {...args} />,
  args: { history: false },
  parameters: { viewport: { options: viewports } },
  globals: { viewport: { value: 'w1920', isRotated: false } },
  play: async ({ canvasElement, canvas, userEvent }) => {
    await settle();
    assert(!historyPanel(canvasElement), 'An empty history does not open the Secondary.');
    await verifyTwoColumns(canvasElement);
    const toggle = await canvas.findByRole('button', { name: 'Activity history' });
    assert(toggle.getAttribute('aria-pressed') === 'false', 'The history control is offered.');

    // Opening it on demand narrows Overview; its columns follow the 1040 px rule.
    await userEvent.click(toggle);
    await settle();
    assert(historyPanel(canvasElement), 'The user can open the empty history.');
    await verifyColumnsFollowWidth(canvasElement);
  },
};

/** History with entries at 1920: the Secondary keeps its quarter; Overview follows the 1040 rule. */
export const HistoryOpensSecondary: StoryObj<typeof ScreenFixture> = {
  render: (args) => <ScreenFixture {...args} />,
  args: { history: true },
  parameters: { viewport: { options: viewports } },
  globals: { viewport: { value: 'w1920', isRotated: false } },
  play: async ({ canvasElement }) => {
    await settle();
    assert(historyPanel(canvasElement), 'History with entries opens the Secondary by default.');
    await verifyColumnsFollowWidth(canvasElement);
  },
};
