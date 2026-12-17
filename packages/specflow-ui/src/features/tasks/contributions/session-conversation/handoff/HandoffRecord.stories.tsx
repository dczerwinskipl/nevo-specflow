import type { Meta, StoryObj } from '@storybook/react-vite';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import { expect, fn, userEvent, within } from 'storybook/test';
import { withLocale } from '../../../../../i18n/StoryLocalization';
import {
  NARROW_VIEWPORT,
  WIDE_VIEWPORT,
} from '../../../../sessions/managed/managedSession.storyHelpers.stories-support';
import { deriveHandoff } from './deriveHandoff';
import { handoffCommitVariants, handoffStates, type HandoffCase } from './handoff.stories-support';
import { HandoffRecord } from './HandoffRecord';

/**
 * The hand-off record of the Session conversation (workflow-execution.md, "The hand-off record", #418): every state of
 * its states table and every commit row variant, each derived from its workflow history facts by
 * `deriveHandoff` and shown in the conversation's bordered entry, in the conversation's column.
 */
function Gallery({ onViewChanges }: { readonly onViewChanges: (sha: string) => void }) {
  const { t } = useTranslation();
  const item = ({ id, name, input }: HandoffCase) => (
    <div key={id} className="grid gap-1.5" data-handoff-state={id}>
      <Typography as="h2" variant="label-sm" className="text-content-muted">
        {id} · {name}
      </Typography>
      {input ? (
        <div className="min-w-0 rounded-composite border border-divider">
          <HandoffRecord
            model={deriveHandoff(t, input)}
            // A Session never holds two records of one attempt; the gallery's are told apart.
            label={`${id} · ${t('workflowExecution.sessionNotice.history.label', {
              step: input.attempt.stepTitle,
              attempt: input.attempt.attempt,
            })}`}
            taskId={input.taskId}
            onOpenSpecification={() => undefined}
            onOpenTask={() => undefined}
            onOpenSession={() => undefined}
            onViewChanges={onViewChanges}
          />
        </div>
      ) : (
        <Typography as="p" variant="body-sm" className="text-content-muted italic">
          (no record)
        </Typography>
      )}
    </div>
  );

  return (
    <div className="h-dvh overflow-y-auto bg-workspace-material">
      <div className="mx-auto grid max-w-[720px] gap-5 px-4 py-6">
        {handoffStates.map(item)}
        <Typography as="h2" variant="title-sm" className="pt-4 text-content-primary">
          Commit row variants
        </Typography>
        {handoffCommitVariants.map(item)}
      </div>
    </div>
  );
}

const meta = {
  title: 'SpecFlow/Workflow/Hand-off record',
  component: Gallery,
  parameters: { layout: 'fullscreen' },
  args: { onViewChanges: fn() },
} satisfies Meta<typeof Gallery>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Every state at 1440, in English; the commit row opens the changes of its full sha. */
export const AllStates: Story = {
  decorators: [withLocale('en')],
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement, args }) => {
    const first = within(canvasElement.querySelector<HTMLElement>('[data-handoff-state="1"]')!);
    await userEvent.click(first.getByRole('button', { name: '37ca67b View changes' }));
    await expect(args.onViewChanges).toHaveBeenCalledWith(
      '37ca67b0e4d1a9c2f8b3e5d7a6c4b2e1f0d9c8a7',
    );
    // 9: proposed, never accepted-looking; 13: never said as ended.
    const waiting = within(canvasElement.querySelector<HTMLElement>('[data-handoff-state="9"]')!);
    await expect(waiting.getByTitle('Implementation · Proposed: Done')).toBeVisible();
    const unlabelled = within(
      canvasElement.querySelector<HTMLElement>('[data-handoff-state="9b"]')!,
    );
    await expect(unlabelled.getByTitle('Implementation · Proposed: done')).toBeVisible();
    const elsewhere = canvasElement.querySelector<HTMLElement>('[data-handoff-state="13"]')!;
    await expect(elsewhere.textContent).not.toMatch(/ended/i);
    await expect(
      within(elsewhere).getByRole('button', { name: /^Goes on in another session Claude/ }),
    ).toBeVisible();
  },
};

/** Every state at 375, in Polish. */
export const AllStatesPhone: Story = {
  decorators: [withLocale('pl')],
  globals: NARROW_VIEWPORT,
};
