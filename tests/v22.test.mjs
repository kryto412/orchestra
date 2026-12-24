// What 2.2 added: all failures at once, retry of one cut-off builder, Gemini review, fixing a review, choosing the planner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CODEX, after, bad, content, exists, good, makeRepo, planText, prompt, quota, run } from './helpers.mjs';

const reviewOn = { ORCH_NO_REVIEW: '' };
const astra = { ORCH_CODEX: CODEX };
const REVIEW = 'Review the uncommitted changes';
const says = (response, more = {}) => ({ match: REVIEW, json: { conversation_id: 'r1', status: 'SUCCESS', response, usage: { total_tokens: 7 } }, ...more });

// ---- every failing check in one round

const needs = (word) => `if (!require('fs').readFileSync('src.js','utf8').includes('${word}')) { console.log('missing ${word}'); process.exit(1); }`;

test('all failing checks go to the builder in one round', () => {
  const repo = makeRepo({ plan: planText({ checks: ['node one.js', 'node two.js', 'node ok.js'] }), extra: { 'one.js': needs('good'), 'two.js': needs('nice'), 'ok.js': '' } });
  const r = run(repo, [bad, { write: { 'src.js': 'good nice\n' } }]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Rounds: 1/);
  assert.match(prompt(r.calls[1]), /node one\.js[\s\S]*missing good[\s\S]*node two\.js[\s\S]*missing nice/);
  assert.doesNotMatch(prompt(r.calls[1]), /node ok\.js/);
});

test('many long failures still fit in one prompt, each with its end', () => {
  const files = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`c${n}.js`, `if (!require('fs').readFileSync('src.js','utf8').includes('good')) { console.log('x'.repeat(40000) + 'END${n}'); process.exit(1); }`]));
  const r = run(makeRepo({ plan: planText({ checks: Object.keys(files).map((f) => `node ${f}`) }), extra: files }), [bad, good]);
  assert.equal(r.code, 0, r.out);
  assert.ok(prompt(r.calls[1]).length < 8000);
  for (const n of [1, 2, 3, 4, 5, 6]) assert.match(prompt(r.calls[1]), new RegExp(`END${n}`));
});

test('after a check that hangs, the rest are not run', () => {
  const repo = makeRepo({
    plan: planText({ checks: ['node hang.js', 'node mark.js'] }),
    extra: { 'hang.js': 'setInterval(() => {}, 1000)', 'mark.js': "require('fs').writeFileSync('marker.txt', '1')" },
  });
  const r = run(repo, [good], ['--rounds', '0'], { ORCH_CHECK_TIMEOUT_MS: '1500' });
  assert.equal(r.code, 1, r.out);
  assert.equal(exists(repo, 'marker.txt'), false);
});

// ---- one cut-off parallel builder

const two = planText({ files: ['src.js', 'other.js'] }).replace('## Steps', '## Parallel\n- src.js: write good\n- other.js: write the other file\n## Steps');
const partA = { match: 'Your part: write good', write: { 'src.js': 'good\n' } };
const partB = { match: 'Your part: write the other file', write: { 'other.js': 'x' } };
const AGAIN = 'An earlier try at your part was cut off';
const count = (r, text) => r.calls.filter((c) => prompt(c).includes(text)).length;

test('only the cut-off builder is retried', () => {
  const r = run(makeRepo({ plan: two }), [{ ...partB, match: AGAIN }, partA, { match: 'Your part: write the other file', raw: 'boom' }]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 3);
  assert.equal(count(r, 'Your part: write good'), 1);
  assert.match(r.out, /cut off/);
});

test('cut off twice stops the run, and --resume builds only the missing part', () => {
  const repo = makeRepo({ plan: two });
  const first = run(repo, [partA, { match: 'Your part: write the other file', raw: 'boom' }]);
  assert.equal(first.code, 3, first.out);
  assert.equal(first.calls.length, 3);
  const second = run(repo, [partA, partB], ['--resume']);
  assert.equal(second.code, 0, second.out);
  assert.equal(second.calls.length, 4);
  assert.equal(count(second, 'Your part: write good'), 1);
});

test('a used-up limit or a denied tool is not retried', () => {
  for (const stop of [quota, { stderr: 'tool call denied: run_command\n' }]) {
    const r = run(makeRepo({ plan: two }), [partA, { ...stop, match: 'Your part: write the other file' }]);
    assert.equal(r.code, 3, r.out);
    assert.equal(r.calls.length, 2);
  }
});

// ---- Gemini reviews when Astra cannot

test('without Astra, Gemini reviews the diff in a fresh conversation', () => {
  const repo = makeRepo();
  const r = run(repo, [good, says('No problems found.')], [], reviewOn);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 2);
  assert.equal(r.calls[1].includes('--conversation'), false);
  assert.match(prompt(r.calls[1]), /\+good/);
  assert.match(prompt(r.calls[1]), /## Files/);
  assert.match(r.out, /Review: \.orchestra\/review\.md \(by Gemini/);
  assert.equal(content(repo, '.orchestra/review.md').trim(), 'No problems found.');
  assert.match(r.out, /Tokens: 107/);
});

test('when Astra fails to review, Gemini does it', () => {
  const r = run(makeRepo(), [good, says('No problems found.')], [], { ...astra, ...reviewOn }, [{ exit: 1, stderr: 'usage limit reached' }]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.codex.length, 1);
  assert.match(r.out, /by Gemini/);
});

test('a reviewer that edits files stops the run', () => {
  const r = run(makeRepo(), [good, says('No problems found.', { write: { 'src.js': 'good but touched\n' } })], [], reviewOn);
  assert.equal(r.code, 4, r.out);
  assert.match(r.out, /reviewer changed .*src\.js/);
});

// ---- one try at fixing what the review found

const FOUND = 'src.js:1 says good only to satisfy the check';

test('what a review finds goes back to the builder once, then the checks run again', () => {
  const r = run(makeRepo(), [good, says(FOUND), { write: { 'src.js': 'good and right\n' } }], [], reviewOn);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 3);
  assert.equal(after(r.calls[2], '--conversation'), 'c1');
  assert.match(prompt(r.calls[2]), /src\.js:1 says good only/);
  assert.match(r.out, /Review: .*sent back once.*checks still pass/);
});

test('a review fix that breaks a check is taken back', () => {
  const repo = makeRepo({ plan: planText({ files: ['src.js', 'extra.js'] }) });
  const r = run(repo, [good, says(FOUND), { write: { 'src.js': 'broken\n', 'extra.js': 'x' } }], [], reviewOn);
  assert.equal(r.code, 0, r.out);
  assert.equal(content(repo, 'src.js'), 'good\n');
  assert.equal(exists(repo, 'extra.js'), false);
  assert.match(r.out, /Files: src\.js\n/);
  assert.match(r.out, /Review: .*broke a check.*put back/);
});

test('a review fix that is cut off is taken back too', () => {
  const repo = makeRepo();
  const r = run(repo, [good, says(FOUND), { ...quota, write: { 'src.js': 'half good\n' } }], [], reviewOn);
  assert.equal(r.code, 0, r.out);
  assert.equal(content(repo, 'src.js'), 'good\n');
  assert.match(r.out, /put back/);
});

test('a review fix stays inside the allowed files', () => {
  const r = run(makeRepo(), [good, says(FOUND), { write: { 'nope.js': 'x' } }], [], reviewOn);
  assert.equal(r.code, 4, r.out);
  assert.match(r.out, /nope\.js/);
});

test('--rounds 0 reviews but fixes nothing', () => {
  const r = run(makeRepo(), [good, says(FOUND)], ['--rounds', '0'], reviewOn);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls.length, 2);
  assert.match(r.out, /Review: .*found problems/);
});

// ---- choosing who plans

const PLAN = planText({ model: 'helium low' });
const planner = (response, more = {}) => ({ json: { conversation_id: 'p1', status: 'SUCCESS', response, usage: { total_tokens: 5 } }, ...more });
function withBrief(options = {}) {
  const repo = makeRepo({ plan: null, ...options });
  fs.writeFileSync(path.join(repo.dir, '.orchestra/brief.md'), 'You are the planner.');
  return repo;
}

test('--plan gemini and --plan astra save a plan the script can run', () => {
  const g = withBrief();
  const r = run(g, [planner(PLAN)], ['--plan', 'gemini']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /PLAN: ready/);
  assert.match(prompt(r.calls[0]), /You are the planner\./);
  assert.equal(content(g, '.orchestra/plan.md').trim(), PLAN.trim());

  const a = withBrief();
  const s = run(a, [], ['--plan', 'astra'], astra, [{ answer: PLAN }]);
  assert.equal(s.code, 0, s.out);
  assert.equal(after(s.codex[0], '--sandbox'), 'read-only');
  assert.equal(content(a, '.orchestra/plan.md').trim(), PLAN.trim());
});

test('an answer that is questions or a broken plan is said plainly', () => {
  const r = run(withBrief(), [planner('1. Which database do you use?')], ['--plan', 'gemini']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /PLAN: not usable.*## Files/);
});

test('a planner that fails is named and leaves no plan behind', () => {
  const repo = withBrief();
  fs.writeFileSync(path.join(repo.dir, '.orchestra/plan.md'), 'old plan');
  const r = run(repo, [quota], ['--plan', 'gemini']);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /PLAN: failed.*quota/);
  assert.equal(exists(repo, '.orchestra/plan.md'), false);
  assert.match(run(withBrief(), [], ['--plan', 'astra']).out, /PLAN: failed.*codex/);
});

test('a planner may not edit, and sees no project that holds keys', () => {
  const r = run(withBrief(), [planner(PLAN, { write: { 'src.js': 'planned\n' } })], ['--plan', 'gemini']);
  assert.equal(r.code, 4, r.out);
  assert.match(r.out, /src\.js/);
  const s = run(withBrief({ extra: { '.env': 'A=1\n' } }), [planner(PLAN)], ['--plan', 'gemini']);
  assert.equal(s.code, 2, s.out);
  assert.equal(s.calls.length, 0);
});

test('--plan opus points to the planner subagent, other names are refused', () => {
  assert.match(run(withBrief(), [], ['--plan', 'opus']).out, /planner subagent/);
  assert.equal(run(withBrief(), [], ['--plan', 'banana']).code, 2);
});

// ---- found by the review of 2.2 itself

test('a commit made while planning or reviewing is noticed', () => {
  const p = run(withBrief(), [planner(PLAN, { write: { 'src.js': 'x' }, commit: true })], ['--plan', 'gemini']);
  assert.equal(p.code, 4, p.out);
  assert.match(p.out, /commit/);
  const r = run(makeRepo(), [good, says('No problems found.', { commit: true })], [], reviewOn);
  assert.equal(r.code, 4, r.out);
  assert.match(r.out, /reviewer made a git commit/);
});

test('a folder removed by a bad review fix comes back', () => {
  const repo = makeRepo({ plan: planText({ files: ['src.js', 'lib/'] }) });
  const build = { write: { 'src.js': 'good\n', 'lib/a.js': 'a' } };
  const r = run(repo, [build, says(FOUND), { write: { 'src.js': 'broken\n' }, remove: 'lib' }], [], reviewOn);
  assert.equal(r.code, 0, r.out);
  assert.equal(content(repo, 'lib/a.js'), 'a');
  assert.equal(content(repo, 'src.js'), 'good\n');
});

test('a very long prompt reaches Astra', () => {
  const repo = withBrief();
  fs.writeFileSync(path.join(repo.dir, '.orchestra/brief.md'), `${'x'.repeat(60000)} THE END`);
  const r = run(repo, [], ['--plan', 'astra'], astra, [{ answer: PLAN }]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.codex[0].at(-1), /THE END$/);
});

test('a used-up limit is not hidden behind another builder that was cut off', () => {
  const r = run(makeRepo({ plan: two }), [{ match: 'Your part: write good', raw: 'boom' }, { ...quota, match: 'Your part: write the other file' }], [], astra, [good]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Astra is building/);
});

test('--plan needs everything committed', () => {
  const repo = withBrief();
  fs.writeFileSync(path.join(repo.dir, 'secret-notes.txt'), 'x');
  const r = run(repo, [planner(PLAN)], ['--plan', 'gemini']);
  assert.equal(r.code, 2, r.out);
  assert.equal(r.calls.length, 0);
});

test('an empty review by Astra goes to Gemini instead of the builder', () => {
  const r = run(makeRepo(), [good, says('No problems found.')], [], { ...astra, ...reviewOn }, [{ answer: ' \n' }]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /by Gemini.*no problems found/);
});

test('the extra try says Astra when Astra is the builder', () => {
  const r = run(makeRepo(), [quota], [], astra, [bad, bad, bad, good]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /one more try with Astra/);
});
