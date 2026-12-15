import { renderToStaticMarkup } from 'react-dom/server';
import { AlarmClock } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { iconAssetRef } from '../../../design-system/resources';
import { Icon, isIconName } from './Icon';
import { IconButton } from '../../actions/IconButton';

describe('Icon', () => {
  it('renders any statically imported Lucide icon with DS accessibility and sizing', () => {
    const markup = renderToStaticMarkup(
      <Icon aria-label="Schedule" decorative={false} name={AlarmClock} />,
    );
    expect(markup).toContain('<svg');
    expect(markup).toContain('aria-label="Schedule"');
    expect(markup).toContain('size-icon-md');
    const button = renderToStaticMarkup(<IconButton aria-label="Schedule" icon={AlarmClock} />);
    expect(button).toContain('aria-label="Schedule"');
    expect(button).toContain('<svg');
  });

  it('renders the registered Save glyph with its design resource identity', () => {
    const markup = renderToStaticMarkup(<Icon name="save" />);
    expect(markup).toContain('<svg');
    expect(markup).toContain('aria-hidden="true"');
    expect(iconAssetRef('save', 'md')).toBe('Icon/save/md');
  });

  it('registers the list glyph (a table of contents) with its design resource identity', () => {
    const markup = renderToStaticMarkup(<Icon name="list" />);
    expect(markup).toContain('<svg');
    expect(iconAssetRef('list', 'md')).toBe('Icon/list/md');
  });

  it('registers the item action glyphs (named for the action) with their design resource identity', () => {
    const actions = [
      'edit',
      'rename',
      'move',
      'upload',
      'download',
      'classify',
      'unlink',
      'wrap',
      'actual-size',
      'show-path',
      'undo',
      'image',
      'file-binary',
      'filter',
      'book-open',
      'network',
      'server',
      'list-ordered',
      'file-check',
      'book-user',
      'panels-top-left',
      'panel-right',
      'pin',
      'zoom-in',
      'zoom-out',
      'zoom-fit',
      'fullscreen',
    ] as const;
    for (const name of actions) {
      expect(renderToStaticMarkup(<Icon name={name} />)).toContain('<svg');
      expect(iconAssetRef(name, 'sm')).toBe(`Icon/${name}/sm`);
    }
  });

  it('registers the On hold and Cannot start status glyphs', () => {
    expect(renderToStaticMarkup(<Icon name="circle-pause" />)).toContain('<svg');
    expect(iconAssetRef('circle-pause', 'md')).toBe('Icon/circle-pause/md');
    expect(isIconName('ban')).toBe(true);
    expect(renderToStaticMarkup(<Icon name="ban" />)).toContain('<svg');
  });

  it('registers the start glyph', () => {
    expect(renderToStaticMarkup(<Icon name="circle-play" />)).toContain('<svg');
    expect(iconAssetRef('circle-play', 'sm')).toBe('Icon/circle-play/sm');
  });

  it('registers the open checklist glyph beside the met one', () => {
    expect(renderToStaticMarkup(<Icon name="circle" />)).toContain('<svg');
    expect(iconAssetRef('circle', 'sm')).toBe('Icon/circle/sm');
  });

  it('tells a registered glyph name from data apart from an unknown one', () => {
    expect(isIconName('tag')).toBe(false);
    expect(isIconName('classify')).toBe(true);
    expect(isIconName('toString')).toBe(false);
    expect(isIconName(undefined)).toBe(false);
  });

  it('separates decorative and semantic icon accessibility', () => {
    const decorative = renderToStaticMarkup(<Icon name="branch" />);
    const semantic = renderToStaticMarkup(
      <Icon aria-label="Repository branch" decorative={false} name="branch" />,
    );
    expect(decorative).toContain('aria-hidden="true"');
    expect(decorative).not.toContain('aria-label');
    expect(semantic).toContain('aria-label="Repository branch"');
    expect(semantic).not.toContain('aria-hidden');
  });
});
