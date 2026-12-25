// Maestro's ask.mjs: calling the chosen brains safely.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { git, here } from './helpers.mjs';

const ASK = path.join(here, '../plugins/maestro/skills/maestro/ask.mjs');
const FAKE = path.join(here, 'fake-brain.mjs');
const ASTRA = 'gpt-6.3-astra';
const GEMINI = 'gemini-helium-high';

function setup({ brief = 'Say hello.', repo = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-test-'));
  const dir = path.join(root, 'project');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(root, 'brief.md'), brief);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  if (repo) {
    git(dir, 'init', '-q');
    git(dir, 'config', 'user.email', 't@example.com');
    git(dir, 'config', 'user.name', 't');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'start');
  }
  return { root, dir };
}

function ask({ root, dir }, args, fake = {}, env = {}) {
  const calls = path.join(root, 'calls.jsonl');
  fs.writeFileSync(calls, '');
  const r = spawnSync(process.execPath, [ASK, '--brief', path.join(root, 'brief.md'), '--out', path.join(root, 'out'), ...args], {
    cwd: dir, encoding: 'utf8',
    env: { ...process.env, MAESTRO_CODEX: FAKE, MAESTRO_AGY: FAKE, MAESTRO_NO_AWAKE: '1', MAESTRO_HOME: path.join(root, 'home'), FAKE_CALLS: calls, FAKE_BRAIN: JSON.stringify(fake), ...env },
  });
  const lines = fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const answer = (brain) => fs.readFileSync(path.join(root, 'out', `${brain}.md`), 'utf8');
  return { code: r.status, out: r.stdout + r.stderr, calls: lines, answer };
}

test('one brain answers from an empty folder, told not to ask back', () => {
  const s = setup();
  const r = ask(s, ['--brains', 'astra']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.answer('astra'), `answer from ${ASTRA}`);
  assert.match(r.out, /astra: OK .*1234 tokens/);
  assert.deepEqual(r.calls[0].files, []);
  assert.match(r.calls[0].asked, /Do not ask questions[\s\S]*Say hello\./);
  assert.equal(r.calls[0].argv[r.calls[0].argv.indexOf('--sandbox') + 1], 'read-only');
});

test('two brains run at the same time and do not see each other', () => {
  const r = ask(setup(), ['--brains', 'astra,gemini'], { [ASTRA]: { waitFor: GEMINI }, [GEMINI]: { waitFor: ASTRA } });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 2);
  assert.equal(r.calls[0].asked, r.calls[1].asked);
  assert.notEqual(r.calls[0].cwd, r.calls[1].cwd);
  assert.equal(r.answer('gemini'), `answer from ${GEMINI}`);
});

test('one failing brain is named and the other answer is kept', () => {
  const r = ask(setup(), ['--brains', 'astra,sol'], { [ASTRA]: { exit: 1, stderr: 'usage limit reached\n' } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /astra: FAILED .*usage limit/);
  assert.match(r.out, /sol: OK/);
});

test('an empty answer counts as a failure', () => {
  const r = ask(setup(), ['--brains', 'gemini'], { [GEMINI]: { answer: ' ' } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /gemini: FAILED .*empty/);
});

test('a brain that hangs is stopped', () => {
  const r = ask(setup(), ['--brains', 'astra', '--minutes', '0.02'], { [ASTRA]: { sleep: 20000 } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /astra: FAILED .*timed out/);
});

test('--effort reaches both programs', () => {
  const r = ask(setup(), ['--brains', 'astra,gemini', '--effort', 'xhigh']);
  assert.ok(r.calls.some((c) => c.argv.includes('model_reasoning_effort=xhigh')));
  assert.ok(r.calls.some((c) => c.argv.includes('gemini-helium-xhigh')));
});

test('--read runs in the project, read-only', () => {
  const s = setup({ repo: true });
  const r = ask(s, ['--brains', 'astra', '--read']);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.calls[0].files.includes('a.txt'));
  assert.equal(r.calls[0].argv[r.calls[0].argv.indexOf('--sandbox') + 1], 'read-only');
});

test('--read reports a brain that changed files anyway', () => {
  const r = ask(setup({ repo: true }), ['--brains', 'gemini', '--read'], { [GEMINI]: { write: { 'a.txt': 'b\n' } } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /changed files it was only meant to read: a\.txt/);
});

test('--work lets one brain edit and lists what changed', () => {
  const r = ask(setup({ repo: true }), ['--brains', 'astra', '--work'], { [ASTRA]: { write: { 'new.txt': 'x' } } });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls[0].argv[r.calls[0].argv.indexOf('--sandbox') + 1], 'workspace-write');
  assert.match(r.out, /Changed: new\.txt/);
  assert.match(r.calls[0].asked, /no progress notes/);
});

test('--work refuses two brains, a folder without git, and unsaved changes', () => {
  assert.match(ask(setup({ repo: true }), ['--brains', 'astra,sol', '--work']).out, /REFUSED: .*one brain/);
  assert.match(ask(setup(), ['--brains', 'astra', '--work']).out, /REFUSED: .*git/);
  const s = setup({ repo: true });
  fs.writeFileSync(path.join(s.dir, 'a.txt'), 'mine\n');
  const r = ask(s, ['--brains', 'astra', '--work']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /REFUSED: .*commit/);
  assert.equal(r.calls.length, 0);
});

test('secrets stop it before anything is sent', () => {
  const key = `sk-${'a1'.repeat(15)}`;
  const inBrief = ask(setup({ brief: `use ${key}` }), ['--brains', 'astra']);
  assert.equal(inBrief.code, 2, inBrief.out);
  assert.equal(inBrief.calls.length, 0);
  assert.equal(inBrief.out.includes(key), false);
  const s = setup({ repo: true });
  fs.writeFileSync(path.join(s.dir, '.gitignore'), '.env\n');
  fs.writeFileSync(path.join(s.dir, '.env'), 'X=1\n');
  const r = ask(s, ['--brains', 'astra', '--read']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /REFUSED: .*\.env/);
  assert.equal(ask(s, ['--brains', 'astra', '--read', '--allow-secrets']).code, 0);
  assert.equal(ask(s, ['--brains', 'astra']).code, 0);
});

test('an earlier answer is never overwritten or deleted', () => {
  const s = setup();
  ask(s, ['--brains', 'astra']);
  assert.equal(ask(s, ['--brains', 'astra'], { [ASTRA]: { exit: 1 } }).code, 1);
  const r = ask(s, ['--brains', 'astra'], { [ASTRA]: { answer: 'second' } });
  assert.equal(r.answer('astra'), `answer from ${ASTRA}`);
  assert.equal(r.answer('astra-2'), 'second');
  assert.match(r.out, /astra-2\.md/);
});

test('--work can go on from its own edits, but not over yours', () => {
  const s = setup({ repo: true });
  ask(s, ['--brains', 'astra', '--work'], { [ASTRA]: { write: { 'new.txt': 'x' } } });
  const again = ask(s, ['--brains', 'astra', '--work'], { [ASTRA]: { write: { 'new.txt': 'y' } } });
  assert.equal(again.code, 0, again.out);
  fs.writeFileSync(path.join(s.dir, 'a.txt'), 'mine\n');
  const r = ask(s, ['--brains', 'astra', '--work']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /commit/);
});

test('an ignored .env in a subfolder is found', () => {
  const s = setup({ repo: true });
  fs.writeFileSync(path.join(s.dir, '.gitignore'), '.env\n');
  fs.mkdirSync(path.join(s.dir, 'backend'));
  fs.writeFileSync(path.join(s.dir, 'backend', '.env'), 'X=1\n');
  const r = ask(s, ['--brains', 'astra', '--read']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /backend\/\.env/);
});

test('gemini may read only inside git, where a change would be seen', () => {
  const r = ask(setup(), ['--brains', 'gemini', '--read']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /REFUSED: .*git/);
  assert.equal(ask(setup(), ['--brains', 'astra', '--read']).code, 0);
});

test('a failure with a blank error is still a failure', () => {
  const r = ask(setup(), ['--brains', 'astra'], { [ASTRA]: { exit: 1, blank: true } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /astra: FAILED .*exit code 1/);
});

test('letters split between two chunks arrive whole', () => {
  const r = ask(setup(), ['--brains', 'gemini'], { [GEMINI]: { answer: '\u4f60\u597d \u049b\u0430\u043b\u0430\u0439', split: true } });
  assert.equal(r.answer('gemini'), '\u4f60\u597d \u049b\u0430\u043b\u0430\u0439');
});

test('a long brief reaches gemini whole, in a file it is allowed to open', () => {
  const s = setup({ brief: `${'x'.repeat(60000)} THE END`, repo: true });
  for (const mode of [[], ['--read'], ['--work']]) {
    const r = ask(s, ['--brains', 'gemini', ...mode]);
    assert.equal(r.code, 0, r.out);
    const { argv, asked, brief } = r.calls[0];
    assert.ok(asked.length < 24000);
    assert.match(asked, /nobody can answer you/);
    assert.match(brief, /THE END$/);
    const file = asked.match(/this file: (.+)/)[1];
    assert.equal(path.resolve(argv[argv.indexOf('--add-dir') + 1]), path.dirname(path.resolve(file)));
    assert.equal(fs.existsSync(file), false); // cleared away afterwards
  }
  assert.equal(git(s.dir, 'status', '--porcelain').stdout, '');
});

// ---- sending faults back

const faults = (s, text = 'The sum in line 2 is wrong.') => {
  const file = path.join(s.root, 'faults.md');
  fs.writeFileSync(file, text);
  return ['--faults', file];
};

test('--faults sends the brief, the last answer and the faults back to the same brain', () => {
  const s = setup();
  ask(s, ['--brains', 'gemini'], { [GEMINI]: { answer: 'first try' } });
  ask(s, ['--brains', 'gemini'], { [GEMINI]: { answer: 'second try' } });
  const r = ask(s, ['--brains', 'gemini', ...faults(s)], { [GEMINI]: { answer: 'fixed' } });
  assert.equal(r.code, 0, r.out);
  assert.match(r.calls[0].asked, /Say hello\.[\s\S]*second try[\s\S]*The sum in line 2 is wrong\./);
  assert.doesNotMatch(r.calls[0].asked, /first try/);
  assert.equal(r.answer('gemini-3'), 'fixed');
});

test('--faults needs an earlier answer from that brain and a file with something in it', () => {
  const s = setup();
  assert.match(ask(s, ['--brains', 'gemini', ...faults(s)]).out, /REFUSED: .*no earlier answer from gemini/);
  ask(s, ['--brains', 'gemini']);
  assert.match(ask(s, ['--brains', 'gemini', ...faults(s, ' ')]).out, /REFUSED: .*--faults/);
  assert.match(ask(s, ['--brains', 'gemini', '--faults', path.join(s.root, 'none.md')]).out, /REFUSED: .*--faults/);
});

// ---- who is available

const LIMIT = "You've hit your usage limit. Upgrade to Pro (https://example.com/pro) or try again at Dec 27th, 2026 10:10 AM.\n";
const USAGE = 'Gemini Models\tWeekly Limit Remaining\t52%\t2026-12-27T11:15:55Z\nGemini Models\tFive Hour Limit Remaining\t91%\t2026-12-24T15:03:56Z\n';
function status(s, env = {}) {
  const r = spawnSync(process.execPath, [ASK, '--status'], { cwd: s.dir, encoding: 'utf8', env: { ...process.env, MAESTRO_CODEX: FAKE, MAESTRO_AGY: FAKE, MAESTRO_HOME: path.join(s.root, 'home'), FAKE_USAGE: USAGE, FAKE_CALLS: path.join(s.root, 'none.jsonl'), ...env } });
  return { code: r.status, out: r.stdout + r.stderr };
}

test('--status says how much gemini has left and that nothing is known against astra', () => {
  const r = status(setup());
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /gemini: 52% left/);
  assert.match(r.out, /astra, sol: no known problem/);
});

test('--status remembers that a brain hit its limit, until it answers again', () => {
  const s = setup();
  ask(s, ['--brains', 'astra'], { [ASTRA]: { exit: 1, stderr: LIMIT } });
  assert.match(status(s).out, /astra, sol: hit the limit on [\d-]+ [\d:]+ UTC, try again at Dec 27th, 2026 10:10 AM\r?\n/);
  ask(s, ['--brains', 'sol']);
  assert.match(status(s).out, /astra, sol: no known problem/);
});

test('--status names a program that is not installed', () => {
  const missing = path.join(os.tmpdir(), 'no-such-program.exe');
  const r = status(setup(), { MAESTRO_AGY: missing, MAESTRO_CODEX: missing });
  assert.match(r.out, /gemini: not installed/);
  assert.match(r.out, /astra, sol: not installed/);
});

test('a limit is remembered even when the error goes on for long', () => {
  const s = setup();
  ask(s, ['--brains', 'astra'], { [ASTRA]: { exit: 1, stderr: `usage limit reached, try again in 2.5 hours. ${'detail '.repeat(100)}` } });
  assert.match(status(s).out, /astra, sol: hit the limit on .*try again in 2\.5 hours\r?\n/);
});

test('--status says when a program cannot be asked', () => {
  const broken = path.join(os.tmpdir(), `broken-${process.pid}.mjs`);
  fs.writeFileSync(broken, "console.error('not signed in'); process.exit(1);");
  assert.match(status(setup(), { MAESTRO_AGY: broken }).out, /gemini: could not be asked \(not signed in\)/);
});

test('--work refuses an output folder inside the project', () => {
  const s = setup({ repo: true });
  const r = ask(s, ['--brains', 'astra', '--work', '--out', path.join(s.dir, 'out')]);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /--out must be outside/);
});

test('a brain that fails for another reason is not remembered as out of limit', () => {
  const s = setup();
  ask(s, ['--brains', 'astra'], { [ASTRA]: { exit: 1, stderr: 'network down\n' } });
  assert.match(status(s).out, /astra, sol: no known problem/);
});

test('unknown names and Claude brains are refused with a clear reason', () => {
  assert.match(ask(setup(), ['--brains', 'banana']).out, /REFUSED: .*astra, sol, gemini/);
  assert.match(ask(setup(), ['--brains', 'opus']).out, /REFUSED: .*inside Claude/);
});

// ---- picking the brain by itself

function pick(s, args, env = {}) {
  const r = spawnSync(process.execPath, [ASK, ...args], { cwd: s.dir, encoding: 'utf8', env: { ...process.env, MAESTRO_CODEX: FAKE, MAESTRO_AGY: FAKE, MAESTRO_HOME: path.join(s.root, 'home'), FAKE_USAGE: USAGE, FAKE_CALLS: path.join(s.root, 'none.jsonl'), ...env } });
  return { code: r.status, out: r.stdout + r.stderr };
}

test('--pick names one brain for the kind of task, then the ones to fall back on', () => {
  const r = pick(setup(), ['--pick', 'decisions']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /PICK: astra\r?\nThen: opus, gemini/);
  assert.match(pick(setup(), ['--pick', 'code']).out, /PICK: opus/);
});

test('--pick leaves out brains without limit or program, and never picks fable', () => {
  const s = setup();
  ask(s, ['--brains', 'astra'], { [ASTRA]: { exit: 1, stderr: LIMIT } });
  const r = pick(s, ['--pick', 'decisions']);
  assert.match(r.out, /PICK: opus\r?\nThen: gemini\r?\nOut: astra \(hit the limit/);
  assert.doesNotMatch(r.out, /fable/);
  assert.match(pick(setup(), ['--pick', 'research'], { MAESTRO_AGY: path.join(os.tmpdir(), 'no-such.exe') }).out, /PICK: opus[\s\S]*Out: gemini \(not installed\)/);
});

test('--pick saves the Claude limit when little of it is left', () => {
  assert.match(pick(setup(), ['--pick', 'code', '--claude-left', '10']).out, /PICK: astra\r?\nThen: gemini, opus/);
});

test('--pick learns from recorded results', () => {
  const s = setup();
  for (let i = 0; i < 4; i++) assert.equal(pick(s, ['--record', 'decisions', 'astra', 'wrong']).code, 0);
  assert.match(pick(s, ['--pick', 'decisions']).out, /PICK: opus\r?\nThen: gemini, astra/);
  assert.match(pick(s, ['--pick', 'business']).out, /PICK: astra/);
});

test('--pick and --record refuse words they do not know', () => {
  assert.equal(pick(setup(), ['--pick', 'cooking']).code, 2);
  assert.match(pick(setup(), ['--record', 'code', 'opus', 'great']).out, /REFUSED: .*clean, fixed or wrong/);
});
