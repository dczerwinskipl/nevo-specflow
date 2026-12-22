// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { retainStartScrollCapacity } from './retainStartScrollCapacity';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('borrows only exactly missing measured capacity from an explicitly owned host, then restores it', () => {
  const viewport = document.createElement('div');
  const content = document.createElement('div');
  content.dataset.startScrollContent = '';
  content.style.setProperty('min-height', '8px', 'important');
  const composer = document.createElement('div');
  viewport.append(content, composer);
  document.body.append(viewport);
  vi.spyOn(composer, 'getBoundingClientRect').mockReturnValue({
    top: 500,
    bottom: 700,
    left: 0,
    right: 400,
    x: 0,
    y: 500,
    width: 400,
    height: 200,
    toJSON() {
      return {};
    },
  });
  const height = () => Math.max(500, Number.parseFloat(content.style.minHeight) || 0);
  // The host currently has 500px of content allocation plus a 200px docked composer.
  Object.defineProperties(viewport, {
    clientHeight: { value: 700 },
    scrollHeight: { get: () => height() + 200 },
  });
  vi.spyOn(content, 'getBoundingClientRect').mockImplementation(() => ({
    top: 0,
    bottom: height(),
    left: 0,
    right: 400,
    x: 0,
    y: 0,
    width: 400,
    height: height(),
    toJSON() {
      return {};
    },
  }));
  const capacity = retainStartScrollCapacity(viewport)!;
  expect(content.style.minHeight).toBe('8px');
  capacity.ensure(42);
  expect(content.style.minHeight).toBe('542px');
  expect(viewport.scrollHeight - viewport.clientHeight).toBe(42);
  capacity.ensure(42);
  expect(content.style.minHeight).toBe('542px');
  capacity.ensure(50);
  expect(viewport.scrollHeight - viewport.clientHeight).toBe(50);
  capacity.release();
  expect(content.style.minHeight).toBe('8px');
  expect(content.style.getPropertyPriority('min-height')).toBe('important');
});

it('never changes an arbitrary scroll host or a host that already has enough range', () => {
  const viewport = document.createElement('div');
  const content = document.createElement('div');
  viewport.append(content);
  document.body.append(viewport);
  expect(retainStartScrollCapacity(viewport)).toBeUndefined();
  content.dataset.startScrollContent = '';
  Object.defineProperties(viewport, { clientHeight: { value: 300 }, scrollHeight: { value: 600 } });
  retainStartScrollCapacity(viewport)!.ensure(100);
  expect(content.style.minHeight).toBe('');
});

it('includes real blank host slack before creating the requested manual scroll range', () => {
  const viewport = document.createElement('div');
  const content = document.createElement('div');
  content.dataset.startScrollContent = '';
  viewport.append(content);
  document.body.append(viewport);
  const height = () => Math.max(520, Number.parseFloat(content.style.minHeight) || 0);
  Object.defineProperties(viewport, {
    clientHeight: { value: 545 },
    scrollHeight: { get: () => Math.max(545, height()) },
  });
  vi.spyOn(content, 'getBoundingClientRect').mockImplementation(() => ({
    top: 0,
    bottom: height(),
    left: 0,
    right: 400,
    x: 0,
    y: 0,
    width: 400,
    height: height(),
    toJSON() {
      return {};
    },
  }));
  const capacity = retainStartScrollCapacity(viewport)!;
  capacity.ensure(32);
  expect(content.style.minHeight).toBe('577px');
  expect(viewport.scrollHeight - viewport.clientHeight).toBe(32);
  capacity.release();
  expect(content.style.minHeight).toBe('');
});
