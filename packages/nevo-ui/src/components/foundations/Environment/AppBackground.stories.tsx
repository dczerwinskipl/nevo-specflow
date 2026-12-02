import type { Meta, StoryObj } from '@storybook/react-vite';

import { DesignCaptureProvider } from '@nevo/figma-capture/metadata';
import { DEFAULT_BRAND_PRIMARY } from '../../../design-system/brand';
import { Button } from '../../actions/Button';
import { Typography } from '../Typography';
import { AppBackground } from './Environment';

const meta = {
  title: 'Nevo UI/Foundations/AppBackground',
  component: AppBackground,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof AppBackground>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => <AppBackground className="h-[34rem] min-h-[34rem] w-full" />,
};

/** The brand reaches actions, focus rings and the brand surface; the ambient light stays neutral. */
export const BrandScope: Story = {
  name: 'Brand scope',
  render: () => (
    <div className="grid min-h-screen gap-px bg-border-subtle p-px lg:grid-cols-2">
      {[
        { label: 'Default product', primary: DEFAULT_BRAND_PRIMARY },
        { label: 'Temporary violet', primary: '#7c3aed' },
      ].map(({ label, primary }) => (
        <AppBackground
          key={primary}
          brandPrimary={primary}
          className="flex min-h-[32rem] flex-col items-start justify-end gap-3 p-6"
        >
          <div className="rounded-composite bg-surface-primary px-4 py-3">
            <Typography variant="body-md">A message on the brand surface</Typography>
          </div>
          <Button>Primary action</Button>
          <Typography className="text-content-secondary" variant="label-md">
            {label} · {primary}
          </Typography>
        </AppBackground>
      ))}
    </div>
  ),
};

export const CanonicalCapture: Story = {
  render: () => (
    <DesignCaptureProvider captureComponents={['AppBackground']}>
      <AppBackground
        className="h-[540px] w-[960px]"
        data-design-canonical="true"
        data-design-source-id="default"
      />
    </DesignCaptureProvider>
  ),
  tags: ['capture', '!autodocs'],
  parameters: {
    controls: { disable: true },
    designCapture: {
      component: 'AppBackground',
      title: 'App background',
      description: 'Theme canvas with the neutral ambient light of the appearance.',
      kind: 'component',
      order: 5,
    },
  },
};
