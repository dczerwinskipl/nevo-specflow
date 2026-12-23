import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastIcon,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from './Toast';
const meta = {
  title: 'Nevo UI/Feedback/Toast',
  component: Toast,
  tags: ['autodocs'],
} satisfies Meta<typeof Toast>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {
  render: () => (
    <ToastProvider>
      <Toast defaultOpen>
        <ToastTitle>Customer saved</ToastTitle>
        <ToastDescription>The customer record was updated.</ToastDescription>
        <ToastClose />
      </Toast>
      <ToastViewport />
    </ToastProvider>
  ),
};

const messages = [
  'Customer saved',
  'The customer record of Nordwind Logistics was saved and shared',
];

/** Title only, one and more lines, with and without an icon: the close button stays on the centre line. */
export const TitleOnly: Story = {
  render: () => (
    <ToastProvider duration={Infinity}>
      {messages.map((message) => (
        <Toast defaultOpen key={message}>
          <ToastTitle>{message}</ToastTitle>
          <ToastClose />
        </Toast>
      ))}
      {messages.map((message) => (
        <Toast defaultOpen key={message}>
          <ToastIcon name="circle-check" tone="success" />
          <ToastTitle>{message}</ToastTitle>
          <ToastClose />
        </Toast>
      ))}
      <ToastViewport />
    </ToastProvider>
  ),
  play: async ({ canvas }) => {
    const centre = (element: Element) => {
      const { height, top } = element.getBoundingClientRect();

      return top + height / 2;
    };

    await canvas.findAllByRole('button', { name: 'Dismiss notification' });

    for (const toast of document.querySelectorAll('li')) {
      for (const part of toast.children) {
        if (Math.abs(centre(part) - centre(toast)) > 1) {
          throw new Error(`"${toast.textContent}": a part is off the centre line.`);
        }
      }
    }
  },
};
