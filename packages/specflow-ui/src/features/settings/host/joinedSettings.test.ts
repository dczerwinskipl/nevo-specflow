import type { Setting } from '@nevo/specflow-contracts/settings';
import { describe, expect, it } from 'vitest';
import { joinedSettings } from './joinedSettings';

const project = <T>(value: T): Setting<T> => ({ value, source: 'project' });
const byDefault = <T>(value: T): Setting<T> => ({ value, source: 'default' });
const host = <T>(value: T, projectValue?: T): Setting<T> => ({
  value,
  source: 'local',
  ...(projectValue === undefined ? {} : { projectValue }),
});

const address = (name: Setting<string>, port: Setting<number>) =>
  joinedSettings(name, port, 'in use', (first, second) =>
    [first, second].filter((part) => part !== undefined).join(':'),
  );

describe('a value made of two settings', () => {
  it('has the source of the strongest part', () => {
    expect(address(byDefault('127.0.0.1'), byDefault(4318)).source).toBe('default');
    expect(address(project('127.0.0.1'), byDefault(4318)).source).toBe('project');
    expect(address(project('127.0.0.1'), host(443)).source).toBe('local');
  });

  it('never gives a value of the host as the project’s', () => {
    expect(address(host('0.0.0.0', '127.0.0.1'), project(4318)).projectValue).toBe(
      '127.0.0.1:4318',
    );
    expect(address(host('0.0.0.0', '127.0.0.1'), byDefault(4318)).projectValue).toBe(
      '127.0.0.1:4318',
    );
    // Only the host sets the port.
    expect(address(host('0.0.0.0', '127.0.0.1'), host(443)).projectValue).toBe('127.0.0.1');
    expect(address(host('0.0.0.0'), host(443, 4318)).projectValue).toBe('4318');
  });

  it('has no project value when the host wins over none', () => {
    expect(address(host('0.0.0.0'), project(4318))).toEqual({ value: 'in use', source: 'local' });
  });
});
