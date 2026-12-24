import type { Meta, StoryObj } from '@storybook/react-vite';

import { defaultNevoBrand, NevoBrandLogo } from '../../brand';
import { Button } from '../../components/actions/Button';
import { LanguageMenu } from '../../components/patterns';
import { StandaloneScreen, StandaloneScreenHeader } from './StandaloneScreen';

const meta = {
  title: 'Nevo UI/Layout/StandaloneScreen',
  component: StandaloneScreen,
  parameters: { layout: 'fullscreen' },
  args: {
    brandPrimary: defaultNevoBrand.coreColor,
    brand: (size) => <NevoBrandLogo brand="nevo" product="cloud" size={size} type="horizontal" />,
    action: (
      <LanguageMenu
        languages={[
          { value: 'en', label: 'English' },
          { value: 'pl', label: 'Polski' },
        ]}
        value="en"
        onValueChange={() => undefined}
      />
    ),
    children: (
      <div className="grid gap-6">
        <StandaloneScreenHeader description="Use your work account." title="Sign in" />
        <Button width="full">Continue</Button>
      </div>
    ),
  },
  argTypes: { action: { control: false }, children: { control: false } },
} satisfies Meta<typeof StandaloneScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Phone: Story = {
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
