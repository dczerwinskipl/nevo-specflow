import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { SegmentedControl } from './SegmentedControl';

function ControlledExample() {
  const [value, setValue] = useState('preview');

  return (
    <SegmentedControl
      aria-label="View mode"
      className="w-72"
      value={value}
      onValueChange={setValue}
    >
      <SegmentedControl.Item value="preview">Preview</SegmentedControl.Item>
      <SegmentedControl.Item value="code">Code</SegmentedControl.Item>
    </SegmentedControl>
  );
}

const meta = {
  title: 'Nevo UI/Forms/SegmentedControl',
  component: SegmentedControl,
  tags: ['autodocs'],
  args: {
    defaultValue: 'date',
  },
} satisfies Meta<typeof SegmentedControl>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <SegmentedControl aria-label="Date and time" className="w-72" defaultValue="date">
      <SegmentedControl.Item value="date">Date</SegmentedControl.Item>
      <SegmentedControl.Item value="time">Time</SegmentedControl.Item>
    </SegmentedControl>
  ),
};

export const Controlled: Story = {
  render: () => <ControlledExample />,
};

export const ThreeItems: Story = {
  render: () => (
    <SegmentedControl aria-label="Density" className="w-96" defaultValue="comfortable">
      <SegmentedControl.Item value="compact">Compact</SegmentedControl.Item>
      <SegmentedControl.Item value="comfortable">Comfortable</SegmentedControl.Item>
      <SegmentedControl.Item value="spacious">Spacious</SegmentedControl.Item>
    </SegmentedControl>
  ),
};

export const DisabledItem: Story = {
  render: () => (
    <SegmentedControl aria-label="View mode" className="w-72" defaultValue="list">
      <SegmentedControl.Item value="list">List</SegmentedControl.Item>
      <SegmentedControl.Item disabled value="grid">
        Grid
      </SegmentedControl.Item>
    </SegmentedControl>
  ),
};

/** The measured layout settles before paint; a few frames cover the first measurement. */
async function expectLayout(group: HTMLElement, layout: 'row' | 'columns') {
  for (let frame = 0; frame < 10 && group.dataset.segmentedControlLayout !== layout; frame += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }

  if (group.dataset.segmentedControlLayout !== layout) {
    throw new Error(
      `Expected the ${layout} layout, saw ${group.dataset.segmentedControlLayout ?? 'none'}.`,
    );
  }
}

const FitFilter = ({
  width,
  counts,
  labels = ['Open', 'Done', 'Rejected', 'All'],
}: {
  readonly width: number;
  readonly counts: readonly [number, number, number, number];
  readonly labels?: readonly [string, string, string, string];
}) => (
  <div style={{ width }}>
    <SegmentedControl aria-label="Show notes" defaultValue="open" layout="fit">
      {(['open', 'done', 'rejected', 'all'] as const).map((value, index) => (
        <SegmentedControl.Item key={value} value={value}>
          <span>{labels[index]}</span>
          <span className="ml-1 text-content-muted">{counts[index]}</span>
        </SegmentedControl.Item>
      ))}
    </SegmentedControl>
  </div>
);

/**
 * `layout="fit"`: the full width, one row of equal segments while the widest label fits its segment
 * at its natural size.
 */
export const FitOneRow: Story = {
  tags: ['play-fn'],
  play: async ({ canvas }) => {
    await expectLayout(canvas.getByRole('radiogroup'), 'row');
  },
  render: () => <FitFilter width={400} counts={[5, 2, 1, 8]} />,
};

/** `layout="fit"` where one row does not fit: two columns, nothing cut and no label shortened. */
export const FitTwoColumns: Story = {
  tags: ['play-fn'],
  play: async ({ canvas }) => {
    await expectLayout(canvas.getByRole('radiogroup'), 'columns');
  },
  render: () => (
    <FitFilter
      width={293}
      counts={[5, 2, 1, 8]}
      labels={['Otwarte', 'Rozwiązane', 'Odrzucone', 'Wszystkie']}
    />
  ),
};

/** Two- and three-digit counts in English: the same width now needs two columns. */
export const FitLargeCounts: Story = {
  tags: ['play-fn'],
  play: async ({ canvas }) => {
    await expectLayout(canvas.getByRole('radiogroup'), 'columns');
  },
  render: () => <FitFilter width={293} counts={[128, 47, 12, 187]} />,
};
