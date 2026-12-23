import { Icon } from '@nevo/ui';
import codex from './provider-icons/codex.svg?url';
import claude from './provider-icons/claude-color.svg?url';
import antigravity from './provider-icons/antigravity-color.svg?url';
import { productIcons } from '../../../shared/product-icons';

const providerIcons: Readonly<Record<string, { url: string; kind: 'color' | 'mono' }>> = {
  codex: { url: codex, kind: 'mono' },
  claude: { url: claude, kind: 'color' },
  antigravity: { url: antigravity, kind: 'color' },
};

/**
 * `default` is the 16px inline mark; `md` the 24px mark of a Session's card in the start dialog; `lg`
 * the 28px mark that leads a choice (the start screen's agent picker); `xl` is the design system's large glyph (`Icon` `xl`).
 */
const sizeClasses = {
  default: { box: 'size-4', glyph: 'sm' },
  md: { box: 'size-6', glyph: 'md' },
  lg: { box: 'size-7', glyph: 'md' },
  xl: { box: 'size-icon-xl', glyph: 'xl' },
} as const;

/** Provider identity is supplied by the association, never inferred from its title or role. */
export function SessionProviderIcon({
  providerId,
  size = 'default',
}: {
  readonly providerId?: string;
  readonly size?: keyof typeof sizeClasses;
}) {
  const { box, glyph } = sizeClasses[size];
  const asset = providerId ? providerIcons[providerId] : undefined;
  if (!asset) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex ${box} shrink-0 items-center justify-center`}
      >
        <Icon name={productIcons.agent} size={glyph} />
      </span>
    );
  }

  if (asset.kind === 'color') {
    return (
      <img src={asset.url} alt="" aria-hidden="true" className={`${box} shrink-0 object-contain`} />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`inline-flex ${box} shrink-0 bg-current`}
      style={{
        maskImage: `url("${asset.url}")`,
        maskSize: 'contain',
        maskRepeat: 'no-repeat',
        maskPosition: 'center',
      }}
    />
  );
}
