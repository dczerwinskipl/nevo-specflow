import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { InteractionPrompt } from './InteractionPrompt';

const meta = {
  title: 'SpecFlow/Sessions/Interaction Permission',
  component: InteractionPrompt,
  tags: ['contract'],
  decorators: [
    (Story) => (
      <StoryLocalization locale="en">
        <Story />
      </StoryLocalization>
    ),
  ],
  args: {
    busy: false,
    onRespond: fn(),
    interaction: {
      interactionId: 'permission-1',
      turnId: 'turn-1',
      workId: 'work-1',
      revision: 1,
      kind: 'permission',
      prompt: 'Allow this command once?',
      actionSummary: 'Run a controlled command',
      action: {
        operation: 'command',
        command: 'echo controlled\necho second line',
        cwd: 'src/tools',
        authority: 'host-execution',
        approval: 'once',
      },
    },
  },
} satisfies Meta<typeof InteractionPrompt>;
export default meta;
type Story = StoryObj<typeof meta>;

export const HostExecution: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/Directory relative to the workspace: src\/tools/)).toBeVisible();
    const command = canvas.getByText(/echo controlled/);
    await expect(command).toHaveTextContent('echo controlled echo second line');
    await expect(command).toHaveStyle({ whiteSpace: 'pre-wrap' });
    await expect(canvas.getByText(/It may change files outside the workspace/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Allow' }));
    await expect(args.onRespond).toHaveBeenCalledWith({ kind: 'permission', decision: 'allow' });
  },
};

/**
 * Dogfood 4b: a question whose options the provider explains. Each explanation sits under its own
 * option, never one run-on block in the prompt.
 */
export const QuestionWithExplainedOptions: Story = {
  args: {
    interaction: {
      interactionId: 'question-1',
      turnId: 'turn-1',
      workId: 'work-2',
      revision: 1,
      kind: 'question',
      header: 'Scope',
      prompt:
        'Which batches should this Specification deliver?\n\nSelect one option or enter your answer.',
      allowText: true,
      maxSelections: 1,
      options: [
        {
          id: '0',
          label: 'All batches A–E (Recommended)',
          description: 'Full convergence: every batch lands in this Specification.',
        },
        {
          id: '1',
          label: 'Default + partial-word fix',
          description: 'Only the default batch and the partial-word fix; the rest stay ideas.',
        },
        { id: '2', label: 'Default only' },
      ],
    },
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const first = canvas.getByRole('radio', { name: 'All batches A–E (Recommended)' });
    await expect(first).toHaveAccessibleDescription(
      'Full convergence: every batch lands in this Specification.',
    );
    // One row per option, the explanation belongs to its own option.
    const radios = canvas.getAllByRole('radio');
    await expect(radios).toHaveLength(3);
    await expect(radios[1]).toHaveAccessibleName('Default + partial-word fix');
    await expect(radios[1]).toHaveAccessibleDescription(
      'Only the default batch and the partial-word fix; the rest stay ideas.',
    );
    await expect(canvas.queryByText(/All batches A–E \(Recommended\): Full/)).toBeNull();
    await userEvent.click(canvas.getByRole('radio', { name: 'Default only' }));
    await expect(args.onRespond).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole('button', { name: 'Send answer' }));
    await expect(args.onRespond).toHaveBeenCalledWith({
      kind: 'question',
      answer: { optionIds: ['2'] },
    });
  },
};
