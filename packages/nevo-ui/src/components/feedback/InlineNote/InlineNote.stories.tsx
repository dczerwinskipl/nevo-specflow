import type { Meta, StoryObj } from '@storybook/react-vite';
import { Link } from '../../actions/Link';
import { InlineNote } from './InlineNote';

const meta = {
  title: 'Nevo UI/Feedback/InlineNote',
  component: InlineNote,
  tags: ['autodocs'],
  args: {
    children: 'Other specifications already use this folder, so changes and history are shared.',
  },
  parameters: {
    docs: {
      description: {
        component:
          'A status or an explanation with a leading icon and no container: the status of a dialog, or a fact or caveat that belongs to the content next to it. Alert is the boxed notice of a page.',
      },
    },
  },
} satisfies Meta<typeof InlineNote>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Info: Story = {};

export const Attention: Story = {
  args: {
    tone: 'attention',
    children: 'The workspace has unsaved changes that stay where they are.',
  },
};

export const Danger: Story = {
  args: {
    tone: 'danger',
    children: 'The specification this session belongs to can no longer be found.',
  },
};

/** The status of a dialog: what the state is, one line about it and what to do. */
export const Titled: Story = {
  args: {
    tone: 'attention',
    title: 'The agent is still working',
    children: 'Wait until the session ends.',
    actions: <Link href="#session">Open the session</Link>,
  },
};

/** One action at the end of the status, under it where they do not fit side by side. */
export const TitledWithEnd: Story = {
  args: {
    tone: 'attention',
    title: 'The branch conflicts with main',
    children: 'Update the branch.',
    end: <Link href="#files">Show files</Link>,
  },
};

export const Success: Story = {
  args: { tone: 'success', title: 'Ready to close', children: 'The branch goes to main.' },
};

export const ActionAndDetails: Story = {
  args: {
    children: 'Cannot reach origin.',
    actions: <Link href="#fetch">Fetch</Link>,
    details: <code>fatal: unable to access the remote</code>,
  },
};

export const LongTextWraps: Story = {
  render: (args) => (
    <div className="w-64">
      <InlineNote {...args}>
        A long explanation that has to wrap inside a narrow column without pushing the icon out of
        the way or overflowing horizontally: feature/payments/very-long-branch-name-for-wrapping.
      </InlineNote>
    </div>
  ),
};
