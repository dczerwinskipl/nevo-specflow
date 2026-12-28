import { describe, expect, it } from 'vitest';

import { powershellScript } from './command-shell';

const path =
  'C:\\tools;C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\;C:\\Program Files\\PowerShell\\7';
const windows = String.raw`"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"`;

describe('the script of a Codex command approval', () => {
  // `command` values recorded with Codex 0.167.0-alpha.3.2 on Windows, ids shortened.
  it.each([
    [
      `${windows} -NoProfile -Command 'nevo-specflow workflow brief S'`,
      'nevo-specflow workflow brief S',
    ],
    [
      String.raw`${windows} -NoProfile -Command "cd 'C:\\work\\spec'; nevo-specflow docs find x"`,
      String.raw`cd 'C:\work\spec'; nevo-specflow docs find x`,
    ],
    [
      String.raw`${windows} -NoProfile -Command "nevo-specflow notes add X --title 'it''s \"a\" title'"`,
      `nevo-specflow notes add X --title 'it''s "a" title'`,
    ],
    [
      `${windows} -NoProfile -Command 'nevo-specflow workflow brief\nnevo-specflow docs find x'`,
      'nevo-specflow workflow brief\nnevo-specflow docs find x',
    ],
    // One word of several quoted parts.
    [`${windows} -NoProfile -Command "echo '"'^a$'"' b"`, "echo '^a$' b"],
    [
      String.raw`"c:\\program files\\powershell\\7\\PWSH.EXE" -NoProfile -Command 'nevo-specflow docs find x'`,
      'nevo-specflow docs find x',
    ],
  ])('reads %j', (command, script) => expect(powershellScript(command, path)).toBe(script));

  it.each([
    // A profile runs first and may change what the command name means.
    `${windows} -Command 'nevo-specflow workflow brief'`,
    String.raw`"C:\\Windows\\system32\\cmd.exe" /c 'nevo-specflow workflow brief'`,
    String.raw`"C:\\Program Files\\Git\\usr\\bin\\bash.exe" -lc 'nevo-specflow workflow brief'`,
    // Not the system's PowerShell.
    String.raw`"C:\\work\\spec\\powershell.exe" -NoProfile -Command 'nevo-specflow workflow brief'`,
    String.raw`"C:\\tools\\..\\work\\pwsh.exe" -NoProfile -Command 'nevo-specflow workflow brief'`,
    String.raw`"C:\\tools\\fake-pwsh.exe" -NoProfile -Command 'nevo-specflow workflow brief'`,
    "powershell.exe -NoProfile -Command 'nevo-specflow workflow brief'",
    String.raw`".\\powershell.exe" -NoProfile -Command 'nevo-specflow workflow brief'`,
    // Another form than the one Codex writes.
    `${windows} -NoProfile -EncodedCommand 'bmV2bw=='`,
    `${windows} -NoProfile -File 'nevo-specflow.ps1'`,
    `${windows} -NoProfile -Command nevo-specflow workflow brief`,
    `${windows} -NoProfile -ExecutionPolicy Bypass -Command 'nevo-specflow workflow brief'`,
    `${windows} -NoProfile -Command 'nevo-specflow workflow brief'; calc`,
    `${windows} -NoProfile -Command 'nevo-specflow workflow brief' > out.txt`,
    `${windows} -NoProfile -Command`,
    'nevo-specflow workflow brief',
    '<command included NUL byte>',
    '',
  ])('does not read %j', (command) => expect(powershellScript(command, path)).toBeUndefined());

  it('trusts no shell without a PATH directory that holds it', () => {
    const command = `${windows} -NoProfile -Command 'nevo-specflow workflow brief'`;
    expect(powershellScript(command, '')).toBeUndefined();
    expect(
      powershellScript(command, '.;Windows\\System32\\WindowsPowerShell\\v1.0'),
    ).toBeUndefined();
  });
});
