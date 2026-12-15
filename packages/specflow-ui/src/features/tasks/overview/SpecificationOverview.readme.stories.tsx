import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { RoutedSpecificationApp } from './ControlCenterApp.stories-support';
import {
  readmeOverviewSource,
  type ReadmeOverviewStage,
} from './specificationOverview.readme.stories-support';

/*
 * The README captures of the single sign-on Specification Overview (the real routed screen over
 * the control-center fixture, told as the README's one story). Capture-only: the Overview's
 * behaviour is covered by the control-center and Now active works stories.
 */
function ReadmeOverview({
  stage,
  uncommitted = false,
}: {
  readonly stage: ReadmeOverviewStage;
  /** The owner's edits not committed yet (the Repository block offers Commit). */
  readonly uncommitted?: boolean;
}) {
  const source = useMemo(() => readmeOverviewSource(stage, uncommitted), [stage, uncommitted]);

  return <RoutedSpecificationApp source={source} page="overview" />;
}

const meta = {
  title: 'SpecFlow/Screens/Specification control center',
  component: ReadmeOverview,
  tags: ['capture'],
  parameters: { layout: 'fullscreen' },
  args: { stage: 'agent' },
} satisfies Meta<typeof ReadmeOverview>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The README hero: Claude runs attempt 2 of the session cookie Task. */
export const ReadmeAgentWorking: Story = {};

/** Review asked for changes; attempt 2 waits to start. */
export const ReadmeRework: Story = { args: { stage: 'rework' } };

/** The same moment with the owner's edits uncommitted (the Commit panel opens from here). */
export const ReadmeUncommitted: Story = { args: { stage: 'rework', uncommitted: true } };
