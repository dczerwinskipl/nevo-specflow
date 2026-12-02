import type { Meta, StoryObj } from '@storybook/react-vite';
import { waitFor, within } from '@testing-library/dom';
import { MarkdownDocument } from './MarkdownDocument';

const meta = {
  title: 'Nevo UI/Content/MarkdownDocument',
  component: MarkdownDocument,
  tags: ['contract'],
  args: {
    diagrams: true,
    source:
      '```mermaid\nsequenceDiagram\nactor Owner\nparticipant Engine\nOwner->>Engine: Inspect the result\nEngine-->>Owner: Saved\n```',
  },
  render: (args) => (
    <div className="w-[40rem] max-w-full">
      <MarkdownDocument {...args} />
    </div>
  ),
} satisfies Meta<typeof MarkdownDocument>;
export default meta;
type Story = StoryObj<typeof meta>;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

export const FullScreenOverridesWithoutImportant: Story = {
  play: async ({ canvas, userEvent }) => {
    const drawing = await canvas.findByRole('img', { name: 'Diagram' });
    const original = drawing.querySelector('svg')!;
    const flat = (svg: SVGSVGElement) => {
      assert(!svg.querySelector('[filter]'), 'The generated drawing has no filter attributes.');
      for (const shape of svg.querySelectorAll('g,rect,circle,path,polygon,text')) {
        assert(getComputedStyle(shape).filter === 'none', 'Diagram shapes stay flat.');
      }
    };

    flat(original);
    await userEvent.click(canvas.getByRole('button', { name: 'Open diagram full screen' }));
    const dialog = await within(document.body).findByRole('dialog', { name: 'Diagram' });
    await waitFor(() => {
      const style = getComputedStyle(dialog);
      const rect = dialog.getBoundingClientRect();
      assert(
        Math.abs(rect.width - (window.innerWidth - 32)) <= 1,
        'Full-screen width overrides the dialog default.',
      );
      assert(
        Math.abs(rect.height - (window.innerHeight - 32)) <= 1,
        'Full-screen height fills the viewport margin.',
      );
      assert(
        style.paddingTop === '12px' && style.gap === '12px',
        'Full-screen padding and gap override the dialog default.',
      );
    });
    const title = within(dialog).getByRole('heading', { name: 'Diagram' });
    assert(
      getComputedStyle(title.parentElement!).display === 'flex',
      'Diagram controls use the full-screen header layout.',
    );
    const copy = within(dialog).getByRole('img', { name: 'Diagram' }).querySelector('svg')!;
    assert(copy.id !== original.id, 'The full-screen drawing has independent IDs.');
    assert(
      copy.getAttribute('viewBox') === original.getAttribute('viewBox'),
      'SVG coordinates survive the flat rendering boundary.',
    );
    flat(copy);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close diagram' }));
  },
};
