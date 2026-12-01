import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

const reportFiles = ['Check-Screens.cmd', 'Check-Screens.ps1', 'Find-Screens.ps1', 'Screens-Common.ps1', 'Status-Screens.ps1'];

function installSnapshotFixture(folder: string, platform: string) {
  const id = 'fixture-screen';
  const screen = path.join(folder, id);
  mkdirSync(screen, { recursive: true });
  const kitDir = process.platform === 'win32' ? folder : 'C:\\FoodHub';
  writeFileSync(path.join(folder, 'kit.json'), JSON.stringify({ ids: [id], kitDir, agentDir: kitDir, portBase: 65431 }));
  writeFileSync(path.join(screen, 'screen.json'), JSON.stringify({ id, mode: 'web', platform, profileDir: path.join(screen, 'profile'),
    port: 65431, cdpUrl: 'http://127.0.0.1:65431', title: localOnly }));
  writeFileSync(path.join(folder, '.env'), localOnly);
  writeFileSync(path.join(screen, 'agent.log'), localOnly);
}

function capture(folder: string, options: { first?: boolean; second?: boolean; incomplete?: boolean; choice?: string; failCim?: boolean } = {}) {
  const extracted = path.join(folder, 'Extracted kit');
  const first = path.join(folder, 'First relay');
  const second = path.join(folder, 'FoodHubScreens');
  mkdirSync(extracted);
  for (const file of reportFiles) copyFileSync(path.join(kit, file), path.join(extracted, file));
  // Redirect the Startup folder on the disposable fixture as in the locator-only tests above.
  appendFileSync(path.join(extracted, 'Screens-Common.ps1'), `\nfunction Get-StartupCmdPath { return ${quote(path.join(folder, 'Fixture Startup.cmd'))} }\n`);
  if (options.first) installSnapshotFixture(first, 'uber');
  if (options.second) installSnapshotFixture(second, 'skip');
  const command = [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `$env:LOCALAPPDATA = ${quote(folder)}`,
    `$env:FOODHUB_SCREENS_ROOT = ${quote(first)}`,
    // Use a deterministic scheduler and process view in this synthetic Windows session.
    `function Get-ScheduledTask { ${options.incomplete ? "throw 'Fixture discovery unavailable'" : ''} }`,
    `function Get-CimInstance { ${options.failCim ? "throw 'Fixture process view unavailable'" : "[pscustomobject]@{ ProcessId = $PID; Name = 'powershell.exe' }"} }`,
    `function Read-Host { [Console]::WriteLine('fixture-explicit-selection'); return ${quote(options.choice ?? '')} }`,
    `& ${quote(path.join(extracted, 'Check-Screens.ps1'))}`,
    'exit $LASTEXITCODE',
  ].join('\n');
  const result = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], { timeout: 25_000, encoding: 'utf8' });
  const output = result.stdout + result.stderr;
  expect(output).not.toContain(localOnly);
  const files = readdirSync(extracted).filter(file => !reportFiles.includes(file));
  const records = files.map(file => {
    expect(file).toMatch(/^FoodHub-Screen-Evidence-\d{8}-\d{6}-\d{3}\.json$/);
    const text = readFileSync(path.join(extracted, file), 'utf8');
    expect(text).not.toContain(localOnly);
    expect(text).not.toContain(folder);
    return JSON.parse(text);
  });
  return { status: result.status, output, records };
}

describe.skipIf(!available && process.platform !== 'win32')('Local process snapshot in the portable kit', () => {
  it.each([
    { first: true, second: false, incomplete: false, choice: '', platform: 'uber', prompt: false },
    { first: true, second: true, incomplete: false, choice: '2', platform: 'skip', prompt: true },
    { first: true, second: false, incomplete: true, choice: '1', platform: 'uber', prompt: true },
  ])('saves the minimal snapshot for the selected installation ($platform, prompt=$prompt)', options => isolate(folder => {
    const result = capture(folder, options);
    expect(result.status, result.output).toBe(0);
    expect(result.output.includes('fixture-explicit-selection')).toBe(options.prompt);
    expect(result.records).toEqual([{ capturedAt: expect.any(String), screens: [{ id: 'fixture-screen', installedPlatform: options.platform,
      observedPlatform: null, observedAt: null, browserRunning: false, agentRunning: false, portOpen: expect.any(Boolean) }] }]);
  }), 30_000);

  it.each([
    { first: false, second: false }, { first: true, second: true, choice: '' },
    { first: true, incomplete: true, choice: '7' }, { first: true, failCim: true },
  ])('leaves no report for an absent, unselected or unreadable installation', options => isolate(folder => {
    const result = capture(folder, options);
    expect(result.status, result.output).toBe(1);
    expect(result.records).toEqual([]);
  }), 30_000);
});

describe.skipIf(process.env.FOODHUB_TEST_WINDOWS_LOCATOR !== '1')('Portable Windows snapshot launcher', () => {
  it('runs from the extracted folder, writes one report and respects local script policy', () => isolate(folder => {
    const extracted = path.join(folder, 'Extracted kit');
    const root = path.join(folder, 'Installed relay');
    mkdirSync(extracted);
    for (const file of reportFiles) copyFileSync(path.join(kit, file), path.join(extracted, file));
    installSnapshotFixture(root, 'doordash');
    // The double-click path runs actual Windows PowerShell 5.1 with a synthetic process view.
    appendFileSync(path.join(extracted, 'Screens-Common.ps1'), [
      '', 'function Get-CimInstance { [pscustomobject]@{ ProcessId = $PID; Name = "powershell.exe" } }',
      'function Get-ScheduledTask {}', `function Get-StartupCmdPath { ${quote(path.join(folder, 'Fixture Startup.cmd'))} }`, '',
    ].join('\n'));
    const run = (policy: string) => spawnSync('cmd.exe', ['/d', '/c', 'Check-Screens.cmd'], {
      cwd: extracted, env: { ...process.env, LOCALAPPDATA: folder, FOODHUB_SCREENS_ROOT: root, PSExecutionPolicyPreference: policy },
      encoding: 'utf8', input: '\r\n', timeout: 30_000,
    });
    const result = run('RemoteSigned');
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toContain('Local snapshot:');
    const files = readdirSync(extracted).filter(file => file.endsWith('.json'));
    expect(files).toHaveLength(1);
    const contents = readFileSync(path.join(extracted, files[0]), 'utf8');
    expect(JSON.parse(contents).screens).toEqual([{ id: 'fixture-screen', installedPlatform: 'doordash',
      observedPlatform: null, observedAt: null, browserRunning: false, agentRunning: false, portOpen: expect.any(Boolean) }]);
    expect(contents).not.toContain(localOnly);
    expect(run('Restricted').status).toBeGreaterThan(0);
    expect(readdirSync(extracted).filter(file => file.endsWith('.json'))).toEqual(files);
    expect(readFileSync(path.join(extracted, files[0]), 'utf8')).toBe(contents);
  }), 65_000);
});
