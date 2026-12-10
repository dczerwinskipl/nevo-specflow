import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { SegmentedControl } from './SegmentedControl';

const meta = {
  title: 'Nevo UI/Forms/SegmentedControl',
  tags: ['contract', '!autodocs'],
  parameters: { controls: { disable: true }, layout: 'centered' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

export const KeyboardNavigationContract: Story = {
  render: () => (
    <SegmentedControl aria-label="View mode" className="w-96" defaultValue="preview">
      <SegmentedControl.Item value="preview">Preview</SegmentedControl.Item>
      <SegmentedControl.Item disabled value="unavailable">
        Unavailable
      </SegmentedControl.Item>
      <SegmentedControl.Item value="code">Code</SegmentedControl.Item>
    </SegmentedControl>
  ),
  play: async ({ canvas, userEvent }) => {
    const items = canvas.getAllByRole('radio');
    const [preview, unavailable, code] = items;
    assert(preview && unavailable && code, 'The fixture should render all segmented items.');

    assert(preview.tabIndex === 0, 'The selected enabled item should be tabbable.');
    assert(
      unavailable.tabIndex === -1,
      'Unavailable items should not participate in roving focus.',
    );

    preview.focus();
    await userEvent.keyboard('{ArrowRight}');
    assert(document.activeElement === code, 'ArrowRight should skip unavailable items.');
    assert(
      code.getAttribute('aria-checked') === 'true',
      'ArrowRight should select the focused item.',
    );

    await userEvent.keyboard('{ArrowDown}');
    assert(document.activeElement === preview, 'ArrowDown should wrap to the next enabled item.');
    await userEvent.keyboard('{End}');
    assert(document.activeElement === code, 'End should focus the last enabled item.');
    await userEvent.keyboard('{Home}');
    assert(document.activeElement === preview, 'Home should focus the first enabled item.');
    await userEvent.keyboard('{ArrowUp}');
    assert(document.activeElement === code, 'ArrowUp should wrap to the previous enabled item.');
  },
};

function FitResizeFixture() {
  const [width, setWidth] = useState(360);

  return (
    <div className="grid gap-3">
      <div className="flex gap-2">
        <button type="button" onClick={() => setWidth(220)}>
          Narrow
        </button>
        <button type="button" onClick={() => setWidth(360)}>
          Wide
        </button>
      </div>
      <div data-testid="frame" style={{ width }}>
        <SegmentedControl aria-label="Show notes" defaultValue="open" layout="fit">
          <SegmentedControl.Item value="open">Open 5</SegmentedControl.Item>
          <SegmentedControl.Item value="done">Done 2</SegmentedControl.Item>
          <SegmentedControl.Item value="rejected">Rejected 1</SegmentedControl.Item>
          <SegmentedControl.Item value="all">All 8</SegmentedControl.Item>
        </SegmentedControl>
      </div>
    </div>
  );
}

const nextFrames = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/**
 * `layout="fit"` while mounted: narrowing crosses into two columns, widening back into one row,
 * each exactly once (no oscillation), and the arrow keys keep the one linear order in both.
 */
export const FitResizeAndKeyboardContract: Story = {
  render: () => <FitResizeFixture />,
  play: async ({ canvas, userEvent }) => {
    const group = canvas.getByRole('radiogroup');
    const layouts: string[] = [];
    const observer = new MutationObserver(() =>
      layouts.push(group.dataset.segmentedControlLayout ?? ''),
    );
    observer.observe(group, { attributeFilter: ['data-segmented-control-layout'] });
    await nextFrames();
    assert(group.dataset.segmentedControlLayout === 'row', 'A wide control should be one row.');

    const [open, done, rejected, all] = canvas.getAllByRole('radio');
    assert(open && done && rejected && all, 'The fixture should render four items.');
    open.focus();
    await userEvent.keyboard('{ArrowRight}');
    assert(document.activeElement === done, 'ArrowRight should move to the next item in a row.');

    await userEvent.click(canvas.getByRole('button', { name: 'Narrow' }));
    await nextFrames();
    await nextFrames();
    assert(
      group.dataset.segmentedControlLayout === 'columns',
      'A narrow control should use two columns.',
    );
    done.focus();
    await userEvent.keyboard('{ArrowDown}');
    assert(document.activeElement === rejected, 'ArrowDown should keep the linear order.');
    await userEvent.keyboard('{ArrowRight}');
    assert(document.activeElement === all, 'ArrowRight should move to the next item.');
    await userEvent.keyboard('{ArrowRight}');
    assert(document.activeElement === open, 'ArrowRight should wrap to the first item.');
    await userEvent.keyboard('{ArrowUp}');
    assert(document.activeElement === all, 'ArrowUp should wrap to the last item.');

    await userEvent.click(canvas.getByRole('button', { name: 'Wide' }));
    await nextFrames();
    await nextFrames();
    observer.disconnect();
    assert(group.dataset.segmentedControlLayout === 'row', 'Widening should return to one row.');
    assert(
      layouts.join(',') === 'columns,row',
      `The layout should change once each way, not oscillate (saw ${layouts.join(',')}).`,
    );
  },
};
