import type { Meta, StoryContext, StoryObj } from '@storybook/react-vite';
import { waitFor, within } from '@testing-library/dom';
import {
  PortalScopeFixture,
  portalFamilies,
  type PortalFamily,
} from './PortalScope.stories-support';
import { portalBrandVariables } from './usePortalScope';

const meta = {
  title: 'Nevo UI/Foundations/Portal scope',
  component: PortalScopeFixture,
  args: { family: 'menu', scenario: 'basic' },
  parameters: { layout: 'padded' },
  tags: ['contract'],
  argTypes: {
    family: { control: 'select', options: portalFamilies },
  },
} satisfies Meta<typeof PortalScopeFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

const body = () => within(document.body);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function equal(actual: unknown, expected: unknown, message: string) {
  assert(
    actual === expected,
    `${message}: expected ${String(expected)}, received ${String(actual)}`,
  );
}

async function open(family: PortalFamily, { canvas, userEvent }: StoryContext) {
  switch (family) {
    case 'context-menu':
      await userEvent.pointer({
        target: canvas.getByRole('button', { name: 'Open scoped overlay' }),
        keys: '[MouseRight]',
      });
      break;
    case 'tooltip':
      await userEvent.hover(canvas.getByRole('button', { name: 'Open scoped overlay' }));
      break;
    case 'select':
      await userEvent.click(canvas.getByRole('combobox', { name: 'Scoped select' }));
      break;
    case 'combobox':
      await userEvent.click(canvas.getByRole('combobox', { name: 'Scoped combobox' }));
      break;
    case 'date-picker':
    case 'date-time-picker':
    case 'date-range-picker':
    case 'time-picker':
      await userEvent.click(within(canvas.getByTestId('picker-control')).getByRole('button'));
      break;
    default:
      await userEvent.click(canvas.getByRole('button', { name: 'Open scoped overlay' }));
  }

  return surface(family);
}

async function surface(family: PortalFamily): Promise<HTMLElement> {
  if (family === 'combobox' || (family.endsWith('picker') && family !== 'legacy-picker')) {
    const child =
      family === 'combobox'
        ? await body().findByRole('listbox')
        : await body().findByRole('dialog', { name: 'Choose date' });
    let panel: HTMLElement | null = null;
    await waitFor(() => {
      panel = child.closest<HTMLElement>('[data-nevo-brand]');
      assert(panel, 'The portaled surface must carry its own environment scope.');
    });

    return panel!;
  }

  return body().findByTestId('scoped-panel');
}

async function matchesScope(panel: HTMLElement, reference: HTMLElement) {
  await waitFor(() => {
    const actual = getComputedStyle(panel);
    const expected = getComputedStyle(reference);
    for (const variable of portalBrandVariables) {
      equal(
        actual.getPropertyValue(variable).trim(),
        expected.getPropertyValue(variable).trim(),
        variable,
      );
    }

    equal(
      actual.getPropertyValue('--color-surface-raised'),
      expected.getPropertyValue('--color-surface-raised'),
      'theme surface',
    );
    equal(actual.color, expected.color, 'content colour');
  });
}

async function close(family: PortalFamily, { canvas, userEvent }: StoryContext) {
  if (family === 'toast') {
    await userEvent.click(body().getByRole('button', { name: 'Dismiss notification' }));
  } else if (family === 'legacy-picker') {
    await userEvent.click(body().getByRole('button', { name: 'Close legacy picker' }));
  } else {
    if (family === 'tooltip') {
      await userEvent.unhover(canvas.getByRole('button', { name: 'Open scoped overlay' }));
    }

    await userEvent.keyboard('{Escape}');
  }

  await waitFor(() => {
    if (family === 'combobox') {
      equal(body().queryByRole('listbox'), null, 'Combobox closes');
    } else if (family.endsWith('picker') && family !== 'legacy-picker') {
      equal(body().queryByRole('dialog', { name: 'Choose date' }), null, 'Date picker closes');
    } else {
      equal(body().queryByTestId('scoped-panel'), null, 'Overlay closes');
    }
  });
  await waitFor(() =>
    assert(
      document.body.style.pointerEvents !== 'none',
      'The modal pointer lock must be released.',
    ),
  );
}

function familyContract(family: PortalFamily): Story {
  return {
    args: { family },
    tags: ['contract'],
    play: async (context) => {
      const panel = await open(family, context);
      await matchesScope(panel, context.canvas.getByTestId('scope-reference'));
      assert(
        !context.canvas.getByTestId('scope-host').contains(panel),
        'The overlay must stay portaled outside the source host.',
      );
      await close(family, context);
    },
  };
}

export const MenuScope = familyContract('menu');
export const ContextMenuScope = familyContract('context-menu');
export const PopoverScope = familyContract('popover');
export const TooltipScope = familyContract('tooltip');
export const SelectScope = familyContract('select');
export const ComboboxScope = familyContract('combobox');
export const DialogScope = familyContract('dialog');
export const AlertDialogScope = familyContract('alert-dialog');
export const DrawerScope = familyContract('drawer');
export const ToastDeclaredLocally = familyContract('toast');
export const DatePickerDesktop = familyContract('date-picker');
export const DateTimePickerDesktop = familyContract('date-time-picker');
export const DateRangePickerDesktop = familyContract('date-range-picker');
export const TimePickerDesktop = familyContract('time-picker');
export const LegacyPickerScope = familyContract('legacy-picker');

export const RawDomTheme: Story = {
  ...familyContract('popover'),
  args: { family: 'popover', scenario: 'raw-theme' },
};

export const ProgrammaticDefaultOpen: Story = {
  args: { family: 'dialog', scenario: 'default-open' },
  tags: ['contract'],
  play: async (context) => {
    const panel = await surface('dialog');
    await waitFor(() => {
      equal(
        panel.dataset.firstPaintTheme,
        'light',
        'The first rendered frame already has the source theme',
      );
      equal(
        panel.dataset.firstPaintFill,
        getComputedStyle(context.canvas.getByTestId('reference-action')).backgroundColor,
        'The first rendered frame already has the source brand',
      );
    });
    await matchesScope(panel, context.canvas.getByTestId('scope-reference'));
    await waitFor(() =>
      equal(
        getComputedStyle(body().getByTestId('scoped-action')).backgroundColor,
        getComputedStyle(context.canvas.getByTestId('reference-action')).backgroundColor,
        'default-open action fill',
      ),
    );
    equal(
      context.canvas.getByTestId('open-changes').textContent,
      '[]',
      'defaultOpen does not emit a change',
    );
    equal(
      document.activeElement,
      body().getByTestId('scoped-action'),
      'Initial focus reaches the action',
    );
    await close('dialog', context);
    equal(
      context.canvas.getByTestId('open-changes').textContent,
      '[false]',
      'Closing emits one change',
    );
    await context.userEvent.click(
      context.canvas.getByRole('button', { name: 'Switch closed source environment' }),
    );
    const reopened = await open('dialog', context);
    await waitFor(() => {
      equal(
        reopened.dataset.firstPaintTheme,
        'dark',
        'Reopening resolves a changed source before first paint',
      );
      equal(
        reopened.dataset.firstPaintFill,
        getComputedStyle(context.canvas.getByTestId('reference-action')).backgroundColor,
        'Reopening has the updated brand on its first frame',
      );
    });
    equal(
      context.canvas.getByTestId('open-changes').textContent,
      '[false,true]',
      'Reopening emits one change',
    );
    await close('dialog', context);
  },
};

export const LiveEnvironmentChanges: Story = {
  args: { family: 'dialog', scenario: 'live' },
  tags: ['contract'],
  play: async (context) => {
    const panel = await open('dialog', context);
    await matchesScope(panel, context.canvas.getByTestId('scope-reference'));
    await context.userEvent.click(
      body().getByRole('button', { name: 'Switch source environment' }),
    );
    await matchesScope(panel, context.canvas.getByTestId('scope-reference'));
    equal(body().getByTestId('scoped-panel'), panel, 'The open surface must not remount');
    equal(panel.getAttribute('data-nevo-theme'), 'dark', 'updated theme');
    await waitFor(() =>
      equal(
        getComputedStyle(body().getByTestId('scoped-action')).backgroundColor,
        getComputedStyle(context.canvas.getByTestId('reference-action')).backgroundColor,
        'updated action fill',
      ),
    );
    await close('dialog', context);
  },
};

export const LiveRawDomScope: Story = {
  ...LiveEnvironmentChanges,
  args: { family: 'dialog', scenario: 'raw-live' },
};

export const CallerThemeAndFillWin: Story = {
  args: { family: 'dialog', scenario: 'caller' },
  tags: ['contract'],
  play: async (context) => {
    const panel = await open('dialog', context);
    await matchesScope(panel, context.canvas.getByTestId('caller-reference'));
    equal(panel.getAttribute('data-nevo-theme'), 'dark', 'caller theme wins');
    await waitFor(() =>
      equal(
        getComputedStyle(body().getByTestId('scoped-action')).backgroundColor,
        'rgb(18, 52, 86)',
        'caller fill wins',
      ),
    );
    await close('dialog', context);
  },
};

export const NestedOverlay: Story = {
  args: { family: 'dialog', scenario: 'nested' },
  tags: ['contract'],
  play: async (context) => {
    const outer = await open('dialog', context);
    await matchesScope(outer, context.canvas.getByTestId('scope-reference'));
    await context.userEvent.click(body().getByRole('button', { name: 'Open nested overlay' }));
    await matchesScope(
      await body().findByTestId('nested-panel'),
      context.canvas.getByTestId('scope-reference'),
    );
    await context.userEvent.keyboard('{Escape}');
    await waitFor(() =>
      equal(body().queryByTestId('nested-panel'), null, 'Nested popover closes first'),
    );
    equal(outer.getAttribute('data-state'), 'open', 'The enclosing Dialog stays open');
    await close('dialog', context);
  },
};

export const TransformedClippingHost: Story = {
  args: { family: 'dialog', scenario: 'overflow' },
  tags: ['contract'],
  play: async (context) => {
    const panel = await open('dialog', context);
    await matchesScope(panel, context.canvas.getByTestId('scope-reference'));
    assert(
      !context.canvas.getByTestId('scope-host').contains(panel),
      'The clipping host must not contain the portal.',
    );
    const rect = panel.getBoundingClientRect();
    assert(
      Math.abs(rect.left + rect.width / 2 - innerWidth / 2) < 2,
      'The Dialog stays horizontally centred in the viewport.',
    );
    assert(
      Math.abs(rect.top + rect.height / 2 - innerHeight / 2) < 2,
      'The Dialog stays vertically centred in the viewport.',
    );
    await close('dialog', context);
    await waitFor(() =>
      equal(
        document.activeElement,
        context.canvas.getByRole('button', { name: 'Open scoped overlay' }),
        'Focus returns to the trigger',
      ),
    );
  },
};

export const ComboboxInsideDialog: Story = {
  args: { family: 'dialog', scenario: 'nested-combobox' },
  tags: ['contract'],
  play: async (context) => {
    const outer = await open('dialog', context);
    const input = body().getByRole('combobox', { name: 'Nested scoped combobox' });
    await context.userEvent.click(input);
    await matchesScope(await surface('combobox'), context.canvas.getByTestId('scope-reference'));
    await context.userEvent.click(body().getByRole('option', { name: 'Nested second option' }));
    await waitFor(() =>
      equal(
        (input as HTMLInputElement).value,
        'Nested second option',
        'A modal does not block the Combobox option',
      ),
    );
    equal(
      outer.getAttribute('data-state'),
      'open',
      'Selection does not close the enclosing Dialog',
    );
    await context.userEvent.click(input);
    await body().findByRole('listbox');
    await context.userEvent.keyboard('{Escape}');
    await waitFor(() => equal(body().queryByRole('listbox'), null, 'Escape closes the list first'));
    equal(outer.getAttribute('data-state'), 'open', 'Escape belongs to the inner overlay');
    await close('dialog', context);
  },
};

export const CustomContainer: Story = {
  args: { family: 'popover', scenario: 'custom-container' },
  tags: ['contract'],
  play: async (context) => {
    const panel = await open('popover', context);
    await matchesScope(panel, context.canvas.getByTestId('scope-reference'));
    assert(
      context.canvas.getByTestId('custom-portal-container').contains(panel),
      'The explicit portal container must remain authoritative.',
    );
    await close('popover', context);
  },
};

export const DatePickerMobile: Story = {
  ...familyContract('date-picker'),
  args: { family: 'date-picker', mobile: true },
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

export const DateTimePickerMobile: Story = {
  ...familyContract('date-time-picker'),
  args: { family: 'date-time-picker', mobile: true },
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

export const DateRangePickerMobile: Story = {
  ...familyContract('date-range-picker'),
  args: { family: 'date-range-picker', mobile: true },
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

export const TimePickerMobile: Story = {
  ...familyContract('time-picker'),
  args: { family: 'time-picker', mobile: true },
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
