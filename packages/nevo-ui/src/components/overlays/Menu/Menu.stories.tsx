import { Fragment, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { DesignCaptureProvider } from '@nevo/figma-capture/metadata';
import { Button } from '../../actions/Button';
import { Typography } from '../../foundations/Typography';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from './ContextMenu';
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuNote,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from './Menu';

function MenuExample({
  canonical = false,
  longLabels = false,
}: {
  canonical?: boolean;
  longLabels?: boolean;
}) {
  const [selection, setSelection] = useState('No action selected');

  return (
    <div className="flex min-h-64 flex-col items-center justify-center gap-4 bg-canvas p-8 text-content-primary">
      <Menu
        defaultOpen={canonical}
        modal={canonical ? false : undefined}
        open={canonical ? true : undefined}
      >
        <MenuTrigger asChild>
          <Button variant="secondary">Record actions</Button>
        </MenuTrigger>
        <MenuContent
          aria-label="Record actions"
          data-design-canonical={canonical ? 'true' : undefined}
          data-design-source-id={canonical ? 'canonical-open' : undefined}
          onCloseAutoFocus={canonical ? (event) => event.preventDefault() : undefined}
        >
          <MenuLabel>Customer</MenuLabel>
          <MenuGroup>
            <MenuItem
              leadingIcon="file"
              onSelect={() => setSelection('Opened customer')}
              shortcut="↵"
              title={longLabels ? 'Open customer profile and recent account activity' : undefined}
            >
              {longLabels ? 'Open customer profile and recent account activity' : 'Open customer'}
            </MenuItem>
            <MenuItem leadingIcon="branch" onSelect={() => setSelection('Moved customer')}>
              Move to workspace
            </MenuItem>
            <MenuItem disabled leadingIcon="archive">
              Archive unavailable
            </MenuItem>
          </MenuGroup>
          <MenuSeparator />
          <MenuItem
            leadingIcon="trash"
            onSelect={() => setSelection('Deleted customer')}
            tone="danger"
          >
            Delete customer
          </MenuItem>
        </MenuContent>
      </Menu>
      <Typography aria-live="polite" className="text-content-muted" variant="body-sm">
        {selection}
      </Typography>
    </div>
  );
}

function MenuItemMatrix() {
  return (
    <div className="flex min-h-96 items-center justify-center bg-canvas p-8">
      <Menu modal={false} open>
        <MenuTrigger asChild>
          <Button variant="secondary">States</Button>
        </MenuTrigger>
        <MenuContent
          aria-label="Menu item states"
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          {(['neutral', 'danger'] as const).flatMap((tone) => [
            <MenuItem
              data-design-source-id={`${tone}-default`}
              key={`${tone}-default`}
              leadingIcon={tone === 'danger' ? 'trash' : 'file'}
              shortcut="⌘K"
              tone={tone}
            >
              Default
            </MenuItem>,
            <MenuItem
              autoFocus
              data-design-source-id={`${tone}-highlighted`}
              key={`${tone}-highlighted`}
              leadingIcon={tone === 'danger' ? 'trash' : 'file'}
              shortcut="⌘K"
              tone={tone}
            >
              Highlighted
            </MenuItem>,
            <MenuItem
              data-design-source-id={`${tone}-disabled`}
              disabled
              key={`${tone}-disabled`}
              leadingIcon={tone === 'danger' ? 'trash' : 'file'}
              shortcut="⌘K"
              tone={tone}
            >
              Disabled
            </MenuItem>,
          ])}
        </MenuContent>
      </Menu>
    </div>
  );
}

function MenuRadioItemMatrix() {
  return (
    <div className="flex min-h-96 items-center justify-center bg-canvas p-8">
      <Menu modal={false} open>
        <MenuTrigger asChild>
          <Button variant="secondary">Radio states</Button>
        </MenuTrigger>
        <MenuContent
          aria-label="Menu radio item states"
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <MenuRadioGroup value="checked">
            <MenuRadioItem data-design-source-id="unchecked" value="unchecked">
              Unchecked
            </MenuRadioItem>
            <MenuRadioItem data-design-source-id="checked" value="checked">
              Checked
            </MenuRadioItem>
            <MenuRadioItem data-design-source-id="disabled" disabled value="disabled">
              Disabled
            </MenuRadioItem>
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
    </div>
  );
}

function MenuSelectionExample() {
  const [language, setLanguage] = useState('en');

  return (
    <div className="flex min-h-64 items-center justify-center bg-canvas p-8">
      <Menu>
        <MenuTrigger asChild>
          <Button variant="secondary">Language</Button>
        </MenuTrigger>
        <MenuContent aria-label="Language">
          <MenuLabel>Language</MenuLabel>
          <MenuRadioGroup value={language} onValueChange={setLanguage}>
            <MenuRadioItem value="en">English</MenuRadioItem>
            <MenuRadioItem value="pl">Polski</MenuRadioItem>
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
    </div>
  );
}

const meta = {
  title: 'Nevo UI/Overlays/Menu',
  component: MenuExample,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof MenuExample>;

export default meta;
type Story = StoryObj<typeof meta>;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function waitFor<T>(read: () => T | null | false, message: string): Promise<T> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const result = read();
    if (result) {
      return result;
    }

    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }

  throw new Error(message);
}

export const Actions: Story = {};

export const LongLabels: Story = {
  args: { longLabels: true },
};

export const ViewportContainment: Story = {
  args: { longLabels: true },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Record actions' }));
    const menu = await waitFor(
      () => document.querySelector<HTMLElement>('[role="menu"][data-side]'),
      'Menu must finish positioning.',
    );
    assert(
      getComputedStyle(menu).maxWidth !== 'none',
      'Menu must constrain its preferred width to the available viewport.',
    );
    await waitFor(() => {
      const bounds = menu.getBoundingClientRect();

      return bounds.left >= 0 && bounds.right <= window.innerWidth && bounds.width > 0;
    }, 'Menu must remain inside the viewport without horizontal overflow.');
    await userEvent.keyboard('{Escape}');
  },
};

export const RadioSelection: Story = {
  render: () => <MenuSelectionExample />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Language' }));
    const polish = await waitFor(
      () =>
        [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((item) =>
          item.textContent?.includes('Polski'),
        ) ?? null,
      'Radio menu items should render with menuitemradio semantics.',
    );
    await userEvent.click(polish);
    await userEvent.click(canvas.getByRole('button', { name: 'Language' }));
    const selectedPolish = await waitFor(
      () =>
        [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((item) =>
          item.textContent?.includes('Polski'),
        ) ?? null,
      'The menu should reopen with the selected radio item.',
    );
    assert(
      selectedPolish.getAttribute('aria-checked') === 'true',
      'Selecting a radio item should persist the checked state.',
    );
    await userEvent.keyboard('{Escape}');
  },
};

export const InteractionContract: Story = {
  tags: ['contract', '!autodocs'],
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole('button', { name: 'Record actions' });
    trigger.focus();
    await userEvent.keyboard('{Enter}');

    const menu = await waitFor(
      () => document.querySelector<HTMLElement>('[role="menu"]'),
      'Menu should open from the keyboard.',
    );
    const openItem = menu.querySelector<HTMLElement>('[role="menuitem"]');
    assert(document.activeElement === openItem, 'Focus should enter the first enabled item.');

    await userEvent.keyboard('{ArrowDown}');
    assert(
      document.activeElement?.textContent?.includes('Move to workspace'),
      'ArrowDown should move to the next item.',
    );
    await userEvent.keyboard('{ArrowDown}');
    assert(
      document.activeElement?.textContent?.includes('Delete customer'),
      'Navigation should skip disabled items.',
    );

    await userEvent.keyboard('{Escape}');
    await waitFor(
      () => document.querySelector('[role="menu"]') === null,
      'Escape should close the Menu.',
    );
    assert(document.activeElement === trigger, 'Closing should restore focus to the trigger.');
  },
};

export const ItemStateCapture: Story = {
  render: () => (
    <DesignCaptureProvider captureComponents={['MenuItem']}>
      <MenuItemMatrix />
    </DesignCaptureProvider>
  ),
  tags: ['capture', '!autodocs'],
  parameters: {
    controls: { disable: true },
    designCapture: {
      component: 'MenuItem',
      title: 'Menu item',
      description: 'Compact neutral and destructive actions across interaction states',
      kind: 'component',
      order: 32,
    },
  },
};

export const RadioItemStateCapture: Story = {
  render: () => (
    <DesignCaptureProvider captureComponents={['MenuRadioItem']}>
      <MenuRadioItemMatrix />
    </DesignCaptureProvider>
  ),
  tags: ['capture', '!autodocs'],
  parameters: {
    controls: { disable: true },
    designCapture: {
      component: 'MenuRadioItem',
      title: 'Menu radio item',
      description: 'Single-choice menu rows across unchecked, checked, and disabled states',
      kind: 'component',
      order: 33,
    },
  },
};

export const RadioItemStateCaptureContract: Story = {
  render: () => (
    <DesignCaptureProvider captureComponents={['MenuRadioItem']}>
      <MenuRadioItemMatrix />
    </DesignCaptureProvider>
  ),
  tags: ['contract', '!autodocs'],
  play: async ({ canvasElement }) => {
    const documentRoot = canvasElement.ownerDocument;
    const checked = await waitFor(
      () => documentRoot.querySelector<HTMLElement>('[data-design-source-id="checked"]') ?? null,
      'Checked menu radio item should render for design capture.',
    );
    const unchecked = documentRoot.querySelector<HTMLElement>(
      '[data-design-source-id="unchecked"]',
    );
    const disabled = documentRoot.querySelector<HTMLElement>('[data-design-source-id="disabled"]');

    assert(
      checked.dataset.state === 'checked',
      'Radix should mark the selected radio item checked.',
    );
    assert(
      checked.dataset.designPropState === 'checked',
      'Design metadata should match the checked Radix state.',
    );
    assert(unchecked?.dataset.state === 'unchecked', 'Radix should mark the other item unchecked.');
    assert(
      unchecked?.dataset.designPropState === 'unchecked',
      'Design metadata should match the unchecked Radix state.',
    );
    assert(disabled?.hasAttribute('data-disabled'), 'Disabled radio item should remain disabled.');
    assert(
      disabled?.dataset.designPropState === 'disabled',
      'Design metadata should preserve the disabled radio state.',
    );
  },
};

export const CanonicalCapture: Story = {
  render: () => (
    <DesignCaptureProvider captureComponents={['Menu']}>
      <MenuExample canonical />
    </DesignCaptureProvider>
  ),
  tags: ['capture', '!autodocs'],
  parameters: {
    controls: { disable: true },
    designCapture: {
      component: 'Menu',
      title: 'Menu',
      description: 'Floating action list composed from reusable menu primitives',
      kind: 'component',
      order: 34,
    },
  },
};

function MenuNoteExample() {
  return (
    <div className="flex min-h-64 flex-col items-center justify-center bg-canvas p-8 text-content-primary">
      <div className="w-72">
        <Menu>
          <MenuTrigger asChild>
            <Button variant="secondary">Folder actions</Button>
          </MenuTrigger>
          <MenuContent aria-describedby="folder-menu-note" aria-label="Folder actions">
            <MenuItem leadingIcon="file">Add document</MenuItem>
            <MenuItem disabled leadingIcon="archive">
              Move folder
            </MenuItem>
            <MenuItem disabled leadingIcon="trash" tone="danger">
              Delete folder
            </MenuItem>
            <MenuSeparator />
            <MenuNote id="folder-menu-note">
              Operations on this example are unavailable because the folder is read-only in this
              workspace. Ask an owner to change the access.
            </MenuNote>
          </MenuContent>
        </Menu>
      </div>
    </div>
  );
}

export const WithNote: Story = {
  tags: ['contract', '!autodocs'],
  render: () => <MenuNoteExample />,
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole('button', { name: 'Folder actions' });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const menu = await waitFor(
      () => document.querySelector<HTMLElement>('[role="menu"][data-side]'),
      'Menu should open.',
    );
    const note = document.getElementById('folder-menu-note');
    assert(note !== null, 'The note renders.');
    assert(
      menu.getAttribute('aria-describedby') === 'folder-menu-note',
      'The menu is described by the note.',
    );
    assert(note.closest('[role="group"]') !== null, 'The note sits inside a role=group.');
    assert(note.scrollHeight <= note.clientHeight + 1, 'The note wraps instead of clipping.');
    assert(note.getBoundingClientRect().height > 30, 'A long note wraps onto several lines.');
    assert(note.getAttribute('tabindex') === null, 'The note is not focusable.');
    await userEvent.keyboard('{ArrowDown}');
    assert(
      document.activeElement?.textContent?.includes('Add document') === true,
      'Roving focus never lands on the note.',
    );
    await userEvent.keyboard('{Escape}');
  },
};

/**
 * An item that cannot run now keeps its place and says why on a short second line
 * (`description`), readable while disabled; groups are split by separators, not every item.
 */
function DisabledReasonExample() {
  return (
    <div className="flex min-h-80 items-start justify-center bg-canvas p-8">
      <Menu modal={false}>
        <MenuTrigger asChild>
          <Button variant="secondary">Attempt actions</Button>
        </MenuTrigger>
        <MenuContent align="end" aria-label="Attempt actions">
          <MenuItem disabled leadingIcon="circle-play" description="Usage limit · 14:20">
            Resume agent
          </MenuItem>
          <MenuItem leadingIcon="users">Take over…</MenuItem>
          <MenuSeparator />
          <MenuItem leadingIcon="chat">Open session</MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}

export const DisabledWithReason: Story = {
  tags: ['contract', '!autodocs'],
  render: () => <DisabledReasonExample />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Attempt actions' }));
    const found = await waitFor(
      () =>
        [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((candidate) =>
          candidate.textContent?.includes('Resume agent'),
        ),
      'The disabled item renders.',
    );
    assert(found !== undefined, 'The disabled item renders.');
    const item: HTMLElement = found;
    assert(item.getAttribute('aria-disabled') === 'true', 'The item is disabled.');
    assert(item.textContent?.includes('Usage limit · 14:20') === true, 'Its reason is shown.');
    assert(getComputedStyle(item).opacity === '1', 'A described item does not fade its reason.');
    await userEvent.keyboard('{Escape}');
  },
};

export const MenuLabelTruncatesByContract: Story = {
  tags: ['contract', '!autodocs'],
  render: () => (
    <div className="flex min-h-64 items-center justify-center bg-canvas p-8">
      <Menu defaultOpen modal={false}>
        <MenuTrigger asChild>
          <Button variant="secondary">Labels</Button>
        </MenuTrigger>
        <MenuContent aria-label="Labels" onCloseAutoFocus={(event) => event.preventDefault()}>
          <MenuLabel>Operacje na tej przykładowej wersji dokumentu</MenuLabel>
          <MenuItem>Open</MenuItem>
        </MenuContent>
      </Menu>
    </div>
  ),
  play: async () => {
    const label = await waitFor(
      () =>
        document.querySelector<HTMLElement>(
          '[role="menu"] [role="presentation"] span, [role="menu"] div > span',
        ),
      'The label renders.',
    );
    assert(
      label.scrollWidth > label.clientWidth,
      'MenuLabel is a short caption: long text is truncated, so reasons belong in MenuNote.',
    );
  },
};

/** A short available viewport scrolls the options, never the material rim itself. */
export const FixedSurfaceWhileScrolling: Story = {
  tags: ['contract', '!autodocs'],
  render: function FixedSurfaceMenuExample() {
    const [boundary, setBoundary] = useState<HTMLDivElement | null>(null);

    return (
      <div ref={setBoundary} className="relative flex h-56 items-end gap-3 bg-canvas p-4">
        <Menu>
          <MenuTrigger asChild>
            <Button variant="secondary">Scrollable actions</Button>
          </MenuTrigger>
          <MenuContent collisionBoundary={boundary} aria-label="Scrollable actions">
            <MenuLabel>Actions</MenuLabel>
            {Array.from({ length: 20 }, (_, index) => (
              <Fragment key={index}>
                <MenuItem>Action {index + 1}</MenuItem>
                {index === 9 && <MenuSeparator />}
              </Fragment>
            ))}
          </MenuContent>
        </Menu>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <Button variant="secondary">Context actions</Button>
          </ContextMenuTrigger>
          <ContextMenuContent collisionBoundary={boundary} aria-label="Context actions">
            {Array.from({ length: 20 }, (_, index) => (
              <ContextMenuItem key={index}>Context action {index + 1}</ContextMenuItem>
            ))}
          </ContextMenuContent>
        </ContextMenu>
      </div>
    );
  },
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole('button', { name: 'Scrollable actions' });
    await userEvent.click(trigger);
    const menu = await waitFor(
      () => document.querySelector<HTMLElement>('[role="menu"][data-side]'),
      'Menu positions.',
    );
    const body = menu.firstElementChild as HTMLElement;
    await waitFor(
      () => body.scrollHeight > body.clientHeight,
      'Options scroll inside the fixed material surface.',
    );
    await waitFor(
      () => !menu.getAnimations().some((animation) => animation.playState === 'running'),
      'The opening animation settles.',
    );
    const before = menu.getBoundingClientRect();
    const rim = getComputedStyle(menu, '::before').height;
    body.scrollTop = body.scrollHeight;
    menu.scrollTop = menu.scrollHeight;
    assert(body.scrollTop > 0, 'Options scroll to the end.');
    assert(
      body.scrollWidth <= body.clientWidth,
      'Full-width separators do not create horizontal scrolling.',
    );
    body.scrollLeft = body.scrollWidth;
    assert(body.scrollLeft === 0, 'The viewport cannot shift options sideways.');
    assert(menu.scrollTop === 0, 'The material host does not scroll its rim.');
    assert(
      getComputedStyle(body).backdropFilter === 'none',
      'The scroll viewport is not a second material.',
    );
    await userEvent.keyboard('{End}');
    await waitFor(
      () => document.activeElement?.textContent === 'Action 20',
      'Keyboard reaches the final action.',
    );
    const last = document.activeElement!.getBoundingClientRect();
    const after = menu.getBoundingClientRect();
    assert(
      Math.abs(before.top - after.top) < 1 && Math.abs(before.height - after.height) < 1,
      'Scrolling keeps the outer surface fixed.',
    );
    assert(
      getComputedStyle(menu, '::before').height === rim,
      'The rim retains the visible surface height.',
    );
    assert(
      last.top >= after.top && last.bottom <= after.bottom,
      'The final action is inside the visible surface.',
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() => document.activeElement === trigger, 'Escape restores trigger focus.');
    await userEvent.pointer({
      target: canvas.getByRole('button', { name: 'Context actions' }),
      keys: '[MouseRight]',
    });
    const context = await waitFor(
      () => document.querySelector<HTMLElement>('[role="menu"][data-side]'),
      'Context menu positions.',
    );
    const contextBody = context.firstElementChild as HTMLElement;
    await waitFor(
      () => contextBody.scrollHeight > contextBody.clientHeight,
      'Context options use the same inner scroll contract.',
    );
    contextBody.scrollTop = contextBody.scrollHeight;
    context.scrollTop = context.scrollHeight;
    assert(
      contextBody.scrollTop > 0 && context.scrollTop === 0,
      'Context menu keeps its material surface fixed too.',
    );
    await userEvent.keyboard('{End}');
    await waitFor(
      () => document.activeElement?.textContent === 'Context action 20',
      'Context keyboard reaches the last action.',
    );
    await userEvent.keyboard('{Escape}');
  },
};
