// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { LayoutHoldProvider, useHeldWidth, useHoldLayout } from './layoutHold';

afterEach(cleanup);

let openFullWindow: (open: boolean) => void;

function FullWindow() {
  useHoldLayout();

  return <p>Full window</p>;
}

/** Content with its own state, rendered in another tree by each layout, as in `AppWorkspace`. */
function Content() {
  const [open, setOpen] = useState(false);
  openFullWindow = setOpen;

  return open ? <FullWindow /> : null;
}

function Shell({ width }: { width: number }) {
  const layout = useHeldWidth(width);

  return (
    <LayoutHoldProvider value={layout.hold}>
      <output>{layout.width}</output>
      {layout.width! >= 840 ? <section>{<Content />}</section> : <Content />}
    </LayoutHoldProvider>
  );
}

const width = () => screen.getByRole('status').textContent;

it('keeps the layout, and with it a view covering the window, until that view closes', () => {
  const { rerender } = render(<Shell width={390} />);
  act(() => openFullWindow(true));
  rerender(<Shell width={844} />);
  expect(screen.getByText('Full window')).toBeTruthy();
  expect(width()).toBe('390');

  act(() => openFullWindow(false));
  expect(width()).toBe('844');
  rerender(<Shell width={390} />);
  expect(width()).toBe('390');
});
