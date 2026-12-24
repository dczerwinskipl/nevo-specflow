import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { LanguageMenu } from './LanguageMenu';

const meta = {
  title: 'Nevo UI/Patterns/LanguageMenu',
  component: LanguageMenu,
  args: {
    languages: [
      { value: 'en', label: 'English' },
      { value: 'pl', label: 'Polski' },
    ],
    value: 'en',
    onValueChange: () => undefined,
  },
  render: function LanguageMenuStory(args) {
    const [language, setLanguage] = useState(args.value);

    return (
      <div className="flex h-40 w-60 justify-end">
        <LanguageMenu {...args} value={language} onValueChange={setLanguage} />
      </div>
    );
  },
} satisfies Meta<typeof LanguageMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
