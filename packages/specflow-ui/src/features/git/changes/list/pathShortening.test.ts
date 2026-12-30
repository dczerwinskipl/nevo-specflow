import { describe, expect, it } from 'vitest';
import { folderOf, nameOf, shortenFolder, shortenName } from './pathShortening';

/** A candidate fits when it has at most `max` characters. */
const upTo = (max: number) => (text: string) => text.length <= max;

describe('a path’s parts', () => {
  it('splits a path into its folder and file name', () => {
    expect(folderOf('src/Identity.Api/Program.cs')).toBe('src/Identity.Api/');
    expect(nameOf('src/Identity.Api/Program.cs')).toBe('Program.cs');
    expect(folderOf('README.md')).toBe('');
  });

  it('names a repository inside the checkout, whose path ends with a slash', () => {
    expect(nameOf('vendor/calendar/')).toBe('calendar');
    expect(folderOf('vendor/calendar/')).toBe('vendor/');
    expect(nameOf('calendar/')).toBe('calendar');
    expect(folderOf('calendar/')).toBe('');
  });
});

describe('shortening a folder', () => {
  const folder = 'examples/ExampleApp/NEvo.ExampleApp.Identity.Api/';

  it('keeps a folder that fits', () => {
    expect(shortenFolder(folder, upTo(100))).toBe(folder);
  });

  it('drops whole folders from the middle first', () => {
    expect(shortenFolder(folder, upTo(40))).toBe('examples/…/NEvo.ExampleApp.Identity.Api/');
  });

  it('then drops the first folder too', () => {
    expect(shortenFolder(folder, upTo(31))).toBe('…/NEvo.ExampleApp.Identity.Api/');
  });

  it('then drops words of the last folder from its left, never inside a word', () => {
    expect(shortenFolder(folder, upTo(18))).toBe('…/…Identity.Api/');
    expect(shortenFolder(folder, upTo(3))).toBe('…/');
  });
});

describe('shortening a file name', () => {
  it('keeps a name that fits', () => {
    expect(shortenName('Program.cs', upTo(20))).toBe('Program.cs');
  });

  it('cuts the middle at word boundaries and keeps the extension', () => {
    const name = 'MessagingPipelineConfiguration.cs';
    expect(shortenName(name, upTo(26))).toBe('Messaging…Configuration.cs');
    expect(shortenName(name, upTo(22))).toBe('MessagingPipeline….cs');
  });

  it('falls back to the extension alone', () => {
    expect(shortenName('MessagingPipelineConfiguration.cs', upTo(4))).toBe('….cs');
  });
});
