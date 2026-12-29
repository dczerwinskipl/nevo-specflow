import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import type { AppLocale } from '../../../../i18n';
import {
  createOptionsFixture,
  workspaceIds as ids,
} from '../options/creationOptions.stories-support';
import { WorkspacePlaceSection } from './WorkspacePlaceSection';
import { ExistingSummary, MainSummary, NewSummary } from './WorkspaceTileSummaries';
import { initialWorkspaceChoice, type WorkspaceChoice } from './model/workspaceChoice';
import { revalidate } from './model/workspaceValidation';

const choice = (patch: Partial<WorkspaceChoice> = {}): WorkspaceChoice => ({
  ...initialWorkspaceChoice,
  ...patch,
});
const html = (node: React.ReactNode, locale: AppLocale = 'en') =>
  renderToStaticMarkup(<StoryLocalization locale={locale}>{node}</StoryLocalization>);
// Markup splits a sentence around the branch chip; compare the readable text.
const text = (markup: string) => {
  // Drop everything between '<' and '>' with a scanner (rendered by React, so tags are balanced).
  let readable = '';
  let inTag = false;
  for (const character of markup) {
    if (character === '<') {
      inTag = true;
    } else if (character === '>') {
      inTag = false;
    } else if (!inTag) {
      readable += character;
    }
  }

  return readable.replace(/\s+/g, ' ');
};

const newSummary = (variant: Parameters<typeof createOptionsFixture>[0], title = 'Payments') => {
  const options = createOptionsFixture(variant);
  const value = choice({ tile: 'new' });

  return html(
    <NewSummary
      options={options}
      choice={value}
      update={vi.fn()}
      errors={revalidate(value, options)}
      title={title}
      onAnnounce={vi.fn()}
      controls={{
        base: { current: null },
        target: { current: null },
        branch: { current: null },
        slug: { current: null },
      }}
      onRequestFocus={vi.fn()}
      open
      onOpenChange={vi.fn()}
    />,
  );
};

describe('Commit summary (only when the options carry `commits`)', () => {
  it('a new workspace says where the files will be committed, referring to the branch above', () => {
    const markup = text(newSummary('commits'));
    expect(markup).toContain('Branch nameChangefeature/payments');
    expect(markup).toContain('The specification files will be committed to this branch.');
    // The branch is not repeated inside the sentence.
    expect(markup).not.toContain('committed to branch');
  });

  it('shows no commit note and no protection text without `commits`', () => {
    const markup = text(newSummary('default'));
    expect(markup).not.toContain('committed to');
    expect(markup).not.toContain('protected');
  });

  it('the current folder and an existing workspace refer to the branch already selected', () => {
    const options = createOptionsFixture('commits');
    expect(text(html(<MainSummary options={options} />))).toContain(
      'The specification files will be committed to this branch.',
    );
    const existing = text(
      html(
        <ExistingSummary
          options={options}
          choice={choice({ tile: 'existing', existingWorkspaceId: ids.platform })}
          update={vi.fn()}
          errors={{}}
          controlRef={{ current: null }}
        />,
      ),
    );
    expect(existing).toContain('The specification files will be committed to this branch.');
    expect(existing.match(/feature\/platform/g)).toHaveLength(1);
    expect(text(html(<MainSummary options={createOptionsFixture()} />))).not.toContain(
      'committed to',
    );
  });

  it('is said in Polish too', () => {
    expect(text(html(<MainSummary options={createOptionsFixture('commits')} />, 'pl'))).toContain(
      'Pliki specyfikacji trafią w commicie na ten branch.',
    );
  });

  it('a protected generated branch is flagged on the branch row with the way out', () => {
    const markup = text(newSummary('new-branch-protected'));
    expect(markup).toContain('The generated branch release/payments is protected');
    expect(markup).toContain('Use your own branch name');
  });
});

describe('compact workspace facts', () => {
  it('keeps the selected long branch once and neutral facts without info icons', () => {
    const options = createOptionsFixture('commits');
    const branch = 'feature/platform/' + 'long-branch-name-'.repeat(12);
    const workspace = options.workspaces.find((w) => w.workspaceId === ids.platform)!;
    workspace.branch = branch;
    const markup = html(
      <ExistingSummary
        options={options}
        choice={choice({ tile: 'existing', existingWorkspaceId: ids.platform })}
        update={vi.fn()}
        errors={{}}
        controlRef={{ current: null }}
      />,
    );
    expect(text(markup).split(branch)).toHaveLength(2);
    expect(text(markup)).toContain('Project target:');
    expect(text(markup)).toContain('Changes and Git history will be shared.');
    expect(markup).not.toContain('lucide-info');
    expect(text(markup)).not.toContain(branch + '.');
  });

  it('keeps a warning for dirty current and existing checkouts and for a drifted target', () => {
    const current = html(<MainSummary options={createOptionsFixture('primary-dirty')} />);
    expect(text(current)).toContain('uncommitted Git changes');
    expect(current).toContain('lucide-triangle-alert');
    for (const [variant, workspaceId, consequence] of [
      ['platform-dirty', ids.platform, 'uncommitted Git changes'],
      ['pin-drift', ids.payments, 'changed its branch'],
    ] as const) {
      const markup = html(
        <ExistingSummary
          options={createOptionsFixture(variant)}
          choice={choice({ tile: 'existing', existingWorkspaceId: workspaceId })}
          update={vi.fn()}
          errors={{}}
          controlRef={{ current: null }}
        />,
      );
      expect(text(markup)).toContain(consequence);
      expect(markup).toContain('lucide-triangle-alert');
    }
  });
});

describe('protected tiles', () => {
  const section = (variant: Parameters<typeof createOptionsFixture>[0], value = choice()) =>
    text(
      html(
        <WorkspacePlaceSection
          state={{ status: 'ready', options: createOptionsFixture(variant) }}
          choice={value}
          update={vi.fn()}
          locked={false}
          onRefresh={vi.fn()}
          onAnnounce={vi.fn()}
          title="Payments"
          headingId="h"
        />,
      ),
    );

  it('names the protected branch in the tile and suggests the new workspace while another tile is active', () => {
    const markup = section('protected-primary', choice({ tile: 'existing' }));
    expect(markup).toContain(
      'The branch main is protected: Nevo does not commit there. Create the specification in a new workspace.',
    );
    expect(markup).toContain('Use New workspace');
  });

  it('offers no suggestion once the new workspace is the active tile', () => {
    expect(section('protected-primary')).not.toContain('Use New workspace');
  });

  it('shows nothing about protection without `commits`', () => {
    const markup = section('default', choice({ tile: 'main' }));
    expect(markup).not.toContain('protected');
    expect(markup).not.toContain('Use New workspace');
  });

  it('an invalid Git configuration disables New workspace with a calm message', () => {
    expect(section('git-policy-invalid')).toContain(
      'The project&#x27;s Git configuration is invalid. Check .nevo/config.yaml.',
    );
  });
});
