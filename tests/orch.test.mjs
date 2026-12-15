import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ORCH = path.join(here, '../plugins/orchestra-2-0/skills/orchestra-2-0/orch.mjs');
const FAKE = path.join(here, 'fake-agy.mjs');

// check.js passes only when src.js contains "good".
const CHECK_JS = `const s = require('fs').readFileSync('src.js', 'utf8');
if (!s.includes('good')) { console.log('want good, got ' + s); process.exit(1); }
`;

const planText = ({ files = ['src.js'], checks = ['node check.js'], shots = [] } = {}) =>
  ['## Done card', 'src.js says good', '## Steps', '1. edit src.js', '## Files', ...files.map((f) => `- ${f}`),
    '## Checks', ...checks.map((c) => `- ${c}`), ...(shots.length ? ['## Screenshots', ...shots.map((s) => `- ${s}`)] : []), ''].join('\n');

const git = (dir, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });

function makeRepo({ plan = planText(), map = '- src.js: the only source', name = 'app', extra = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-'));
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, '.orchestra'), { recursive: true });
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'core.autocrlf', 'false');
  for (const [file, content] of Object.entries({ 'src.js': 'start\n', 'check.js': CHECK_JS, ...extra })) {
    fs.writeFileSync(path.join(dir, file), content);
  }
  git(dir, 'add', '-A', '--', '.', ':!.orchestra');
  git(dir, 'commit', '-qm', 'start');
  if (plan !== null) fs.writeFileSync(path.join(dir, '.orchestra/plan.md'), plan);
  if (map !== null) fs.writeFileSync(path.join(dir, '.orchestra/map.md'), map);
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  return { dir, root, home };
}

function run(repo, script = [], args = [], env = {}) {
  const scriptFile = path.join(repo.root, 'script.json');
  const callsFile = path.join(repo.root, 'calls.jsonl');
  fs.writeFileSync(scriptFile, JSON.stringify(script));
  const r = spawnSync(process.execPath, [ORCH, ...args], {
    cwd: repo.dir,
    encoding: 'utf8',
    env: { ...process.env, ORCH_NO_AWAKE: '1', ORCH_AGY: FAKE, ORCH_HOME: repo.home, FAKE_SCRIPT: scriptFile, FAKE_CALLS: callsFile, ...env },
  });
  const calls = fs.existsSync(callsFile)
    ? fs.readFileSync(callsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : [];
  return { code: r.status, out: r.stdout + r.stderr, calls };
}

const good = { write: { 'src.js': 'good\n' } };
const bad = { write: { 'src.js': 'bad\n' } };
const prompt = (argv) => argv[argv.indexOf('-p') + 1];
const exists = (repo, f) => fs.existsSync(path.join(repo.dir, f));
const quota = {
  exit: 3,
  stderr: 'AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","error_code":429}\n',
  json: { conversation_id: 'c1', status: 'ERROR', response: '', error: 'Your AI credits balance is too low to continue.', usage: { total_tokens: 50 } },
};

// ---- preconditions

test('refuses without plan.md', () => {
  const r = run(makeRepo({ plan: null }));
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /plan\.md/);
});

test('refuses without map.md', () => {
  const r = run(makeRepo({ map: null }));
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /map\.md/);
});

test('map may say why it was skipped', () => {
  const r = run(makeRepo({ map: 'Skipped: no code yet' }), [good]);
  assert.equal(r.code, 0, r.out);
});

test('refuses a dirty tree', () => {
  const repo = makeRepo();
  fs.writeFileSync(path.join(repo.dir, 'src.js'), 'edited\n');
  const r = run(repo);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /uncommitted/);
  assert.equal(r.calls.length, 0);
});

test('refuses a plan with no checks', () => {
  const r = run(makeRepo({ plan: planText({ checks: [] }) }));
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /Checks/);
});

test('refuses a syntax-only check set', () => {
  const r = run(makeRepo({ plan: planText({ checks: ['node --check src.js'] }) }));
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /runs the code/);
});

// ---- the loop

test('passes first time', () => {
  const r = run(makeRepo(), [good]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /RESULT: PASSED/);
  assert.match(r.out, /Rounds: 0/);
  assert.match(r.out, /src\.js/);
  assert.equal(r.calls.length, 1);
});

test('passes after one fix in the same conversation', () => {
  const r = run(makeRepo(), [bad, good]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Rounds: 1/);
  const second = r.calls[1];
  assert.equal(second[second.indexOf('--conversation') + 1], 'c1');
  assert.match(prompt(second), /want good, got bad/);
});

test('fails after two fix rounds', () => {
  const r = run(makeRepo(), [bad, bad, bad]);
  assert.equal(r.code, 1, r.out);
  assert.equal(r.calls.length, 3);
  assert.match(r.out, /Failing:[\s\S]*want good/);
});

test('stops at the first failing check', () => {
  const repo = makeRepo({
    plan: planText({ checks: ['node check.js', 'node mark.js'] }),
    extra: { 'mark.js': "require('fs').writeFileSync('marker.txt', '1')" },
  });
  run(repo, [bad], ['--rounds', '0']);
  assert.equal(exists(repo, 'marker.txt'), false);
});

test('files made by checks are not blamed on agy', () => {
  const repo = makeRepo({
    plan: planText({ checks: ['node cache.js', 'node check.js'] }),
    extra: { 'cache.js': "require('fs').writeFileSync('cache.txt', String(Math.random()))" },
  });
  const r = run(repo, [bad, good]);
  assert.equal(r.code, 0, r.out);
});

test('works in a folder with a space and an apostrophe', () => {
  const r = run(makeRepo({ name: "a b's app" }), [good]);
  assert.equal(r.code, 0, r.out);
});

test('a hanging check is killed', () => {
  const repo = makeRepo({
    plan: planText({ checks: ['node hang.js'] }),
    extra: { 'hang.js': 'setInterval(() => {}, 1000)' },
  });
  const started = Date.now();
  const r = run(repo, [good], ['--rounds', '0'], { ORCH_CHECK_TIMEOUT_MS: '2000' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /timed out/);
  assert.ok(Date.now() - started < 30000);
});

test('writes one runs.jsonl line', () => {
  const repo = makeRepo();
  run(repo, [good]);
  const lines = fs.readFileSync(path.join(repo.home, 'runs.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  const row = JSON.parse(lines[0]);
  assert.deepEqual(Object.keys(row).sort(), ['date', 'files', 'map', 'minutes', 'project', 'result', 'rounds', 'tokens']);
  assert.equal(row.result, 'PASSED');
  assert.equal(row.tokens, 100);
});

test('never passes skip-permissions', () => {
  const r = run(makeRepo(), [bad, good]);
  assert.equal(r.calls.length, 2);
  assert.ok(r.calls.every((argv) => !argv.join(' ').includes('dangerously')));
});

// ---- stop conditions

test('a file outside the list stops before the checks', () => {
  const repo = makeRepo({ plan: planText({ checks: ['node mark.js'] }), extra: { 'mark.js': "require('fs').writeFileSync('marker.txt', '1')" } });
  const r = run(repo, [{ write: { 'src.js': 'good\n', 'other.js': 'x' } }]);
  assert.equal(r.code, 4, r.out);
  assert.match(r.out, /other\.js/);
  assert.equal(exists(repo, 'marker.txt'), false);
});

test('a folder entry allows files inside it', () => {
  const r = run(makeRepo({ plan: planText({ files: ['src.js', 'lib/'] }) }), [{ write: { 'src.js': 'good\n', 'lib/a.js': 'x' } }]);
  assert.equal(r.code, 0, r.out);
});

test('a gitignored .env edit is caught', () => {
  const repo = makeRepo({ extra: { '.gitignore': '.env\n' } });
  fs.writeFileSync(path.join(repo.dir, '.env'), 'A=1\n');
  const r = run(repo, [{ write: { 'src.js': 'good\n', '.env': 'A=2\n' } }]);
  assert.equal(r.code, 4, r.out);
  assert.match(r.out, /\.env/);
});

test('a commit by agy stops the run', () => {
  const r = run(makeRepo(), [{ ...good, commit: true }]);
  assert.equal(r.code, 4, r.out);
});

test('a quota error stops without retry', () => {
  const r = run(makeRepo(), [quota]);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /quota/i);
  assert.equal(r.calls.length, 1);
});

test('not signed in', () => {
  const r = run(makeRepo(), [{ exit: 1, json: { status: 'ERROR', error: 'You are not signed in.' } }]);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /sign in/i);
});

test('a denied tool stops the run', () => {
  const r = run(makeRepo(), [{ ...good, stderr: 'tool call denied: run_command\n' }]);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /denied/);
});

test('agy missing', () => {
  const r = run(makeRepo(), [], [], { ORCH_AGY: path.join(os.tmpdir(), 'no-such-agy.exe') });
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /not found/);
});

test('agy that hangs is killed', () => {
  const r = run(makeRepo(), [{ sleep: 60000 }], [], { ORCH_AGY_TIMEOUT_MS: '2000' });
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /timed out/);
});

test('no JSON output', () => {
  const r = run(makeRepo(), [{ raw: 'boom' }]);
  assert.equal(r.code, 3, r.out);
});

test('nothing changed is not a pass', () => {
  const r = run(makeRepo({ extra: { 'src.js': 'good\n' } }), [{}]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /no files changed/i);
});

// ---- the plan in the planner brief must be readable by the script

test('the example plan in planner-brief.md parses', async () => {
  const { parsePlan } = await import('../plugins/orchestra-2-0/skills/orchestra-2-0/orch.mjs');
  const doc = fs.readFileSync(path.join(here, '../plugins/orchestra-2-0/skills/orchestra-2-0/references/planner-brief.md'), 'utf8');
  const example = doc.match(/```markdown\r?\n([\s\S]*?)```/)[1];
  const plan = parsePlan(example);
  assert.ok(plan.files.length > 0);
  assert.ok(plan.checks.length > 0);
  assert.equal(plan.shots.output, '.orchestra/shots/');
});

// ---- lessons

test('lessons for this project and all are in the first prompt, others are not', () => {
  const repo = makeRepo({ name: 'MyApp' });
  fs.writeFileSync(path.join(repo.home, 'lessons.md'), '# x\n- [all] use early returns\n- [myapp] npm test needs a db\n- [video] big fonts\n');
  const r = run(repo, [good]);
  const p = prompt(r.calls[0]);
  assert.match(p, /use early returns/);
  assert.match(p, /npm test needs a db/);
  assert.doesNotMatch(p, /big fonts/);
});

test('after a fix round the summary asks for a lesson', () => {
  const r = run(makeRepo(), [bad, good]);
  assert.match(r.out, /Lesson\?: .*want good/);
});

// ---- resume

const runJson = (repo) => path.join(repo.dir, '.orchestra/run.json');

test('a quota stop keeps run.json and --resume continues the conversation and round', () => {
  const repo = makeRepo();
  const first = run(repo, [bad, quota]);
  assert.equal(first.code, 3, first.out);
  assert.ok(fs.existsSync(runJson(repo)));
  const second = run(repo, [bad, quota, good], ['--resume']);
  assert.equal(second.code, 0, second.out);
  assert.match(second.out, /Rounds: 1/);
  const argv = second.calls[2];
  assert.equal(argv[argv.indexOf('--conversation') + 1], 'c1');
  assert.match(prompt(argv), /want good, got bad/);
  assert.equal(fs.existsSync(runJson(repo)), false);
});

test('--resume still catches an out-of-list file left by a killed call', () => {
  const repo = makeRepo();
  run(repo, [quota]);
  const state = JSON.parse(fs.readFileSync(runJson(repo), 'utf8'));
  fs.writeFileSync(runJson(repo), JSON.stringify({ ...state, pending: true }));
  fs.writeFileSync(path.join(repo.dir, 'other.js'), 'x');
  const r = run(repo, [quota, good], ['--resume']);
  assert.equal(r.code, 4, r.out);
  assert.match(r.out, /other\.js/);
});

test('--resume refuses if HEAD moved', () => {
  const repo = makeRepo();
  run(repo, [quota]);
  git(repo.dir, 'commit', '--allow-empty', '-qm', 'x');
  const r = run(repo, [quota, good], ['--resume']);
  assert.equal(r.code, 2, r.out);
});

test('--resume without run.json refuses', () => {
  const r = run(makeRepo(), [good], ['--resume']);
  assert.equal(r.code, 2, r.out);
});

test('a new run with a leftover run.json refuses', () => {
  const repo = makeRepo();
  run(repo, [quota]);
  const r = run(repo, [quota, good]);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /--resume/);
});

test('a finished run removes run.json', () => {
  const repo = makeRepo();
  run(repo, [good]);
  assert.equal(fs.existsSync(runJson(repo)), false);
});

// ---- stats

test('--stats sums the usage log and skips a broken line', () => {
  const repo = makeRepo();
  const row = (result, rounds, map) => JSON.stringify({ result, rounds, map, minutes: 2, tokens: 1000 });
  fs.writeFileSync(path.join(repo.home, 'runs.jsonl'), [row('PASSED', 0, 'written'), row('PASSED', 1, 'written'), 'garbage', row('FAILED', 2, 'skipped')].join('\n'));
  const r = run(repo, [], ['--stats']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Runs: 3/);
  assert.match(r.out, /Passed: 67%/);
  assert.match(r.out, /Average fix rounds: 1\.0/);
  assert.match(r.out, /Minutes: 6/);
  assert.match(r.out, /Tokens: 3000/);
  assert.match(r.out, /With code map: 2 of 3/);
});

test('--stats with no log', () => {
  const r = run(makeRepo(), [], ['--stats']);
  assert.match(r.out, /Runs: 0/);
});

// ---- screenshots

const shotPlan = (command) => planText({ shots: [command, 'output: .orchestra/shots/'] });
const SHOT_JS = "const fs=require('fs');fs.mkdirSync('.orchestra/shots',{recursive:true});fs.writeFileSync('.orchestra/shots/home.png','x');fs.writeFileSync('.orchestra/shots/notes.txt','x')";

test('screenshot commands run after a pass and images are listed', () => {
  const r = run(makeRepo({ plan: shotPlan('node shot.js'), extra: { 'shot.js': SHOT_JS } }), [good]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Images:[^\n]*home\.png/);
  assert.doesNotMatch(r.out, /notes\.txt/);
});

test('screenshots are not taken when checks fail', () => {
  const repo = makeRepo({ plan: shotPlan('node shot.js'), extra: { 'shot.js': SHOT_JS } });
  run(repo, [bad], ['--rounds', '0']);
  assert.equal(exists(repo, '.orchestra/shots/home.png'), false);
});

test('a failing screenshot command is reported but the run stays passed', () => {
  const r = run(makeRepo({ plan: shotPlan('node nope.js') }), [good]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Screenshot failed: node nope\.js/);
});

// ---- review fixes

test('a very long check output does not crash the fix round', () => {
  const repo = makeRepo({
    plan: planText({ checks: ['node long.js'] }),
    extra: { 'long.js': "if (!require('fs').readFileSync('src.js','utf8').includes('good')) { console.log('x'.repeat(40000) + 'END'); process.exit(1); }" },
  });
  const r = run(repo, [bad, good]);
  assert.equal(r.code, 0, r.out);
  assert.ok(prompt(r.calls[1]).length < 8000);
  assert.match(prompt(r.calls[1]), /END/);
});

test('ordinary stderr mentioning permission is not a denied tool', () => {
  const r = run(makeRepo(), [{ ...good, stderr: 'Loaded settings (permission mode: default)\n' }]);
  assert.equal(r.code, 0, r.out);
});

test('file names differing only in case are allowed on Windows', { skip: process.platform !== 'win32' }, () => {
  const r = run(makeRepo({ plan: planText({ files: ['SRC.js'] }) }), [good]);
  assert.equal(r.code, 0, r.out);
});

test('a note after a backticked file or check is ignored', async () => {
  const { parsePlan } = await import('../plugins/orchestra-2-0/skills/orchestra-2-0/orch.mjs');
  const plan = parsePlan(['## Files', '- `src.js` (edit)', '- lib/a.js (new)', '- app/(group)/page.js', '## Checks', '- `npm test` (unit)'].join('\n'));
  assert.deepEqual(plan.files, ['src.js', 'lib/a.js', 'app/(group)/page.js']);
  assert.deepEqual(plan.checks, ['npm test']);
});

// ---- keep the computer awake

const orch = () => import('../plugins/orchestra-2-0/skills/orchestra-2-0/orch.mjs');

test('keep-awake is chosen per system and tied to this process', async () => {
  const { awakeCommand } = await orch();
  const [win, winArgs] = awakeCommand('win32', 4321);
  assert.equal(win, 'powershell.exe');
  assert.match(winArgs.join(' '), /SetThreadExecutionState\(\[uint32\]2147483649\)/);
  assert.match(winArgs.join(' '), /Wait-Process -Id 4321/);
  assert.deepEqual(awakeCommand('darwin', 4321), ['caffeinate', ['-i', '-w', '4321']]);
  assert.equal(awakeCommand('linux', 4321), null);
});

test('Windows accepts the keep-awake request and it ends with the process', { skip: process.platform !== 'win32' }, async () => {
  const { awakeCommand } = await orch();
  const short = spawnSync(process.execPath, ['-e', ''], {});
  assert.equal(short.status, 0);
  // A process id that has already exited: the request is made, then the wait returns at once.
  const [command, args] = awakeCommand('win32', short.pid);
  const r = spawnSync(command, args, { encoding: 'utf8', timeout: 60000 });
  assert.match(r.stdout, /awake/, r.stdout + r.stderr);
});

test('a run with keep-awake on finishes and leaves nothing waiting', () => {
  const started = Date.now();
  const r = run(makeRepo(), [good], [], { ORCH_NO_AWAKE: '' });
  assert.equal(r.code, 0, r.out);
  assert.ok(Date.now() - started < 30000);
});

// ---- choosing the Gemini model

test('ORCH_MODEL changes the model passed to agy; the default is Hydrogen Medium', () => {
  const chosen = run(makeRepo(), [good], [], { ORCH_MODEL: 'gemini-4-hydrogen-medium' });
  assert.equal(chosen.calls[0][chosen.calls[0].indexOf('--model') + 1], 'gemini-4-hydrogen-medium');
  const usual = run(makeRepo(), [good]);
  assert.equal(usual.calls[0][usual.calls[0].indexOf('--model') + 1], 'gemini-4-hydrogen-medium');
  assert.match(prompt(usual.calls[0]), /Build only the behaviour listed/);
});
