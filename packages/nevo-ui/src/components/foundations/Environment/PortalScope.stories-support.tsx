import { useCallback, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Button as AriaButton, Heading as AriaHeading } from 'react-aria-components';
import { Button } from '../../actions/Button';
import { DatePicker } from '../../forms/DateTime/DatePicker';
import { DateTimePicker } from '../../forms/DateTime/DateTimePicker';
import { DateRangePicker } from '../../forms/DateTime/DateRangePicker';
import { TimePicker } from '../../forms/DateTime/TimePicker';
import { PickerPopover } from '../../forms/DateTime/shared/PickerPopover';
import { Combobox, ComboboxItem } from '../../forms/Combobox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../forms/Select';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../../overlays/Menu';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '../../overlays/Menu';
import { Popover, PopoverContent, PopoverTrigger } from '../../overlays/Popover';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../overlays/Tooltip';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../../overlays/Dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../../overlays/AlertDialog';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from '../../overlays/Drawer';
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from '../../feedback/Toast';
import { AppBackground } from './Environment';

export const portalFamilies = [
  'menu',
  'context-menu',
  'popover',
  'tooltip',
  'select',
  'combobox',
  'dialog',
  'alert-dialog',
  'drawer',
  'toast',
  'date-picker',
  'date-time-picker',
  'date-range-picker',
  'time-picker',
  'legacy-picker',
] as const;
export type PortalFamily = (typeof portalFamilies)[number];
export type PortalScenario =
  | 'basic'
  | 'raw-theme'
  | 'raw-live'
  | 'live'
  | 'nested'
  | 'nested-combobox'
  | 'overflow'
  | 'caller'
  | 'default-open'
  | 'custom-container';

export interface PortalScopeFixtureProps {
  family: PortalFamily;
  scenario?: PortalScenario;
  mobile?: boolean;
}

function PortalExample({
  family,
  scenario,
  mobile,
  toggle,
  container,
}: PortalScopeFixtureProps & {
  toggle: () => void;
  container: HTMLElement | null;
}) {
  const [open, setOpen] = useState(scenario === 'default-open');
  const legacyTrigger = useRef<HTMLButtonElement>(null);
  const firstFrame = useRef(0);
  const [openChanges, setOpenChanges] = useState<boolean[]>([]);
  const firstPaintRef = useCallback((node: HTMLDivElement | null) => {
    cancelAnimationFrame(firstFrame.current);
    if (node) {
      firstFrame.current = requestAnimationFrame(() => {
        node.dataset.firstPaintTheme = node.getAttribute('data-nevo-theme') ?? 'missing';
        node.dataset.firstPaintFill = getComputedStyle(
          node.querySelector('[data-testid="scoped-action"]')!,
        ).backgroundColor;
      });
    }
  }, []);
  const panel = { 'data-testid': 'scoped-panel' };
  const trigger = <Button>Open scoped overlay</Button>;
  const body = (
    <div className="grid gap-3">
      <Button data-testid="scoped-action">Scoped action</Button>
      {(scenario === 'live' || scenario === 'raw-live') && (
        <Button variant="secondary" onClick={toggle}>
          Switch source environment
        </Button>
      )}
      {scenario === 'nested' && (
        <Popover>
          <PopoverTrigger asChild>
            <Button>Open nested overlay</Button>
          </PopoverTrigger>
          <PopoverContent className="p-4" data-testid="nested-panel">
            <Button>Nested action</Button>
          </PopoverContent>
        </Popover>
      )}
      {scenario === 'nested-combobox' && (
        <Combobox aria-label="Nested scoped combobox">
          <ComboboxItem value="one">Nested first option</ComboboxItem>
          <ComboboxItem value="two">Nested second option</ComboboxItem>
        </Combobox>
      )}
    </div>
  );
  const target = scenario === 'custom-container' ? { container } : {};

  switch (family) {
    case 'menu':
      return (
        <Menu open={open} onOpenChange={setOpen}>
          <MenuTrigger asChild>{trigger}</MenuTrigger>
          <MenuContent {...target} {...panel}>
            <MenuItem>Scoped option</MenuItem>
          </MenuContent>
        </Menu>
      );
    case 'context-menu':
      return (
        <ContextMenu onOpenChange={setOpen}>
          <ContextMenuTrigger asChild>{trigger}</ContextMenuTrigger>
          <ContextMenuContent {...target} {...panel}>
            <ContextMenuItem>Scoped option</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      );
    case 'popover':
      return (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent {...target} {...panel} aria-label="Scoped popover" className="p-4">
            {body}
          </PopoverContent>
        </Popover>
      );
    case 'tooltip':
      return (
        <TooltipProvider delayDuration={0}>
          <Tooltip open={open} onOpenChange={setOpen}>
            <TooltipTrigger asChild>{trigger}</TooltipTrigger>
            <TooltipContent {...target} {...panel}>
              Scoped tooltip
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      );
    case 'select':
      return (
        <Select defaultValue="one" open={open} onOpenChange={setOpen}>
          <SelectTrigger aria-label="Scoped select">
            <SelectValue />
          </SelectTrigger>
          <SelectContent {...target} {...panel}>
            <SelectItem value="one">Scoped option</SelectItem>
            <SelectItem value="two">Second option</SelectItem>
          </SelectContent>
        </Select>
      );
    case 'combobox':
      return (
        <Combobox aria-label="Scoped combobox">
          <ComboboxItem value="one">Scoped option</ComboboxItem>
          <ComboboxItem value="two">Second option</ComboboxItem>
        </Combobox>
      );
    case 'dialog':
      return (
        <Dialog
          {...(scenario === 'default-open' ? { defaultOpen: true } : { open })}
          onOpenChange={(next) => {
            setOpen(next);
            setOpenChanges((changes) => [...changes, next]);
          }}
        >
          {scenario === 'default-open' && (
            <>
              <output data-testid="open-changes">{JSON.stringify(openChanges)}</output>
              <Button onClick={toggle}>Switch closed source environment</Button>
            </>
          )}
          <DialogTrigger asChild>{trigger}</DialogTrigger>
          <DialogContent
            ref={scenario === 'default-open' ? firstPaintRef : undefined}
            {...target}
            {...panel}
            {...(scenario === 'caller'
              ? {
                  'data-nevo-theme': 'dark',
                  style: {
                    '--color-action-primary': '#123456',
                    '--color-action-primary-hover': '#0c2340',
                  } as CSSProperties,
                }
              : {})}
          >
            <DialogTitle>Scoped dialog</DialogTitle>
            <DialogDescription>Local environment carried across a body portal.</DialogDescription>
            {body}
          </DialogContent>
        </Dialog>
      );
    case 'alert-dialog':
      return (
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
          <AlertDialogContent {...target} {...panel}>
            <AlertDialogTitle>Scoped confirmation</AlertDialogTitle>
            <AlertDialogDescription>
              Local environment carried across a body portal.
            </AlertDialogDescription>
            <AlertDialogAction asChild>
              <Button data-testid="scoped-action">Scoped action</Button>
            </AlertDialogAction>
            <AlertDialogCancel asChild>
              <Button variant="secondary">Cancel confirmation</Button>
            </AlertDialogCancel>
          </AlertDialogContent>
        </AlertDialog>
      );
    case 'drawer':
      return (
        <Drawer open={open} onOpenChange={setOpen}>
          <DrawerTrigger asChild>{trigger}</DrawerTrigger>
          <DrawerContent {...target} {...panel} closeLabel="Close scoped drawer">
            <DrawerTitle>Scoped drawer</DrawerTitle>
            <DrawerDescription>Local environment carried across a body portal.</DrawerDescription>
            {body}
          </DrawerContent>
        </Drawer>
      );
    case 'toast':
      return (
        <ToastProvider duration={Infinity}>
          <Button onClick={() => setOpen(true)}>Open scoped overlay</Button>
          <Toast {...panel} open={open} onOpenChange={setOpen}>
            <ToastTitle>Scoped notification</ToastTitle>
            <ToastDescription>
              Declared locally; the viewport is outside this scope.
            </ToastDescription>
            <ToastClose />
          </Toast>
          {createPortal(<ToastViewport />, document.body)}
        </ToastProvider>
      );
    case 'date-picker':
    case 'date-time-picker':
    case 'date-range-picker':
    case 'time-picker': {
      const Picker =
        family === 'date-picker'
          ? DatePicker
          : family === 'date-time-picker'
            ? DateTimePicker
            : family === 'date-range-picker'
              ? DateRangePicker
              : TimePicker;

      return (
        <div data-testid="picker-control">
          <Picker
            aria-label="Scoped date"
            labels={{ dialog: 'Choose date' }}
            pickerPresentation={mobile ? 'mobile' : 'desktop'}
            defaultOpen={scenario === 'default-open'}
          />
        </div>
      );
    }

    case 'legacy-picker':
      return (
        <>
          <AriaButton ref={legacyTrigger} onPress={() => setOpen(true)}>
            Open scoped overlay
          </AriaButton>
          <PickerPopover {...panel} isOpen={open} onOpenChange={setOpen} triggerRef={legacyTrigger}>
            <AriaHeading slot="title">Scoped legacy picker</AriaHeading>
            <Button onClick={() => setOpen(false)}>Close legacy picker</Button>
          </PickerPopover>
        </>
      );
  }
}

export function PortalScopeFixture({
  family = 'menu',
  scenario = 'basic',
  mobile = false,
}: PortalScopeFixtureProps) {
  const [changed, setChanged] = useState(false);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const theme = changed ? 'dark' : 'light';
  const brand = changed ? '#7c3aed' : '#1687ff';
  const rawTheme = scenario === 'raw-theme' || scenario === 'raw-live';
  const clipped = scenario === 'overflow';
  const style = {
    '--color-action-primary': changed ? '#5b21b6' : 'color-mix(in oklab, #1687ff, black 24%)',
    '--color-action-primary-hover': changed ? '#4c1d95' : 'color-mix(in oklab, #1687ff, black 32%)',
    ...(clipped ? { transform: 'translateZ(0)', overflow: 'hidden', height: 180 } : {}),
  } as CSSProperties;

  return (
    <>
      <AppBackground
        brandPrimary={brand}
        data-nevo-theme={rawTheme ? 'dark' : theme}
        className="grid w-80 max-w-full gap-4 p-6 text-content-primary"
        style={style}
        data-testid="scope-host"
      >
        <div {...(rawTheme ? { 'data-nevo-theme': theme } : {})}>
          <div data-testid="scope-reference" className="mb-4 grid gap-2 text-content-primary">
            <span>
              Source: {brand}, {theme}
            </span>
            <Button data-testid="reference-action">Reference action</Button>
            {/* This mirrors only the caller's explicit override, under the intended theme. */}
            {scenario === 'caller' && (
              <span
                data-nevo-theme="dark"
                data-nevo-brand=""
                data-testid="caller-reference"
                className="text-content-primary"
                style={
                  {
                    '--color-action-primary': '#123456',
                    '--color-action-primary-hover': '#0c2340',
                  } as CSSProperties
                }
              >
                <Button>Caller reference</Button>
              </span>
            )}
          </div>
          <PortalExample
            key={family}
            family={family}
            scenario={scenario}
            mobile={mobile}
            toggle={() => setChanged((value) => !value)}
            container={container}
          />
        </div>
      </AppBackground>
      <div ref={setContainer} data-testid="custom-portal-container" />
    </>
  );
}
