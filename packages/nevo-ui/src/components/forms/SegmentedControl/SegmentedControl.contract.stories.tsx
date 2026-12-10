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
    const layout = (): string | undefined => group.dataset.segmentedControlLayout;
    const layouts: string[] = [];
    const observer = new MutationObserver(() =>
      layouts.push(group.dataset.segmentedControlLayout ?? ''),
    );
    observer.observe(group, { attributeFilter: ['data-segmented-control-layout'] });
    await nextFrames();
    assert(layout() === 'row', 'A wide control should be one row.');

    const [open, done, rejected, all] = canvas.getAllByRole('radio');
    assert(open && done && rejected && all, 'The fixture should render four items.');
    open.focus();
    await userEvent.keyboard('{ArrowRight}');
    assert(document.activeElement === done, 'ArrowRight should move to the next item in a row.');

    await userEvent.click(canvas.getByRole('button', { name: 'Narrow' }));
    await nextFrames();
    await nextFrames();
    assert(layout() === 'columns', 'A narrow control should use two columns.');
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
    assert(layout() === 'row', 'Widening should return to one row.');
    assert(
      layouts.join(',') === 'columns,row',
      `The layout should change once each way, not oscillate (saw ${layouts.join(',')}).`,
    );
  },
};

const fitCases = [
  {
    name: 'counts',
    width: 480,
    expected: 'row',
    labels: [
      ['Open', 12],
      ['Done', 128],
      ['Rejected', 7],
      ['All', 147],
    ],
  },
  {
    name: 'unequal',
    width: 440,
    expected: 'columns',
    labels: [
      ['Rejected and archived', 120],
      ['Open', 1],
      ['Done', 23],
      ['All', 144],
    ],
  },
  {
    name: 'too-long',
    width: 260,
    expected: 'stack',
    labels: [
      ['Rejected and archived', 120],
      ['Open', 1],
      ['Done', 23],
      ['All', 144],
    ],
  },
  {
    name: 'wider-than-control',
    width: 140,
    expected: 'stack',
    labels: [
      ['Rejected and archived', 120],
      ['Open', 1],
      ['Done', 23],
      ['All', 144],
    ],
  },
] as const;

/**
 * `layout="fit"` keeps every label inside its own segment: the segments have equal widths, so the
 * widest label decides (unequal lengths, 2- and 3-digit counts), in one row, two columns and one
 * column, where a label wider than the whole control wraps inside its segment.
 */
export const FitLabelsInsideSegmentsContract: Story = {
  render: () => (
    <div className="grid gap-4">
      {fitCases.map(({ name, width, labels }) => (
        <div key={name} data-testid={name} style={{ width }}>
          <SegmentedControl aria-label={`Show notes (${name})`} defaultValue="0" layout="fit">
            {labels.map(([label, count], index) => (
              <SegmentedControl.Item key={label} value={String(index)}>
                <span>{label}</span>
                <span className="ml-1 text-content-muted">{count}</span>
              </SegmentedControl.Item>
            ))}
          </SegmentedControl>
        </div>
      ))}
    </div>
  ),
  play: async ({ canvas }) => {
    await nextFrames();
    await nextFrames();
    for (const { name, expected } of fitCases) {
      const group = canvas.getByRole('radiogroup', { name: `Show notes (${name})` });
      const layout = group.dataset.segmentedControlLayout;
      assert(layout === expected, `${name}: expected the ${expected} layout, saw ${layout}.`);
      for (const item of group.querySelectorAll('[role="radio"]')) {
        const label = item.querySelector('[data-segmented-control-label]');
        assert(label, `${name}: every item should have a label.`);
        const inner = label.getBoundingClientRect();
        const outer = item.getBoundingClientRect();
        assert(
          inner.left >= outer.left - 0.5 &&
            inner.right <= outer.right + 0.5 &&
            inner.top >= outer.top - 0.5 &&
            inner.bottom <= outer.bottom + 0.5,
          `${name}: "${label.textContent}" (${inner.left}–${inner.right}) should be inside its ` +
            `segment (${outer.left}–${outer.right}).`,
        );
      }
    }
  },
};
