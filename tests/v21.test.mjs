// What 2.1 added: model choice, limits, Astra, retry, stats, undo, report, secrets, status, alert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CODEX, after, bad, content, exists, git, good, makeRepo, planText, prompt, quota, run } from './helpers.mjs';

const orch = () => import('../plugins/orchestra-2-0/skills/orchestra-2-0/orch.mjs');
const astra = { ORCH_CODEX: CODEX };
const usage = (week, hours = 90) => ({
  FAKE_USAGE: `Gemini Models\tWeekly Limit Remaining\t${week}%\t2026-12-20T11:15:55Z\nGemini Models\tFive Hour Limit Remaining\t${hours}%\t2026-12-19T12:48:34Z\n`,
});

// ---- model and thinking level

test('the plan picks the model and thinking level', () => {
  for (const [line, model] of [['helium low', 'gemini-helium-low'], ['Hydrogen XHigh', 'gemini-4-hydrogen-xhigh']]) {
    const r = run(makeRepo({ plan: planText({ model: line }) }), [good]);
    assert.equal(r.code, 0, r.out);
    assert.equal(after(r.calls[0], '--model'), model);
  }
});

test('with no model line it is Helium Medium, and ORCH_MODEL wins over the plan', () => {
  assert.equal(after(run(makeRepo(), [good]).calls[0], '--model'), 'gemini-helium-medium');
  const r = run(makeRepo({ plan: planText({ model: 'helium low' }) }), [good], [], { ORCH_MODEL: 'gemini-4-hydrogen-medium' });
  assert.equal(after(r.calls[0], '--model'), 'gemini-4-hydrogen-medium');
});

test('a model line it cannot read is refused', () => {
  const r = run(makeRepo({ plan: planText({ model: 'the big one' }) }), [good]);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /## Model/);
  assert.equal(r.calls.length, 0);
});

// ---- stronger retry

test('after the fix rounds, one more try one thinking level up with the plan and the error', () => {
  const r = run(makeRepo(), [bad, bad, bad, good]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 4);
  assert.equal(after(r.calls[3], '--model'), 'gemini-helium-high');
  assert.equal(r.calls[3].includes('--conversation'), false);
  assert.match(prompt(r.calls[3]), /## Files[\s\S]*want good, got bad/);
  // Both conversations are counted: 300 from the first, 400 from the second.
  assert.match(r.out, /Tokens: 700/);
});

test('--rounds 0 means no retry at all', () => {
  const r = run(makeRepo(), [bad, good], ['--rounds', '0']);
  assert.equal(r.code, 1, r.out);
  assert.equal(r.calls.length, 1);
});

test('the ladder ends at XHigh and never drops to the older Hydrogen', async () => {
  const { stronger } = await orch();
  assert.equal(stronger('gemini-helium-xhigh'), null);
  assert.equal(stronger('gemini-4-hydrogen-medium'), 'gemini-4-hydrogen-high');
  assert.equal(stronger('gemini-4-hydrogen-xhigh'), null);
  assert.equal(stronger('something-else'), null);
});

test('at the top level the extra try goes to Astra, once', () => {
  const xhigh = makeRepo({ plan: planText({ model: 'helium xhigh' }) });
  const r = run(xhigh, [bad, bad, bad], [], { ...astra, ORCH_NO_REVIEW: '1' }, [good]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 3);
  assert.equal(r.codex.length, 1);
  assert.ok(r.codex[0].includes('model_reasoning_effort=xhigh'));
  assert.match(r.codex[0].at(-1), /## Files[\s\S]*want good, got bad/);
  assert.match(r.out, /one more try with Astra/);

  const still = run(makeRepo({ plan: planText({ model: 'helium xhigh' }) }), [bad, bad, bad], [], { ...astra, ORCH_NO_REVIEW: '1' }, [bad, good]);
  assert.equal(still.code, 1, still.out);
  assert.equal(still.codex.length, 1);
});

test('at the top level without Astra it goes back to Claude', () => {
  const r = run(makeRepo({ plan: planText({ model: 'helium xhigh' }) }), [bad, bad, bad, good]);
  assert.equal(r.code, 1, r.out);
  assert.equal(r.calls.length, 3);
});

// ---- Gemini limits and Astra as builder

test('Astra is told nobody can answer, as builder and as reviewer', () => {
  const r = run(makeRepo(), [quota], [], { ...astra, ORCH_NO_REVIEW: '' }, [good, { answer: 'No problems found.' }]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.codex.length, 2);
  for (const call of r.codex) assert.match(call.at(-1), /^This brief comes from a script[\s\S]*Do not ask/);
});

test('a low Gemini limit warns and still runs', () => {
  const r = run(makeRepo(), [good], [], usage(12));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Gemini limit is low: 12% left/);
});

test('a used-up limit without Astra does not start', () => {
  const r = run(makeRepo(), [good], [], usage(3));
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /3% left/);
  assert.equal(r.calls.length, 0);
});

test('a used-up limit with Astra builds with Astra, at the planned level', () => {
  const r = run(makeRepo({ plan: planText({ model: 'hydrogen high' }) }), [], [], { ...astra, ...usage(80, 2), ORCH_NO_REVIEW: '1' }, [good]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 0);
  assert.equal(r.codex.length, 1);
  assert.equal(after(r.codex[0], '--sandbox'), 'workspace-write');
  assert.equal(after(r.codex[0], '-m'), 'gpt-6.3-astra');
  assert.ok(r.codex[0].includes('model_reasoning_effort=high'));
  assert.match(r.out, /Built by: astra/);
});

test('a quota error mid-run hands the job to Astra', () => {
  const r = run(makeRepo(), [quota], [], { ...astra, ORCH_NO_REVIEW: '1' }, [good]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 1);
  assert.equal(r.codex.length, 1);
  assert.match(r.out, /Astra is building/);
});

test('Astra stays inside the allowed files too', () => {
  const r = run(makeRepo(), [quota], [], { ...astra, ORCH_NO_REVIEW: '1' }, [{ write: { 'other.js': 'x' } }]);
  assert.equal(r.code, 4, r.out);
});

test('an Astra failure stops the run', () => {
  const r = run(makeRepo(), [quota], [], astra, [{ exit: 1, stderr: 'usage limit reached\n' }]);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /astra failed/);
});

// ---- Astra reviews the result

test('after a pass Astra reviews read-only and the review is saved', () => {
  const repo = makeRepo();
  const r = run(repo, [good], [], { ...astra, ORCH_NO_REVIEW: '' }, [{ answer: 'No problems found.' }]);
  assert.equal(r.code, 0, r.out);
  assert.equal(after(r.codex[0], '--sandbox'), 'read-only');
  assert.match(r.out, /Review: \.orchestra\/review\.md/);
  assert.equal(content(repo, '.orchestra/review.md'), 'No problems found.');
});

test('a failed review does not fail the run', () => {
  const r = run(makeRepo(), [good, quota], [], { ...astra, ORCH_NO_REVIEW: '' }, [{ exit: 1 }]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Review: skipped/);
});

// ---- report and per-model stats

test('a plain report says what was asked, changed and checked', () => {
  const repo = makeRepo();
  run(repo, [good]);
  const report = content(repo, '.orchestra/report.md');
  assert.match(report, /Result: PASSED/);
  assert.match(report, /src\.js says good/);
  assert.match(report, /- src\.js/);
  assert.match(report, /node check\.js/);
  assert.match(report, /gemini-helium-medium/);
});

test('--stats shows each model, and older rows without one', () => {
  const repo = makeRepo();
  const row = (model, result) => JSON.stringify({ model, result, rounds: 0, map: 'written', minutes: 2, tokens: 1000 });
  fs.writeFileSync(path.join(repo.home, 'runs.jsonl'), [row('gemini-helium-medium', 'PASSED'), row('gemini-helium-medium', 'FAILED'), row(undefined, 'PASSED')].join('\n'));
  const r = run(repo, [], ['--stats']);
  assert.match(r.out, /gemini-helium-medium: 2 runs, 50% passed, 4 min, 2000 tokens/);
  assert.match(r.out, /earlier runs: 1 runs, 100% passed/);
});

// ---- undo

test('--undo previews, --undo --yes puts it back', () => {
  const repo = makeRepo({ plan: planText({ files: ['src.js', 'lib/'] }) });
  run(repo, [{ write: { 'src.js': 'good\n', 'lib/new.js': 'x' } }]);
  const preview = run(repo, [], ['--undo']);
  assert.equal(preview.code, 0, preview.out);
  assert.match(preview.out, /restore src\.js/);
  assert.match(preview.out, /delete lib\/new\.js/);
  assert.equal(content(repo, 'src.js'), 'good\n');
  const done = run(repo, [], ['--undo', '--yes']);
  assert.equal(done.code, 0, done.out);
  assert.equal(content(repo, 'src.js'), 'start\n');
  assert.equal(exists(repo, 'lib/new.js'), false);
  assert.equal(git(repo.dir, 'status', '--porcelain').stdout.trim(), '');
});

test('--undo leaves a file you changed after the run', () => {
  const repo = makeRepo();
  run(repo, [good]);
  fs.writeFileSync(path.join(repo.dir, 'src.js'), 'mine\n');
  const r = run(repo, [], ['--undo', '--yes']);
  assert.match(r.out, /skip src\.js/);
  assert.equal(content(repo, 'src.js'), 'mine\n');
});

test('--undo never deletes a .env that was there before', () => {
  const repo = makeRepo({ extra: { '.gitignore': '.env\n' } });
  fs.writeFileSync(path.join(repo.dir, '.env'), 'A=1\n');
  run(repo, [{ write: { 'src.js': 'good\n', '.env': 'A=2\n' } }]);
  const r = run(repo, [], ['--undo', '--yes']);
  assert.match(r.out, /cannot restore \.env/);
  assert.equal(content(repo, '.env'), 'A=2\n');
});

test('--undo with nothing to undo, or after a new commit, refuses', () => {
  const repo = makeRepo();
  assert.equal(run(repo, [], ['--undo']).code, 2);
  run(repo, [good]);
  git(repo.dir, 'commit', '-qam', 'kept');
  assert.equal(run(repo, [], ['--undo', '--yes']).code, 2);
  assert.equal(content(repo, 'src.js'), 'good\n');
});

// ---- secrets

test('a committed key stops the run before anything is sent', () => {
  // Built from parts so this file does not look like it holds a key itself.
  const repo = makeRepo({ extra: { 'config.js': `const k = '${'AKIA'}${'A'.repeat(16)}';\n` } });
  const r = run(repo, [good]);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /config\.js/);
  assert.doesNotMatch(r.out, /AKIAAAAA/);
  assert.equal(r.calls.length, 0);
  assert.equal(run(repo, [good], [], { ORCH_ALLOW_SECRETS: '1' }).code, 0);
});

test('a committed .env stops the run, an example .env does not', () => {
  assert.equal(run(makeRepo({ extra: { '.env': 'A=1\n' } }), [good]).code, 2);
  assert.equal(run(makeRepo({ extra: { '.env.example': 'A=\n' } }), [good]).code, 0);
});

// ---- status and alert

test('--status reads the step of a run in progress', () => {
  const repo = makeRepo();
  assert.match(run(repo, [], ['--status']).out, /No run in progress/);
  const file = path.join(repo.dir, '.orchestra/status.json');
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, step: 'building', model: 'gemini-helium-medium', round: 1, since: Date.now() - 180000 }));
  assert.match(run(repo, [], ['--status']).out, /building with gemini-helium-medium, fix round 1, 3 min/);
  run(repo, [good]);
  assert.equal(fs.existsSync(file), false);
});

test('the alert is a Windows notification with the result, and nothing elsewhere', async () => {
  const { alertCommand } = await orch();
  const [command, args] = alertCommand('win32', 'PASSED');
  assert.equal(command, 'powershell.exe');
  assert.match(args.join(' '), /ShowBalloonTip[\s\S]*|Orchestra: PASSED/);
  assert.match(args.join(' '), /Orchestra: PASSED/);
  assert.equal(alertCommand('linux', 'PASSED'), null);
});

// ---- parallel builders

const parts = (...lines) => planText({ files: ['src.js', 'other.js'] }).replace('## Steps', ['## Parallel', ...lines, '## Steps'].join('\n'));
const used = (tokens) => ({ status: 'SUCCESS', response: 'done', usage: { total_tokens: tokens } });
const two = parts('- src.js: write good', '- `other.js`: write the other file');

test('each part gets its own builder, at the same time, told which files are its own', () => {
  // The first builder only finishes once the second one's file exists, so they must overlap.
  const r = run(makeRepo({ plan: two }), [
    { match: 'Your part: write good', waitFor: 'other.js', write: { 'src.js': 'good\n' }, json: used(100) },
    { match: 'Your part: write the other file', write: { 'other.js': 'x' }, json: used(200) },
  ], [], { ORCH_AGY_TIMEOUT_MS: '20000' });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 2);
  assert.ok(r.calls.every((argv) => !argv.includes('--conversation')));
  assert.match(r.calls.map(prompt).join('\n'), /Edit only these files: other\.js/);
  assert.match(r.out, /Builders: 2/);
  assert.match(r.out, /Tokens: 300/);
});

test('a fix after parallel building is one builder with the whole plan and the error', () => {
  const r = run(makeRepo({ plan: two }), [
    { match: 'Your part: write good', write: { 'src.js': 'bad\n' } },
    { match: 'Your part: write the other file', write: { 'other.js': 'x' } },
    good,
  ]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 3);
  assert.match(prompt(r.calls[2]), /## Files[\s\S]*want good, got bad/);
});

test('a quota error from one of the parallel builders hands the job to Astra', () => {
  const r = run(makeRepo({ plan: two }), [{ ...quota, match: 'Your part: write good' }], [], { ...astra, ORCH_NO_REVIEW: '1' }, [good]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.codex.length, 1);
});

test('parts that share a file, use an unlisted file, or are more than three are refused', () => {
  for (const lines of [['- src.js: a', '- src.js: b'], ['- src.js: a', '- nope.js: b'], ['- src.js: a', '- other.js: b', '- src.js: c', '- other.js: d']]) {
    const r = run(makeRepo({ plan: parts(...lines) }), [good]);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /## Parallel/);
  }
});
