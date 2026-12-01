// Windows kit of the relay (deploy/screens/windows): the in-store PC runs one Chrome + one agent per screen.
// Always: the scripts never ask for or handle a sign-in (no Read-Host, no ConvertTo-SecureString, no "password"
// outside comments), the README has both languages and the owner's steps, the kit mirrors the generator's rules.
// When PowerShell is on PATH (Windows): the scripts parse with 0 errors, Install-Screens.ps1 -DryRun plans unique
// ports and profile folders from the example list, skips the Android screen, writes nothing, and refuses a list that
// carries a secret, like deploy/screens/generate.mjs does.
import { execFile, spawnSync } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { promisify } from 'node:util';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { chromium, type BrowserContext } from 'playwright';
// @ts-expect-error plain ESM relay module without types
import { PLATFORMS } from '../deploy/screens/generate-lib.mjs';

const KIT = path.join(__dirname, '../deploy/screens/windows');
const SCRIPTS = ['Screens-Common.ps1', 'Install-Screens.ps1', 'Start-Screens.ps1', 'Stop-Screens.ps1', 'Status-Screens.ps1'];
const EXAMPLE = path.join(__dirname, '../deploy/screens/screens.example.json');
const read = (name: string) => readFileSync(path.join(KIT, name), 'utf8');

/** powershell.exe (Windows PowerShell 5.1) when it is on PATH, else null: the parse + dry-run tests are skipped. */
function findPowerShell(): string | null {
  if (process.platform !== 'win32') return null;
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8', timeout: 30_000 });
  return r.status === 0 && Number(r.stdout.trim()) >= 5 ? 'powershell' : null;
}
const ps = findPowerShell();
const itPs = ps ? it : it.skip;
const watchdogShell = ps ?? (spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0 ? 'pwsh' : null);

function runScript(script: string, args: string[]) {
  const r = spawnSync(ps!, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(KIT, script), ...args], { encoding: 'utf8', timeout: 120_000 });
  return { status: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
}

function writeJson(file: string, value: unknown) {
  writeFileSync(file, JSON.stringify(value), 'utf8');
}

function captureEvidence(root: string, ...flags: string[]) {
  return runScript('Status-Screens.ps1', ['-EvidenceJson', '-Root', root, ...flags]);
}

type CimEvidenceRow = {
  ProcessId: number;
  Name: string;
  CommandLine: string;
  CreationDate?: string;
  ParentProcessId?: number;
};

function captureEvidenceWithCim(root: string, rows: CimEvidenceRow[], includeProbe = true) {
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const command = [
    "$ProgressPreference = 'SilentlyContinue'",
    `$fixtureRows = ConvertFrom-Json -InputObject ${quote(JSON.stringify(rows))}`,
    'function Get-CimInstance {',
    '  [CmdletBinding()]',
    '  param([string]$ClassName, [string]$Filter)',
    ...(includeProbe ? ['  [pscustomobject]@{ ProcessId = $PID; Name = "powershell.exe"; CommandLine = "fixture probe" }'] : []),
    '  foreach ($row in @($fixtureRows)) {',
    '    if ($row.PSObject.Properties["CreationDate"]) { $row.CreationDate = [DateTime]::Parse([string]$row.CreationDate) }',
    '    $row',
    '  }',
    '}',
    `& ${quote(path.join(KIT, 'Status-Screens.ps1'))} -EvidenceJson -Root ${quote(root)}`,
    'exit $LASTEXITCODE',
  ].join('\n');
  const script = path.join(path.dirname(root), 'Scoped CIM Fixture.ps1');
  writeFileSync(script, Buffer.from('\ufeff' + command, 'utf16le'));
  const r = spawnSync(ps!, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { cwd: root, encoding: 'utf8', timeout: 60_000 });
  return { status: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
}

function expectRefusedEvidence(result: ReturnType<typeof captureEvidence>, label: string) {
  expect(result.status, label).toBe(1);
  expect(result.out.trim(), label).toBe('Could not capture installed screen evidence.');
}

async function listenAtRelayPort(server: Server) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    const address = server.address();
    if (address && typeof address === 'object' && address.port <= 65000) return address.port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  throw new Error('No relay-compatible fixture port was allocated');
}

/** Code only: comments stripped (a line comment explaining the rule is allowed to name the forbidden words). */
function withoutComments(source: string): string {
  return source.replace(/<#[\s\S]*?#>/g, '').split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, '')).join('\n');
}

describe('windows kit: files and rules (always)', () => {
  it('ships the four scripts, the shared functions and the README', () => {
    for (const f of [...SCRIPTS, 'README-WINDOWS.md']) expect(existsSync(path.join(KIT, f)), f).toBe(true);
  });

  it('ships a separate opt-in evidence export on the Windows status command', () => {
    const status = withoutComments(read('Status-Screens.ps1'));
    expect(status).toMatch(/\[switch\]\s*\$EvidenceJson\b/i);
    expect(status).toMatch(/\[switch\]\s*\$AsJson\b/i);
  });

  it('never prompts, never handles a secret: no Read-Host, ConvertTo-SecureString or "password" outside comments', () => {
    for (const name of SCRIPTS) {
      const code = withoutComments(read(name));
      for (const word of ['Read-Host', 'ConvertTo-SecureString', 'password']) {
        expect(code.toLowerCase().includes(word.toLowerCase()), `${name} contains ${word}`).toBe(false);
      }
      expect(code).not.toMatch(/Get-Credential|PSCredential|Invoke-Expression|\biex\b/i);
    }
  });

  it('refuses the same secret-looking keys as the generator and shares its platform table', () => {
    const common = read('Screens-Common.ps1');
    for (const key of ['pass(word|wd)?', 'pwd', 'secret', 'token', 'api[_-]?key', 'credential', 'otp', '2fa', 'sms[_-]?code', 'cookie', 'session']) expect(common).toContain(key);
    for (const key of ['uber', 'doordash', 'skip']) {
      expect(common).toContain(`startUrl = '${PLATFORMS[key].startUrl}'`);
    }
    expect(common).toMatch(/\$script:DefaultPortBase = 9222/);
    expect(common).toMatch(/LogRotateBytes = 5MB/);
  });

  it('supports the 54-account manifest under the same screen capacity as Food Hub and the relay generator', () => {
    const common = withoutComments(read('Screens-Common.ps1'));
    const windowsLimit = Number(/\$script:MaxScreens\s*=\s*(\d+)/.exec(common)?.[1]);
    const generator = readFileSync(path.join(__dirname, '../deploy/screens/generate-lib.mjs'), 'utf8');
    const hub = readFileSync(path.join(__dirname, '../lib/foodhub/screens.ts'), 'utf8');
    const generatorLimit = Number(/export const MAX_SCREENS\s*=\s*(\d+)/.exec(generator)?.[1]);
    const hubLimit = Number(/export const MAX_SLOTS\s*=\s*(\d+)/.exec(hub)?.[1]);
    const manifest = JSON.parse(readFileSync(path.join(__dirname, '../deploy/screens/screens.54.example.json'), 'utf8'));
    expect(manifest.screens).toHaveLength(54);
    expect(windowsLimit).toBe(generatorLimit);
    expect(windowsLimit).toBe(hubLimit);
    expect(windowsLimit).toBeGreaterThanOrEqual(manifest.screens.length);
    expect(common).toMatch(/\$list\.Count -gt \$script:MaxScreens/);
  });

  it('starts Chrome with its own profile, debugging port, window and start URL (no --restore-last-session: see the comment there), never the token on a command line', () => {
    const start = read('Start-Screens.ps1');
    for (const flag of ['--user-data-dir=', '--remote-debugging-port=', '--no-first-run', '--disable-session-crashed-bubble', '--window-position=', '--window-size=', '[string]$Screen.startUrl']) expect(start).toContain(flag);
    expect(start).toMatch(/--restore-last-session is NOT used on purpose/);
    expect(withoutComments(start)).not.toContain('--restore-last-session');
    for (const env of ['FOODHUB_URL', 'FOODHUB_SCREENS_AGENT_TOKEN', 'SCREEN_ID', 'SCREEN_START_URL', 'CDP_URL', 'HEARTBEAT_SECONDS']) expect(start).toContain(env);
    expect(start).toContain('-Environment $r.env'); // the agent gets the values through its environment
    expect(start).not.toMatch(/--token|FOODHUB_SCREENS_AGENT_TOKEN=/);
    expect(start).toMatch(/IntervalSeconds = 30/);
  });

  it('passes the resolved installation root to both sign-in launchers', () => {
    const install = withoutComments(read('Install-Screens.ps1'));
    const common = withoutComments(read('Screens-Common.ps1'));
    expect(install).toContain('Register-StartupTask -StartScript $startScript -Root $root');
    expect(common).toContain('$cmd = Get-StartCommand -StartScript $StartScript -Root $Root');
    expect(common).toContain("' -Root ' + (ConvertTo-Argument $Root)");
    expect(common).toContain('$startup = Get-StartCommand -StartScript $StartScript -Root $Root -StartupFolder');
    expect(common).toContain(`$command = "& '$scriptPath' -Root '$rootPath'"`);
    expect(common).toContain("$startup.file + ' ' + $startup.arguments");
  });

  it('README: French first, then English; the 10 steps, the sign-in, Guacamole, the sign-in-page case', () => {
    const readme = read('README-WINDOWS.md');
    const fr = readme.indexOf('# Écrans de commande sur le PC Windows');
    const en = readme.indexOf('# Order screens on the store\'s Windows PC');
    expect(fr).toBeGreaterThanOrEqual(0);
    expect(en).toBeGreaterThan(fr);
    for (const part of [readme.slice(fr, en), readme.slice(en)]) {
      expect(part).toMatch(/\n10\. /);
      expect(part).toMatch(/Guacamole/);
      expect(part).toMatch(/Install-Screens\.ps1/);
      expect(part).toMatch(/Status-Screens\.ps1/);
    }
    expect(readme).toMatch(/page de connexion de la plateforme/);
    expect(readme).toMatch(/platform's sign-in page/);
    expect(readme).toMatch(/Po Poulet NDG/);
    // The guide never carries a real address, token or phone number.
    expect(readme).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/);
    expect(readme).not.toMatch(/\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/);
  });
});

describe('windows kit: PowerShell parse and dry runs (when powershell is on PATH)', () => {
  itPs('accepts all 54 account profiles without writing and refuses more than 99', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'foodhub-screens-capacity-'));
    const target = path.join(root, 'profiles');
    try {
      const manifest = path.join(__dirname, '../deploy/screens/screens.54.example.json');
      const allowed = runScript('Install-Screens.ps1', ['-DryRun', '-AsJson', '-ScreensFile', manifest, '-Root', target]);
      expect(allowed.status, allowed.out).toBe(0);
      const plan = JSON.parse(allowed.out.slice(allowed.out.indexOf('{')));
      expect(plan.screens).toHaveLength(54);
      expect(new Set(plan.screens.map((screen: { profileDir: string }) => screen.profileDir)).size).toBe(54);
      expect(new Set(plan.screens.map((screen: { port: number }) => screen.port)).size).toBe(54);
      expect(existsSync(target)).toBe(false);

      const tooMany = path.join(root, 'too-many.json');
      writeFileSync(tooMany, JSON.stringify({ screens: Array.from({ length: 100 }, (_, i) => ({ id: `screen-${i + 1}`, name: `Screen ${i + 1}`, platform: 'uber', mode: 'web' })) }));
      const refused = runScript('Install-Screens.ps1', ['-DryRun', '-AsJson', '-ScreensFile', tooMany, '-Root', target]);
      expect(refused.status, refused.out).toBe(1);
      expect(refused.out).toContain('at most 99 screens per PC');
      expect(existsSync(target)).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  itPs('every script parses with 0 errors ([Parser]::ParseFile)', () => {
    const cmd = [
      '$bad = 0;',
      `foreach ($f in Get-ChildItem -LiteralPath '${KIT.replace(/'/g, "''")}' -Filter *.ps1) {`,
      '  $t = $null; $e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$t, [ref]$e);',
      '  Write-Output ("{0}: {1}" -f $f.Name, $e.Count); $bad += $e.Count; foreach ($x in $e) { Write-Output ("  " + $x.Message) }',
      '}',
      'exit $bad',
    ].join(' ');
    const r = spawnSync(ps!, ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', timeout: 60_000 });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    for (const name of SCRIPTS) expect(r.stdout).toContain(`${name}: 0`);
  });

  itPs('Install-Screens.ps1 -DryRun plans unique ports and folders from the example, skips Android, writes nothing', () => {
    // TEMP can use an 8.3 alias on Windows; PowerShell expands it when resolving -Root.
    const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), 'foodhub-screens-'));
    const target = path.join(root, 'Food Hub Profiles');
    try {
      const r = runScript('Install-Screens.ps1', ['-DryRun', '-AsJson', '-ScreensFile', EXAMPLE, '-EnvFile', path.join(root, 'missing.env'), '-Root', target]);
      expect(r.status, r.out).toBe(0);
      const plan = JSON.parse(r.out.slice(r.out.indexOf('{')));
      expect(plan.ok).toBe(true);
      expect(plan.dryRun).toBe(true);
      expect(plan.screens.map((s: any) => s.id)).toEqual(['SCREEN_ID_UBER_1', 'SCREEN_ID_DOORDASH_1', 'SCREEN_ID_SKIP_1']);
      expect(plan.skipped.map((s: any) => s.id)).toEqual(['SCREEN_ID_DOORDASH_2']);
      const ports = plan.screens.map((s: any) => s.port);
      expect(ports).toEqual([9222, 9223, 9224]);
      expect(new Set(ports).size).toBe(ports.length);
      const dirs = plan.screens.map((s: any) => s.profileDir.toLowerCase());
      expect(new Set(dirs).size).toBe(dirs.length);
      for (const s of plan.screens) expect(s.profileDir.toLowerCase()).toContain(target.toLowerCase());
      expect(plan.envMissing).toEqual(['FOODHUB_URL', 'FOODHUB_SCREENS_AGENT_TOKEN']);
      expect(String(plan.task.method)).toMatch(/dry run/);
      expect(plan.task.registered).toBe(false);
      expect(plan.task.command).toContain(` -Root "${target}"`);
      expect(existsSync(target)).toBe(false); // nothing written
      expect(r.out).not.toMatch(/Register-ScheduledTask|npm install/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  itPs('the Startup-folder fallback preserves the custom root without registering a task', () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'foodhub-startup-'));
    const root = path.join(folder, "Food Hub d'accueil & %TEMP% Été");
    const script = path.join(folder, 'Start Screens fixture.ps1');
    const fallback = path.join(folder, 'FoodHub Screens.cmd');
    const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
    const powershell = (...args: string[]) => spawnSync(ps!, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', timeout: 30_000 });
    try {
      writeFileSync(script, 'param([string]$Root)\n[Console]::WriteLine([Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($Root)))\n');
      const arrange = [
        `. ${quote(path.join(KIT, 'Screens-Common.ps1'))}`,
        "function New-ScheduledTaskAction { throw 'Forced fallback in test' }",
        "function Register-ScheduledTask { throw 'Task registration is disabled in this test' }",
        `function Get-StartupCmdPath { return ${quote(fallback)} }`,
        `Register-StartupTask -StartScript ${quote(script)} -Root ${quote(root)} -WorkingDirectory ${quote(folder)} | ConvertTo-Json`,
      ].join('\n');
      const rendered = powershell('-EncodedCommand', Buffer.from(arrange, 'utf16le').toString('base64'));
      expect(rendered.status, rendered.stdout + rendered.stderr).toBe(0);
      expect(JSON.parse(rendered.stdout)).toMatchObject({ method: 'startupFolder', path: fallback });
      const launcher = readFileSync(fallback, 'ascii');
      expect(launcher).not.toContain('%TEMP%');
      const encoded = /-EncodedCommand ([A-Za-z0-9+/=]+)/.exec(launcher)?.[1];
      expect(encoded).toBeTruthy();
      const started = powershell('-EncodedCommand', encoded!);
      expect(started.status, started.stdout + started.stderr).toBe(0);
      expect(Buffer.from(started.stdout.trim(), 'base64').toString('utf16le')).toBe(root);
      expect(existsSync(root)).toBe(false);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  itPs('a list that carries a secret is refused with exit 1, before anything is planned', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'foodhub-screens-'));
    try {
      const cases: Array<[string, unknown, RegExp]> = [
        ['password key', { screens: [{ id: 's01', platform: 'uber', name: 'U', password: 'x' }] }, /carries a user name, a secret or a code/],
        ['email key', { screens: [{ id: 's01', platform: 'uber', name: 'U', email: 'a@b.c' }] }, /carries a user name/],
        ['token in a value', { screens: [{ id: 's01', platform: 'uber', name: 'token: abc' }] }, /carries a user name/],
        ['user in the address', { screens: [{ id: 's01', platform: 'uber', name: 'U', startUrl: 'https://u:p@merchants.ubereats.com/' }] }, /startUrl must not carry/],
        ['http address', { screens: [{ id: 's01', platform: 'uber', name: 'U', startUrl: 'http://merchants.ubereats.com/' }] }, /https/],
        ['duplicate id', { screens: [{ id: 's01', platform: 'uber', name: 'U' }, { id: 'S01', platform: 'skip', name: 'S' }] }, /used twice/],
        ['unknown platform', { screens: [{ id: 's01', platform: 'grubhub', name: 'U' }] }, /platform must be one of uber, doordash, skip/],
        ['empty', { screens: [] }, /empty/],
      ];
      for (const [label, doc, re] of cases) {
        const file = path.join(root, 'screens.json');
        writeFileSync(file, JSON.stringify(doc));
        const r = runScript('Install-Screens.ps1', ['-DryRun', '-ScreensFile', file, '-Root', path.join(root, 'r')]);
        expect(r.status, label).toBe(1);
        expect(r.out, label).toMatch(re);
      }
      expect(readdirSync(root)).toEqual(['screens.json']);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  itPs('opens the current provider portal on installation and restart while preserving custom destinations and saved profiles', () => {
    const folder = mkdtempSync(path.join(realpathSync.native(tmpdir()), 'foodhub-portal-'));
    const target = path.join(folder, 'installed');
    const manifest = path.join(folder, 'screens.json');
    const uber = 'https://merchants.ubereats.com/orders';
    const doorDash = 'https://merchant-portal.doordash.com/';
    const skip = 'https://restaurants.skipthedishes.com/';
    const oldUber = 'https://merchants.ubereats.com/manager/orders';
    const oldDoorDash = 'https://order.doordash.com';
    const cases = [
      { platform: 'uber', url: undefined, expected: uber },
      { platform: 'doordash', url: undefined, expected: doorDash },
      { platform: 'skip', url: undefined, expected: skip },
      { platform: 'uber', url: oldUber, expected: uber },
      { platform: 'uber', url: 'HTTPS://MERCHANTS.UBEREATS.COM/manager/orders/', expected: uber },
      { platform: 'doordash', url: oldDoorDash + '/', expected: doorDash },
      { platform: 'doordash', url: 'HTTPS://ORDER.DOORDASH.COM', expected: doorDash },
      { platform: 'skip', url: oldDoorDash, expected: oldDoorDash },
      ...['/restaurant', ':443/', '/?store=fixture', '/#orders'].map(suffix => ({
        platform: 'doordash', url: oldDoorDash + suffix, expected: oldDoorDash + suffix,
      })),
      { platform: 'uber', url: oldUber.replace('/manager/', '/Manager/'), expected: oldUber.replace('/manager/', '/Manager/') },
    ];
    const screens = cases.map(({ platform, url }, i) => ({ id: `fixture${i}`, platform, name: `Screen ${i}`, startUrl: url }));
    try {
      writeFileSync(manifest, JSON.stringify({ screens }));
      const install = runScript('Install-Screens.ps1', ['-NoTask', '-SkipNpm', '-ScreensFile', manifest, '-Root', target]);
      expect(install.status, install.out).toBe(0);
      const before = screens.map((screen, i) => {
        const filename = path.join(target, screen.id, 'screen.json');
        const config = JSON.parse(readFileSync(filename, 'utf8'));
        expect(config.startUrl).toBe(cases[i].expected);
        // Recreate an existing install whose stored URL still names the old portal.
        if (screen.startUrl) config.startUrl = screen.startUrl;
        const bytes = JSON.stringify(config);
        writeFileSync(filename, bytes);
        return { filename, bytes };
      });
      const profile = path.join(target, screens[3].id, 'profile', 'session-fixture.txt');
      writeFileSync(profile, 'retained');
      const start = runScript('Start-Screens.ps1', ['-DryRun', '-Root', target]);
      expect(start.status, start.out).toBe(0);
      const lines = start.out.split(/\r?\n/).filter(line => line.startsWith('WOULD START browser'));
      expect(lines).toHaveLength(cases.length);
      screens.forEach((screen, i) => {
        const line = lines.find(value => value.includes(` ${screen.id}:`));
        expect(line?.trimEnd().endsWith(` ${cases[i].expected}`), screen.id).toBe(true);
        expect(readFileSync(before[i].filename, 'utf8')).toBe(before[i].bytes);
      });
      // Model the browser for one existing profile as still running. Updating the watchdog must leave its tab alone.
      const command = [
        'function Get-CimInstance {',
        '[pscustomobject]@{ ProcessId = 4321; Name = "chrome.exe"; CommandLine = (\'chrome.exe "--user-data-dir=\' + $env:FOODHUB_TEST_PROFILE + \'"\') }',
        '}',
        "& (Join-Path $env:FOODHUB_TEST_KIT 'Start-Screens.ps1') -Root $env:FOODHUB_TEST_ROOT -DryRun",
      ].join('\n');
      const running = spawnSync(ps!, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], {
        encoding: 'utf8', timeout: 30_000,
        env: { ...process.env, FOODHUB_TEST_KIT: KIT, FOODHUB_TEST_ROOT: target, FOODHUB_TEST_PROFILE: path.dirname(profile) },
      });
      expect(running.status, running.stdout + running.stderr).toBe(0);
      expect(running.stdout).not.toMatch(/WOULD START browser\s+fixture3:/);
      expect(running.stdout).toMatch(/WOULD START browser\s+fixture5:.*https:\/\/merchant-portal\.doordash\.com\//);
      expect(readFileSync(profile, 'utf8')).toBe('retained');
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  itPs('a real install into a scratch root (-NoTask -SkipNpm) writes configs without any secret; Start/Stop/Status dry-run from them', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'foodhub-screens-'));
    const target = path.join(root, 'r');
    const envFile = path.join(root, '.env');
    writeFileSync(envFile, 'FOODHUB_URL=https://foodhub.example.test\nFOODHUB_SCREENS_AGENT_TOKEN=unit-test-token-value-never-written-anywhere-else\nSCREEN_ID_UBER_1=s01\n');
    try {
      const inst = runScript('Install-Screens.ps1', ['-NoTask', '-SkipNpm', '-ScreensFile', EXAMPLE, '-EnvFile', envFile, '-Root', target]);
      expect(inst.status, inst.out).toBe(0);
      expect(inst.out).not.toContain('unit-test-token-value');
      const configs = ['SCREEN_ID_UBER_1', 'SCREEN_ID_DOORDASH_1', 'SCREEN_ID_SKIP_1'].map((id) => JSON.parse(readFileSync(path.join(target, id, 'screen.json'), 'utf8')));
      expect(new Set(configs.map((c) => c.port)).size).toBe(3);
      expect(configs[0]).toMatchObject({ id: 'SCREEN_ID_UBER_1', port: 9222, cdpUrl: 'http://127.0.0.1:9222', envVar: 'SCREEN_ID_UBER_1', mode: 'web' });
      expect(existsSync(path.join(target, 'SCREEN_ID_DOORDASH_2'))).toBe(false);
      // No value from .env in anything written.
      const written = readdirSync(target, { recursive: true }).map((f) => path.join(target, String(f))).filter((f) => f.endsWith('.json')).map((f) => readFileSync(f, 'utf8')).join('\n');
      expect(written).not.toMatch(/unit-test-token-value|foodhub\.example\.test/);

      const start = runScript('Start-Screens.ps1', ['-DryRun', '-Root', target]);
      expect(start.status, start.out).toBe(0);
      expect(start.out).toMatch(/WOULD START browser\s+SCREEN_ID_UBER_1:.*--user-data-dir=.*--remote-debugging-port=9222 /);
      expect(start.out).toMatch(/WOULD START agent\s+SCREEN_ID_UBER_1:.*agent\.mjs --screen SCREEN_ID_UBER_1\s+\(env: CDP_URL, FOODHUB_SCREENS_AGENT_TOKEN, FOODHUB_URL, NODE_NO_WARNINGS, SCREEN_ID, SCREEN_PLATFORM, SCREEN_START_URL\)/);
      expect(start.out).not.toContain('unit-test-token-value'); // names only, never the value
      expect(start.out).toContain('Dry run: nothing was started.');

      const stop = runScript('Stop-Screens.ps1', ['-DryRun', '-Unregister', '-Root', target]);
      expect(stop.status, stop.out).toBe(0);
      expect(stop.out).toContain('Dry run: nothing was stopped.');

      const status = runScript('Status-Screens.ps1', ['-AsJson', '-Root', target]);
      expect(status.status, status.out).toBe(0);
      const s = JSON.parse(status.out.slice(status.out.indexOf('{')));
      expect(s.installed).toBe(true);
      expect(s.envMissing).toEqual([]);
      expect(s.screens.map((x: any) => [x.id, x.port, x.browserPid, x.agentPid])).toEqual([['SCREEN_ID_UBER_1', 9222, 0, 0], ['SCREEN_ID_DOORDASH_1', 9223, 0, 0], ['SCREEN_ID_SKIP_1', 9224, 0, 0]]);
      expect(status.out).not.toContain('unit-test-token-value');
      expect(existsSync(path.join(target, 'watchdog.json'))).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('windows kit: restricted installed-screen evidence (native PowerShell)', () => {
  itPs('exports exactly the active manifest rows without private kit fields or stale screens', async () => {
    const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), 'foodhub-evidence-'));
    const target = path.join(root, 'Installed Fixture');
    const manifest = path.join(root, 'local-fixture-list.json');
    const env = path.join(root, 'local-fixture-settings.env');
    const uber = { id: 'fixture-evidence-uber', platform: 'uber', name: 'Private fixture display A' };
    const door = { id: 'fixture-evidence-door', platform: 'doordash', name: 'Private fixture display B' };
    const stale = { id: 'fixture-evidence-stale', platform: 'skip', name: 'Private fixture display Stale' };
    const agentValue = 'fixture-private-agent-value';
    const logLine = 'fixture-private-last-log-line';
    const listener = createServer((socket) => socket.end());
    try {
      const port = await listenAtRelayPort(listener);
      writeFileSync(env, `FOODHUB_URL=https://fixture-owner.invalid\nFOODHUB_SCREENS_AGENT_TOKEN=${agentValue}\n`);
      const install = () => runScript('Install-Screens.ps1', ['-NoTask', '-SkipNpm', '-Root', target, '-ScreensFile', manifest, '-EnvFile', env, '-PortBase', String(port)]);
      writeJson(manifest, { screens: [stale, door, uber] });
      const initial = install();
      expect(initial.status, initial.out).toBe(0);
      writeJson(manifest, { screens: [uber, door] });
      const updated = install();
      expect(updated.status, updated.out).toBe(0);
      expect(existsSync(path.join(target, stale.id, 'screen.json'))).toBe(true);
      writeFileSync(path.join(target, 'logs', `${uber.id}.log`), logLine);
      const installedFiles = readdirSync(target, { recursive: true }).sort();
      const installedKit = readFileSync(path.join(target, 'kit.json'), 'utf8');

      const startedAt = Date.now();
      const captured = captureEvidence(target);
      expect(captured.status, captured.out).toBe(0);
      const evidence = JSON.parse(captured.out.trim());
      expect(Object.keys(evidence).sort()).toEqual(['capturedAt', 'screens']);
      expect(Date.parse(evidence.capturedAt)).toBeGreaterThanOrEqual(startedAt - 1000);
      expect(Date.parse(evidence.capturedAt)).toBeLessThanOrEqual(Date.now() + 1000);
      expect(evidence.screens).toEqual([
        { id: uber.id, installedPlatform: 'uber', observedPlatform: null, observedAt: null, browserRunning: false, agentRunning: false, portOpen: true },
        { id: door.id, installedPlatform: 'doordash', observedPlatform: null, observedAt: null, browserRunning: false, agentRunning: false, portOpen: expect.any(Boolean) },
      ]);
      for (const privateValue of [uber.name, door.name, stale.name, stale.id, agentValue, logLine, 'fixture-owner.invalid', '127.0.0.1', 'local-fixture-list.json', 'local-fixture-settings.env', 'Installed Fixture']) {
        expect(captured.out).not.toContain(privateValue);
      }
      expect(readdirSync(target, { recursive: true }).sort()).toEqual(installedFiles);
      expect(readFileSync(path.join(target, 'kit.json'), 'utf8')).toBe(installedKit);
    } finally {
      if (listener.listening) await new Promise<void>((resolve) => listener.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  itPs('observes the single merchant page of the exact installed browser using its own loopback listener', async () => {
    const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), 'foodhub-evidence-merchant-'));
    const target = path.join(root, 'Installed Fixture');
    const manifest = path.join(root, 'fixture.json');
    const screenId = 'fixture-pc-slot';
    let context: BrowserContext | undefined;
    try {
      const allocation = createServer();
      const port = await listenAtRelayPort(allocation);
      await new Promise<void>((resolve) => allocation.close(() => resolve()));
      writeJson(manifest, { screens: [{ id: screenId, platform: 'doordash', name: 'Fixture' }] });
      const install = runScript('Install-Screens.ps1', ['-NoTask', '-SkipNpm', '-Root', target, '-ScreensFile', manifest,
        '-EnvFile', path.join(root, 'absent.env'), '-PortBase', String(port)]);
      expect(install.status, install.out).toBe(0);
      const profile = path.join(target, screenId, 'profile');
      context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true,
        args: [`--remote-debugging-port=${port}`, '--host-resolver-rules=MAP * ~NOTFOUND'] });
      // Fulfil every page request in the native browser locally. No provider account is contacted.
      await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<title>Private fixture merchant</title>' }));
      const [page] = context.pages();
      await page.goto('https://merchants.ubereats.com/orders?fixture-field=private');
      const capture = () => {
        const result = captureEvidence(target);
        expect(result.status, result.out).toBe(0);
        for (const privateValue of ['Private fixture merchant', 'fixture-field', '.com', '127.0.0.1']) {
          expect(result.out).not.toContain(privateValue);
        }
        return JSON.parse(result.out.trim());
      };
      const observed = capture();
      expect(observed.screens).toMatchObject([{ id: screenId, installedPlatform: 'doordash', observedPlatform: 'ubereats',
        browserRunning: true, portOpen: true }]);
      expect(observed.screens[0]).not.toHaveProperty('platform');
      expect(Date.parse(observed.screens[0].observedAt)).toBeLessThanOrEqual(Date.parse(observed.capturedAt));

      // Exercise the files in the portable download too: its launcher must preserve the observed
      // provider after reassignment instead of presenting the installation label as current evidence.
      const extracted = path.join(root, 'Extracted locator');
      mkdirSync(extracted);
      const files: string[] = JSON.parse(read('locator-files.json'));
      for (const file of files) copyFileSync(path.join(KIT, file), path.join(extracted, file));
      const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
      appendFileSync(path.join(extracted, 'Screens-Common.ps1'), [
        '', 'function Get-ScheduledTask {}',
        `function Get-StartupCmdPath { return ${quote(path.join(root, 'Absent fixture Startup.cmd'))} }`, '',
      ].join('\n'));
      const configPath = path.join(target, screenId, 'screen.json');
      const configBefore = readFileSync(configPath, 'utf8');
      const launched = spawnSync(ps!, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        path.join(extracted, 'Check-Screens.ps1')], { encoding: 'utf8', timeout: 30_000,
        env: { ...process.env, LOCALAPPDATA: root, FOODHUB_SCREENS_ROOT: target } });
      expect(launched.status, launched.stdout + launched.stderr).toBe(0);
      const reports = readdirSync(extracted).filter(file => /^FoodHub-Screen-Evidence-.*\.json$/.test(file));
      expect(reports).toHaveLength(1);
      const reportText = readFileSync(path.join(extracted, reports[0]), 'utf8');
      const report = JSON.parse(reportText);
      expect(report.screens).toEqual([{ id: screenId, installedPlatform: 'doordash', observedPlatform: 'ubereats',
        observedAt: expect.any(String), browserRunning: true, agentRunning: false, portOpen: true }]);
      expect(Date.parse(report.screens[0].observedAt)).toBeLessThanOrEqual(Date.parse(report.capturedAt));
      for (const privateValue of [target, 'Private fixture merchant', 'fixture-field', '.com', '127.0.0.1']) {
        expect(reportText).not.toContain(privateValue);
      }
      expect(readFileSync(configPath, 'utf8')).toBe(configBefore);

      const nearby = captureEvidenceWithCim(target, [{ ProcessId: 881002, Name: 'chrome.exe',
        CommandLine: `chrome.exe "--user-data-dir=${profile}" --remote-debugging-port=${port}` }]);
      expect(nearby.status, nearby.out).toBe(0);
      expect(JSON.parse(nearby.out).screens[0]).toMatchObject({ browserRunning: true, portOpen: true,
        observedPlatform: null, observedAt: null }); // Matching flags but another PID owns the listening port.
      const second = await context.newPage();
      await second.goto('https://merchant-portal.doordash.com/');
      expect(capture().screens[0]).toMatchObject({ observedPlatform: null, observedAt: null });
      await second.close();
      await page.goto('https://merchants.ubereats.com/login');
      expect(capture().screens[0]).toMatchObject({ observedPlatform: null, observedAt: null });
      await page.goto('https://restaurants.skipthedishes.com/');
      expect(capture().screens[0]).toMatchObject({ observedPlatform: 'skip' });
      await page.goto('https://merchant-portal.doordash.com.example.test/internal');
      expect(capture().screens[0]).toMatchObject({ observedPlatform: null, observedAt: null });
    } finally {
      await context?.close();
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);

  itPs('correlates only this kit’s browser and agent and refuses ambiguous or incomplete process scans', () => {
    const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), 'foodhub-evidence-cim-'));
    const target = path.join(root, 'Installed Fixture');
    const id = 'SCREEN_ID_UBER_1';
    try {
      const fixture = runScript('Install-Screens.ps1', ['-NoTask', '-SkipNpm', '-Root', target, '-ScreensFile', EXAMPLE, '-EnvFile', path.join(root, 'missing.env')]);
      expect(fixture.status, fixture.out).toBe(0);
      const kit = JSON.parse(readFileSync(path.join(target, 'kit.json'), 'utf8'));
      const config = JSON.parse(readFileSync(path.join(target, id, 'screen.json'), 'utf8'));
      const startCommand = `powershell.exe -NoProfile -File "${path.join(kit.kitDir, 'Start-Screens.ps1')}"`;
      const watchdog: CimEvidenceRow = {
        ProcessId: 881001, Name: 'powershell.exe', CreationDate: new Date(Date.now() - 10_000).toISOString(),
        CommandLine: `${startCommand} -Root "${target}"`,
      };
      writeJson(path.join(target, 'watchdog.json'), { pid: watchdog.ProcessId, root: target, startedAt: new Date(Date.now() - 1000).toISOString() });
      const browser: CimEvidenceRow = {
        ProcessId: 881002, Name: 'chrome.exe',
        CommandLine: `chrome.exe "--user-data-dir=${config.profileDir}" --remote-debugging-port=${config.port}`,
      };
      const agent: CimEvidenceRow = {
        ProcessId: 881003, ParentProcessId: watchdog.ProcessId, Name: 'node.exe',
        CommandLine: `node.exe "${path.join(kit.agentDir, 'agent.mjs')}" --screen ${id}`,
      };
      const decoy: CimEvidenceRow = {
        ProcessId: 881004, Name: 'msedge.exe',
        CommandLine: `msedge.exe "--user-data-dir=${config.profileDir}-other" --remote-debugging-port=${config.port}`,
      };
      const tracked = [watchdog, browser, agent, decoy];
      const capture = captureEvidenceWithCim(target, tracked);
      expect(capture.status, capture.out).toBe(0);
      const evidence = JSON.parse(capture.out.trim());
      expect(evidence.screens.map((screen: { id: string; browserRunning: boolean; agentRunning: boolean }) => [screen.id, screen.browserRunning, screen.agentRunning])).toEqual([
        [id, true, true], ['SCREEN_ID_DOORDASH_1', false, false], ['SCREEN_ID_SKIP_1', false, false],
      ]);
      expectRefusedEvidence(captureEvidenceWithCim(target, [...tracked, { ...browser, ProcessId: 881005 }]), 'duplicate browser attribution');
      expectRefusedEvidence(captureEvidenceWithCim(target, [...tracked, { ...agent, ProcessId: 881006, ParentProcessId: 991001 }]), 'same agent identifier under another parent');
      expectRefusedEvidence(captureEvidenceWithCim(target, tracked, false), 'partial scan without the probe');
      expectRefusedEvidence(captureEvidenceWithCim(target, [...tracked, { ...decoy, CommandLine: '' }]), 'partial scan with an unreadable worker');
      const captureWithWatchdogCommand = (CommandLine: string) => captureEvidenceWithCim(target, [{ ...watchdog, CommandLine }, browser, agent, decoy]);
      for (const option of ['-S', '-Sc', '-ScreensF', '-ScreensFile']) {
        expectRefusedEvidence(captureWithWatchdogCommand(`${watchdog.CommandLine} ${option} "${EXAMPLE}"`), `watchdog using a planned list via ${option}`);
      }
      for (const relative of ['.', `${path.parse(target).root.slice(0, 2)}.`]) {
        expectRefusedEvidence(captureWithWatchdogCommand(`${startCommand} -Root "${relative}"`), `ambiguous watchdog root ${relative}`);
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 90_000);

  itPs('rejects absent, malformed, duplicate, and partial installed manifests without revealing their contents', () => {
    const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), 'foodhub-evidence-'));
    const target = path.join(root, 'Installed Fixture');
    const kitFile = path.join(target, 'kit.json');
    const active = 'SCREEN_ID_UBER_1';
    try {
      expectRefusedEvidence(captureEvidence(target), 'missing kit.json');
      const fixture = runScript('Install-Screens.ps1', ['-NoTask', '-SkipNpm', '-Root', target, '-ScreensFile', EXAMPLE, '-EnvFile', path.join(root, 'absent.env')]);
      expect(fixture.status, fixture.out).toBe(0);
      const valid = JSON.parse(readFileSync(kitFile, 'utf8'));
      writeFileSync(kitFile, '{ unreadable fixture');
      expectRefusedEvidence(captureEvidence(target), 'invalid JSON');
      const invalidIds = [
        ['missing ids', undefined],
        ['null ids', null],
        ['scalar ids', active],
        ['invalid ID in array', ['fixture invalid id']],
        ['case-insensitive duplicate', [active, active.toLowerCase()]],
        ['second installed config missing', [active, 'fixture-missing-screen']],
      ] as const;
      for (const [label, ids] of invalidIds) {
        writeJson(kitFile, { ...valid, ids });
        expectRefusedEvidence(captureEvidence(target), label);
      }
      writeJson(kitFile, valid);
      const configFile = path.join(target, 'SCREEN_ID_DOORDASH_1', 'screen.json');
      const config = JSON.parse(readFileSync(configFile, 'utf8'));
      writeJson(configFile, { ...config, id: 'fixture-mismatched-config-id' });
      expectRefusedEvidence(captureEvidence(target), 'manifest/config ID mismatch after one valid screen');
      writeJson(configFile, { ...config, mode: 'android' });
      expectRefusedEvidence(captureEvidence(target), 'invalid installed mode after one valid screen');
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 60_000);

  itPs('rejects planned or legacy output flags and accepts a genuine empty installed manifest', () => {
    const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), 'foodhub-evidence-empty-'));
    try {
      writeJson(path.join(root, 'kit.json'), { ids: [] });
      expectRefusedEvidence(captureEvidence(root, '-ScreensFile', EXAMPLE), 'alternate or planned screen list');
      expectRefusedEvidence(captureEvidence(root, '-AsJson'), 'legacy JSON output flag');
      const captured = captureEvidence(root);
      expect(captured.status, captured.out).toBe(0);
      const evidence = JSON.parse(captured.out.trim());
      expect(evidence).toEqual({ capturedAt: expect.any(String), screens: [] });
      expect(Number.isFinite(Date.parse(evidence.capturedAt))).toBe(true);
      expect(readdirSync(root)).toEqual(['kit.json']);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 60_000);
});


it.skipIf(!watchdogShell)('cold-starts only the assigned provider in the existing profile and leaves running browsers alone', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'foodhub-cold-start-'));
  const custom = 'https://store.example.test/orders';
  const token = 'fixture-relay-token';
  const id = 'test-hub-slot';
  const original = { ok: true, commands: [], unknown: [] };
  const calls: Array<{ path?: string; auth?: string; body: string }> = [];
  let reply: Record<string, unknown> = original;
  let status = 200;
  const server = createHttpServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ path: req.url, auth: req.headers.authorization, body });
    res.writeHead(status, { 'content-type': 'application/json', ...(status === 302 ? { location: '/redirect-target' } : {}) });
    res.end(JSON.stringify(reply));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    const configPath = path.join(root, 'local-slot', 'screen.json');
    const profile = path.join(root, 'local-slot', 'profile');
    mkdirSync(profile, { recursive: true });
    const marker = path.join(profile, 'test-marker');
    writeFileSync(marker, 'existing profile');
    const envFile = path.join(root, '.env');
    const captured = path.join(root, 'browser.json');
    const attached = path.join(root, 'agent.json');
    const config = {
      id: 'local-slot', name: 'Fixture', platform: 'doordash', envVar: 'SCREEN_ID_LOCAL_SLOT',
      port: 0, profileDir: profile, startUrl: custom, window: { x: 0, y: 0, width: 700, height: 500 },
      logPath: path.join(root, 'logs', 'local-slot.log'),
    };
    // Reserve an ephemeral port for choosing the slot, then release it before starting the fixture.
    const probe = createHttpServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    config.port = (probe.address() as { port: number }).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    writeFileSync(configPath, JSON.stringify(config));
    writeFileSync(path.join(root, 'kit.json'), JSON.stringify({ ids: [config.id], envFile, agentDir: path.resolve(KIT, '../agent') }));
    writeFileSync(path.join(root, 'Start-Screens.ps1'), read('Start-Screens.ps1'));
    // Exercise the normal watchdog entry point, with no merchant browser or agent process started on this machine.
    writeFileSync(path.join(root, 'Screens-Common.ps1'), read('Screens-Common.ps1') + `
function Get-RunningWatchdog { param($Root) return 0 }
function Find-Browser { return 'fixture-browser' }
function Find-NodeExe { return 'fixture-agent' }
function Get-RelayProcesses {
  $profile = $env:FOODHUB_TEST_PROFILE
  $port = [int]$env:FOODHUB_TEST_PORT
  switch ($env:FOODHUB_TEST_RUNNING) {
    'no' { return }
    'other-profile' { $profile += '-old' }
    'other-port' { $port++ }
    'other-profile-and-port' { $profile += '-old'; $port++ }
  }
  $line = 'chrome.exe --user-data-dir="' + $profile + '" --remote-debugging-port=' + $port + ' --homepage="https://example.test/?fixture=' + $env:FOODHUB_TEST_PROFILE + '"'
  return [pscustomobject]@{Name='chrome.exe'; ProcessId=10; CommandLine=$line}
}
function Start-ChildProcess {
  param($FilePath, $ArgumentList, $Environment, $WorkingDirectory, [switch]$CaptureOutput)
  if ($FilePath -eq 'fixture-browser') { Write-JsonFile $env:FOODHUB_TEST_CAPTURE $ArgumentList }
  if ($FilePath -eq 'fixture-agent') { Write-JsonFile $env:FOODHUB_TEST_ATTACH $Environment.CDP_URL }
  return [pscustomobject]@{Id=15; StandardOutput=[IO.StringReader]::new(''); StandardError=[IO.StringReader]::new('')}
}
`);
    async function launch({ hub = base, configured = true, running = 'no', dry = false } = {}) {
      writeFileSync(envFile, `FOODHUB_URL=${hub}\nFOODHUB_SCREENS_AGENT_TOKEN=${configured ? token : ''}\nSCREEN_ID_LOCAL_SLOT=${id}\n`);
      rmSync(captured, { force: true });
      rmSync(attached, { force: true });
      const result = await promisify(execFile)(watchdogShell!, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        path.join(root, 'Start-Screens.ps1'), '-Once', '-Root', root, ...(dry ? ['-DryRun'] : [])], {
        env: { ...process.env, FOODHUB_TEST_CAPTURE: captured, FOODHUB_TEST_ATTACH: attached,
          FOODHUB_TEST_PROFILE: profile, FOODHUB_TEST_PORT: String(config.port), FOODHUB_TEST_RUNNING: running },
        timeout: 20_000,
      });
      expect(result.stdout + result.stderr).not.toContain(token);
      if (!existsSync(captured)) return null;
      const args = JSON.parse(readFileSync(captured, 'utf8')) as string[];
      expect(args).toContain('--user-data-dir=' + profile);
      expect(args).toContain('--remote-debugging-port=' + config.port);
      expect(args.join(' ')).not.toContain(token);
      return args.at(-1);
    }

    reply = { ...original, assignment: { id, platform: 'ubereats', origin: 'https://merchants-beta.ubereats.com' } };
    expect(await launch()).toBe('https://merchants.ubereats.com/orders');
    expect(calls).toEqual([{ path: '/api/foodhub/screens/heartbeat', auth: 'Bearer ' + token, body: expect.any(String) }]);
    expect(JSON.parse(calls[0].body)).toEqual({ assignmentFor: id, screens: [] });
    reply = { ...original, assignment: { id, platform: 'doordash', origin: 'https://merchant-portal.doordash.com' } };
    expect(await launch()).toBe(custom);
    reply = original;
    expect(await launch()).toBe(custom); // Older hub, before assignment discovery.
    for (const assignment of [
      null, { id, platform: 'other', origin: null }, { id: 'elsewhere', platform: 'ubereats', origin: null },
      { id, platform: 'ubereats', origin: 'https://merchant-portal.doordash.com' },
      { id, platform: 'ubereats', origin: 'https://merchants.ubereats.com/private' },
    ]) {
      reply = { ...original, assignment };
      expect(await launch()).toBe('about:blank');
    }
    reply = { ok: true }; // A malformed response must not be mistaken for the old contract.
    expect(await launch()).toBe('about:blank');
    status = 302;
    expect(await launch()).toBe('about:blank');
    expect(calls.some((call) => call.path === '/redirect-target')).toBe(false);
    expect(await launch({ hub: `http://127.0.0.1:${config.port}` })).toBe('about:blank');
    status = 200;
    reply = original;
    // A similarly named profile on another port can coexist, even when a URL argument mentions our profile.
    expect(await launch({ running: 'other-profile-and-port' })).toBe(custom);
    const requests = calls.length;
    expect(await launch({ running: 'yes' })).toBeNull();
    expect(JSON.parse(readFileSync(attached, 'utf8'))).toBe(`http://127.0.0.1:${config.port}`);
    for (const running of ['other-port', 'other-profile']) {
      expect(await launch({ running })).toBeNull();
      expect(existsSync(attached)).toBe(false);
    }
    expect(await launch({ dry: true })).toBeNull();
    expect(await launch({ configured: false })).toBe(custom);
    expect(await launch({ hub: 'http://foodhub.example.test' })).toBe('about:blank');
    writeFileSync(configPath, JSON.stringify({ ...config, port }));
    expect(await launch()).toBeNull(); // The port belongs to our fixture HTTP server, not the assigned browser.
    expect(existsSync(attached)).toBe(false);
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({ ...config, port });
    writeFileSync(configPath, JSON.stringify(config));
    expect(calls).toHaveLength(requests);
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual(config);
    expect(readFileSync(marker, 'utf8')).toBe('existing profile');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
}, 100_000);
