import type { Setting } from '@nevo/specflow-contracts/settings';
import { describe, expect, it } from 'vitest';
import { joinedSettings } from './joinedSettings';

const project = <T>(value: T, defaultValue?: T): Setting<T> => ({
  value,
  source: 'project',
  ...(defaultValue === undefined ? {} : { defaultValue }),
});
const byDefault = <T>(value: T): Setting<T> => ({ value, source: 'default' });
const host = <T>(value: T, projectValue?: T, defaultValue?: T): Setting<T> => ({
  value,
  source: 'local',
  ...(projectValue === undefined ? {} : { projectValue }),
  ...(defaultValue === undefined ? {} : { defaultValue }),
});

const address = (name: Setting<string>, port: Setting<number>) =>
  joinedSettings(
    [name, port] as const,
    'in use',
    (first, second) => `${first ?? '?'}:${second ?? '?'}`,
  );

describe('a value made of two settings', () => {
  it('has the source of the strongest part', () => {
    expect(address(byDefault('127.0.0.1'), byDefault(4318)).source).toBe('default');
    expect(address(project('127.0.0.1'), byDefault(4318)).source).toBe('project');
    expect(address(project('127.0.0.1'), host(443)).source).toBe('local');
  });

  it('takes a part a level does not set from the one below, never from the host', () => {
    expect(address(host('0.0.0.0', '127.0.0.1'), project(4318)).projectValue).toBe(
      '127.0.0.1:4318',
    );
    expect(address(host('0.0.0.0', '127.0.0.1'), byDefault(4318)).projectValue).toBe(
      '127.0.0.1:4318',
    );
    expect(address(host('0.0.0.0', undefined, 'localhost'), project(443)).projectValue).toBe(
      'localhost:443',
    );
    // Only the host sets the port, and it has no default: the project's own half is still said.
    expect(address(host('0.0.0.0', '127.0.0.1'), host(443)).projectValue).toBe('127.0.0.1:?');
    expect(address(host('0.0.0.0'), host(443, 4318)).projectValue).toBe('?:4318');
  });

  it('has a refused project value when a part of it is refused', () => {
    const refused = { value: 443, source: 'local', projectRefused: true } as const;
    expect(address(project('127.0.0.1'), refused)).toEqual({
      value: 'in use',
      source: 'local',
      projectRefused: true,
    });
  });

  it('has a default when a part has one', () => {
    expect(address(host('0.0.0.0', 'a', 'localhost'), project(443, 4318)).defaultValue).toBe(
      'localhost:4318',
    );
    expect(address(project('a', 'localhost'), byDefault(4318)).defaultValue).toBe('localhost:4318');
    expect(address(project('a'), project(443, 4318)).defaultValue).toBe('?:4318');
    expect(address(project('a'), project(443)).defaultValue).toBeUndefined();
  });

  it('has no project value when the project sets neither part', () => {
    expect(address(host('0.0.0.0', undefined, 'localhost'), byDefault(4318))).toEqual({
      value: 'in use',
      source: 'local',
      defaultValue: 'localhost:4318',
    });
  });
});
