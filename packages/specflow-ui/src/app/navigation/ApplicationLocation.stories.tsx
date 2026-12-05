import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, waitFor } from 'storybook/test';
import { TestServicesRouterContext } from '../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowAppServices } from '../../services';
import { specificationsTarget } from './backParent';
import { FlowBack } from './ApplicationLocation';

const onBack = fn();
const services = createSpecFlowAppServices();

function Example() {
  return (
    <TestServicesRouterContext services={services}>
      <div className="grid justify-items-start gap-4 p-4">
        <FlowBack label="Back to specifications" link={specificationsTarget('current')} />
        <FlowBack label="Back to ways to start" onBack={onBack} />
        <FlowBack label="Back unavailable" onBack={onBack} disabled />
      </div>
    </TestServicesRouterContext>
  );
}

const meta = {
  title: 'SpecFlow/Components/Flow Back',
  component: Example,
  beforeEach: () => onBack.mockClear(),
} satisfies Meta<typeof Example>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const LinkAndButtonStates: Story = {
  tags: ['contract'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { userEvent: native } = await import('vitest/browser');
    const link = canvas.getByRole('link', { name: 'Back to specifications' });
    const button = canvas.getByRole('button', { name: 'Back to ways to start' });
    const disabled = canvas.getByRole('button', { name: 'Back unavailable' });
    const normal = getComputedStyle(link).color;
    await expect(getComputedStyle(button).color).toBe(normal);

    for (const control of [link, button]) {
      await native.hover(control);
      await waitFor(async () => {
        await expect(getComputedStyle(control).color).not.toBe(normal);
        await expect(getComputedStyle(control).textDecorationLine).toContain('underline');
      });
      await native.pointer({ target: control, keys: '[MouseLeft>]' });
      await waitFor(async () => {
        await expect(control.matches(':active')).toBe(true);
        await expect(getComputedStyle(control).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
      });
      // Releasing outside the control inspects the pressed state without navigating.
      await native.pointer({ target: canvasElement, keys: '[/MouseLeft]' });
      await native.unhover(control);
      await native.keyboard('{Tab}');
      control.focus();
      await expect(control).toHaveFocus();
      await expect(control.matches(':focus-visible')).toBe(true);
      await expect(getComputedStyle(control).outlineStyle).toBe('solid');
      await expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      control.blur();
    }

    await expect(disabled).toBeDisabled();
    await expect(getComputedStyle(disabled).pointerEvents).toBe('none');
    await expect(onBack).not.toHaveBeenCalled();
    await userEvent.click(button);
    await expect(onBack).toHaveBeenCalledOnce();
  },
};
