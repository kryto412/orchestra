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
    env: { ...process.env, MAESTRO_CODEX: FAKE, MAESTRO_AGY: FAKE, MAESTRO_NO_AWAKE: '1', FAKE_CALLS: calls, FAKE_BRAIN: JSON.stringify(fake), ...env },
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

test('a brief too long for gemini does not stop astra', () => {
  const r = ask(setup({ brief: 'x'.repeat(25000) }), ['--brains', 'astra,gemini']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /astra: OK/);
  assert.match(r.out, /gemini: FAILED: .*24000/);
  assert.equal(r.calls.length, 1);
});

test('unknown names and Claude brains are refused with a clear reason', () => {
  assert.match(ask(setup(), ['--brains', 'banana']).out, /REFUSED: .*astra, sol, gemini/);
  assert.match(ask(setup(), ['--brains', 'opus']).out, /REFUSED: .*inside Claude/);
});
