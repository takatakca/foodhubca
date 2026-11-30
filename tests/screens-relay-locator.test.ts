import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const kit = path.join(__dirname, '../deploy/screens/windows');
const ps = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const available = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { timeout: 10_000 }).status === 0;
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const common = path.join(kit, 'Screens-Common.ps1');
const localOnly = "a-synthetic-value-the-locator-must-never-output";

function isolate(run: (folder: string) => void) {
  const folder = mkdtempSync(path.join(realpathSync.native(tmpdir()), 'fh-find-screens-'));
  try { run(folder); } finally { rmSync(folder, { recursive: true, force: true }); }
}

function manifest(folder: string, count = 1) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'kit.json'), JSON.stringify({
    kitDir: kit,
    ids: Array.from({ length: count }, (_, i) => `${localOnly}-screen-${i}`),
    envFile: path.join(folder, '.env'),
  }));
  writeFileSync(path.join(folder, '.env'), `FAKE_CREDENTIAL=${localOnly}\n`);
}

function locate(folder: string, options: { explicit?: string; environment?: string; taskBody?: string; startupBody?: string } = {}) {
  const startup = path.join(folder, 'FoodHub Screens.cmd');
  const locator = path.join(folder, 'Find-Screens.ps1');
  copyFileSync(path.join(kit, 'Find-Screens.ps1'), locator);
  writeFileSync(path.join(folder, 'Screens-Common.ps1'), [
    `. ${quote(common)}`,
    `function Get-StartupCmdPath { return ${quote(startup)} }`,
  ].join('\n'), 'utf8');
  const command = [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `. ${quote(common)}`,
    `$env:LOCALAPPDATA = ${quote(folder)}`,
    `$env:FOODHUB_SCREENS_ROOT = ${quote(options.environment ?? '')}`,
    'function Get-ScheduledTask {',
    '  param($TaskName, $TaskPath)',
    `  if ($TaskName -ne 'FoodHub Screens' -or $TaskPath -ne '\\') { throw 'The query must target only the relay task.' }`,
    options.taskBody ?? '',
    '}',
    options.startupBody ?? '',
    `& ${quote(locator)} -AsJson${options.explicit ? ` -Root ${quote(options.explicit)}` : ''}`,
  ].join('\n');
  const result = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 25_000 });
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout + result.stderr).not.toContain(localOnly);
  expect(result.stdout).not.toContain('envFile');
  return JSON.parse(result.stdout);
}

const taskWithRoot = (folder: string) => [
  `$launch = Get-StartCommand -StartScript ${quote(path.join(kit, 'Start-Screens.ps1'))} -Root ${quote(folder)}`,
  '[pscustomobject]@{ Actions = @([pscustomobject]@{ Execute = $launch.file; Arguments = $launch.arguments }) }',
].join('\n');

describe.skipIf(!available && process.platform !== 'win32')('Read-only Windows relay location', () => {
  it('locates and deduplicates configured roots, including the actual encoded Startup form', () => isolate((folder) => {
    const explicit = path.join(folder, 'A quoted Task root');
    const environment = path.join(folder, 'Another local root');
    const startupRoot = path.join(folder, "Caf\u00e9 d'accueil & %TEMP%");
    const defaultRoot = path.join(folder, 'FoodHubScreens');
    manifest(explicit);
    manifest(environment, 3);
    manifest(startupRoot);
    manifest(defaultRoot);
    const startup = path.join(folder, 'FoodHub Screens.cmd');
    const result = locate(folder, {
      explicit,
      environment,
      taskBody: taskWithRoot(explicit),
      startupBody: [
        `$launch = Get-StartCommand -StartScript ${quote(path.join(kit, 'Start-Screens.ps1'))} -Root ${quote(startupRoot)} -StartupFolder`,
        `[IO.File]::WriteAllLines(${quote(startup)}, @('@echo off', 'rem Food Hub order screens.', ('start "" /min ' + $launch.file + ' ' + $launch.arguments)))`,
      ].join('\n'),
    });
    expect(result).toEqual({
      status: 'found',
      complete: true,
      candidates: [
        { root: explicit, sources: ['explicit', 'scheduled_task'], screenCount: 1 },
        { root: environment, sources: ['environment'], screenCount: 3 },
        { root: startupRoot, sources: ['startup'], screenCount: 1 },
        { root: defaultRoot, sources: ['default'], screenCount: 1 },
      ],
      findings: [],
    });
    expect(existsSync(path.join(explicit, 'watchdog.json'))).toBe(false);
  }), 30_000);

  it('distinguishes a stale launch root with no manifest from an unreadable source', () => isolate((folder) => {
    const stale = path.join(folder, 'Missing relay root');
    expect(locate(folder, { taskBody: taskWithRoot(stale) })).toEqual({
      status: 'not_found',
      complete: true,
      candidates: [],
      findings: [
        { source: 'scheduled_task', reason: 'manifest_missing', incomplete: false },
        { source: 'default', reason: 'manifest_missing', incomplete: false },
      ],
    });
    expect(existsSync(stale)).toBe(false);
  }), 30_000);

  it.each(['CmdletizationQuery_NotFound_TaskName', 'CmdletizationQuery_NotFound'])(
    'treats a missing Windows task (%s) as a checked source', (errorId) => isolate((folder) => {
      const result = locate(folder, {
        taskBody: `throw [System.Management.Automation.ErrorRecord]::new([Exception]::new('No task'), '${errorId},Get-ScheduledTask', 'ObjectNotFound', $null)`,
      });
      expect(result).toEqual({
        status: 'not_found',
        complete: true,
        candidates: [],
        findings: [{ source: 'default', reason: 'manifest_missing', incomplete: false }],
      });
    }), 30_000);

  it('keeps unknown launchers, unreadable manifests, and refused paths inconclusive without executing anything', () => isolate((folder) => {
    const defaultRoot = path.join(folder, 'FoodHubScreens');
    mkdirSync(defaultRoot);
    writeFileSync(path.join(defaultRoot, 'kit.json'), `bad-json-${localOnly}`);
    const marker = path.join(folder, 'launcher-ran');
    const unexpected = Buffer.from(`Set-Content -LiteralPath ${quote(marker)} -Value '${localOnly}'`, 'utf16le').toString('base64');
    const startup = path.join(folder, 'FoodHub Screens.cmd');
    writeFileSync(startup, `@echo off\r\nstart "" /min powershell.exe -EncodedCommand ${unexpected}\r\n`);
    const result = locate(folder, {
      explicit: '\\\\fixture.invalid\\do-not-open',
      taskBody: `throw '${localOnly}'`,
    });
    expect(result).toMatchObject({
      status: 'inconclusive',
      complete: false,
      candidates: [],
      findings: [
        { source: 'explicit', reason: 'unsupported_root', incomplete: true },
        { source: 'scheduled_task', reason: 'unavailable', incomplete: true },
        { source: 'startup', reason: 'unsupported_launcher', incomplete: true },
        { source: 'default', reason: 'manifest_unverified', incomplete: true },
      ],
    });
    expect(existsSync(marker)).toBe(false);
  }), 30_000);

  it('retains a confirmed local configuration while reporting competing unresolved sources', () => isolate((folder) => {
    const actual = path.join(folder, 'FoodHubScreens');
    manifest(actual);
    const redirect = path.join(folder, 'Linked relay root');
    symlinkSync(actual, redirect, 'junction');
    const result = locate(folder, {
      explicit: redirect,
      taskBody: `[pscustomobject]@{ Actions = @([pscustomobject]@{ Execute = 'powershell.exe'; Arguments = '-File Start-Screens.ps1' }) }`,
    });
    expect(result).toEqual({
      status: 'found',
      complete: false,
      candidates: [{ root: actual, sources: ['default'], screenCount: 1 }],
      findings: [
        { source: 'scheduled_task', reason: 'legacy_implicit_root', incomplete: true },
        { source: 'explicit', reason: 'manifest_unverified', incomplete: true },
      ],
    });
  }), 30_000);
});

// This smoke uses the native Task Scheduler. Opt in on the disposable Windows runner.
describe.skipIf(process.env.FOODHUB_TEST_WINDOWS_LOCATOR !== '1')('Portable Windows launcher', () => {
  it('locates the merchant installation from the extracted kit and preserves policy errors', () => isolate((folder) => {
    const extracted = path.join(folder, 'Extracted Food Hub kit');
    const root = path.join(folder, 'Configured Food Hub screens');
    mkdirSync(extracted);
    manifest(root, 2);
    for (const file of ['Find-Screens.cmd', 'Find-Screens.ps1', 'Screens-Common.ps1']) {
      copyFileSync(path.join(kit, file), path.join(extracted, file));
    }
    function doubleClick(policy: 'RemoteSigned' | 'Restricted') {
      return spawnSync('cmd.exe', ['/d', '/c', 'Find-Screens.cmd'], {
        cwd: extracted,
        env: { ...process.env, LOCALAPPDATA: folder, FOODHUB_SCREENS_ROOT: root, PSExecutionPolicyPreference: policy },
        encoding: 'utf8',
        input: '\r\n',
        timeout: 30_000,
      });
    }
    const found = doubleClick('RemoteSigned');
    expect(found.status, found.stdout + found.stderr).toBe(0);
    expect(found.stdout).toContain('found (all sources checked: True)');
    expect(found.stdout).toContain(root);
    expect(found.stdout).toContain('2 configured screens');
    expect(found.stdout + found.stderr).not.toContain(localOnly);
    const denied = doubleClick('Restricted');
    expect(denied.status).toBeGreaterThan(0);
    expect(denied.stdout).toContain('Le localisateur');
    expect(denied.stdout).not.toContain(root);
  }), 65_000);
});
