import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';
import { typographyVariantNames } from './design-system/resources';

const mergeClasses = extendTailwindMerge({
  extend: {
    theme: {
      text: [...typographyVariantNames],
      radius: ['control-inline', 'control', 'composite', 'surface'],
      spacing: [
        'icon-sm',
        'icon-md',
        'icon-lg',
        'icon-xl',
        'status-indicator-sm',
        'status-indicator-md',
        'progress-track',
        'content-narrow',
        'content-form',
        'content-standard',
        'content-wide',
        'content-xwide',
        'workspace-focused',
        'floating-window-collapsed',
        'floating-window-expanded',
        'control-height-inline',
        'control-height-compact',
        'control-height-default',
        'shell-footer-padding',
        'shell-footer',
        'tab-rail',
        'breadcrumb-row',
        'target-min',
        'target-touch',
        'control-padding-inline',
        'control-padding-compact',
        'control-padding-default',
        'tree-gap',
        'tree-indent',
        'tree-leaf-offset',
        'tree-name-offset',
        'tree-row-height',
        'tree-line-inset',
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return mergeClasses(clsx(inputs));
}
