// Orchestra Claude's referee: which model builds what, what counts as passed, and when a part moves up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { content, exists, git, here, makeRepo } from './helpers.mjs';

const REFEREE = path.join(here, '../plugins/orchestra-2-0/skills/orchestra-claude/referee.mjs');
const says = (file, word) => `node -e "if(!require('fs').readFileSync('${file}','utf8').includes('${word}')){console.log('want ${word}');process.exit(1)}"`;
const part = (id, level, file, more = '') => `## Part ${id}: ${level}\nFiles: ${file}\n${more}Check: ${says(file, 'good')}\nWrite ${file}.\n`;
const PLAN = (parts, checks = says('a.txt', 'good')) => `## Done card\nthe files say good\n## Shared\nEvery file says good.\n${parts}## Checks\n- ${checks}\n`;

const repoWith = (plan) => makeRepo({ plan, map: null });
function next(repo, ...args) {
  const r = spawnSync(process.execPath, [REFEREE, ...args], { cwd: repo.dir, encoding: 'utf8', env: { ...process.env, ORCH_HOME: repo.home, ORCH_NO_ALERT: '1' } });
  const out = r.stdout + r.stderr;
  return { code: r.status, out, build: [...out.matchAll(/^BUILD (\S+) \| (\w+) \| (.+?)\r?$/gm)].map((m) => ({ id: m[1], model: m[2], brief: fs.readFileSync(m[3], 'utf8') })), review: /^REVIEW/m.test(out) };
}
const write = (repo, file, text = 'good\n') => fs.writeFileSync(path.join(repo.dir, file), text);
const reply = (repo, text) => write(repo, '.orchestra/review.md', text);
const ids = (r) => r.build.map((b) => `${b.id}:${b.model}`);

test('each part starts with the model that fits how hard it is', () => {
  const r = next(repoWith(PLAN(part(1, 'easy', 'a.txt') + part(2, 'normal', 'b.txt') + part(3, 'hard', 'c.txt'))));
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(ids(r), ['1:haiku', '2:sonnet', '3:opus']);
  assert.match(r.build[0].brief, /the files say good[\s\S]*Every file says good\.[\s\S]*Edit only these files: a\.txt[\s\S]*Write a\.txt\./);
});

test('at most three builders work at once, and a part waits for the parts it needs', () => {
  const repo = repoWith(PLAN(part(1, 'easy', 'a.txt') + part(2, 'easy', 'b.txt', 'After: 1\n') + part(3, 'easy', 'c.txt') + part(4, 'easy', 'd.txt') + part(5, 'easy', 'e.txt')));
  assert.deepEqual(ids(next(repo)), ['1:haiku', '3:haiku', '4:haiku']);
  for (const f of ['a.txt', 'c.txt', 'd.txt']) write(repo, f);
  assert.deepEqual(ids(next(repo)), ['2:haiku', '5:haiku']);
});

test('only the part that fails moves up to a stronger model, and it is told why', () => {
  const repo = repoWith(PLAN(part(1, 'easy', 'a.txt') + part(2, 'easy', 'b.txt')));
  next(repo);
  write(repo, 'a.txt');
  write(repo, 'b.txt', 'bad\n');
  let r = next(repo);
  assert.deepEqual(ids(r), ['2:sonnet']);
  assert.match(r.build[0].brief, /want good/);
  r = next(repo);
  assert.deepEqual(ids(r), ['2:opus']);
  r = next(repo);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /RESULT: FAILED[\s\S]*part 2/);
});

test('a builder that was cut off gets another go with the same model', () => {
  const repo = repoWith(PLAN(part(1, 'easy', 'a.txt') + part(2, 'easy', 'b.txt')));
  next(repo);
  write(repo, 'b.txt');
  const r = next(repo, '--cut', '1');
  assert.deepEqual(ids(r), ['1:haiku']);
  assert.match(r.build[0].brief, /cut off/);
  write(repo, 'a.txt', 'bad\n');
  assert.deepEqual(ids(next(repo)), ['1:sonnet']);
});

test('a part that changed nothing has not passed, even when its check does', () => {
  const repo = makeRepo({ plan: PLAN(part(1, 'easy', 'a.txt')), map: null, extra: { 'a.txt': 'good\n' } });
  next(repo);
  const r = next(repo);
  assert.deepEqual(ids(r), ['1:sonnet']);
  assert.match(r.build[0].brief, /none of its files changed/);
});

test('an edit outside the files of the parts being built stops the run', () => {
  const repo = repoWith(PLAN(part(1, 'easy', 'a.txt') + part(2, 'easy', 'b.txt', 'After: 1\n')));
  next(repo);
  write(repo, 'a.txt');
  write(repo, 'b.txt');
  const r = next(repo);
  assert.equal(r.code, 4, r.out);
  assert.match(r.out, /outside the allowed files: b\.txt/);
});

test('a commit made during the run stops it', () => {
  const repo = repoWith(PLAN(part(1, 'easy', 'a.txt')));
  next(repo);
  write(repo, 'a.txt');
  git(repo.dir, 'add', 'a.txt');
  git(repo.dir, 'commit', '-qm', 'sneaky');
  assert.match(next(repo).out, /RESULT: STOPPED[\s\S]*commit/);
});

test('when every part passes but the whole does not, one builder repairs it across the files', () => {
  const repo = repoWith(PLAN(part(1, 'easy', 'a.txt') + part(2, 'easy', 'b.txt'), says('b.txt', 'together')));
  next(repo);
  write(repo, 'a.txt');
  write(repo, 'b.txt');
  let r = next(repo);
  assert.deepEqual(ids(r), ['whole:sonnet']);
  assert.match(r.build[0].brief, /a\.txt, b\.txt[\s\S]*want together/);
  write(repo, 'b.txt', 'together\n'); // breaks part 2, so the repair has not passed
  r = next(repo);
  assert.deepEqual(ids(r), ['whole:opus']);
  write(repo, 'b.txt', 'good together\n');
  assert.ok(next(repo).review);
});

const passedBuild = () => {
  const repo = repoWith(PLAN(part(1, 'easy', 'a.txt')));
  next(repo);
  write(repo, 'a.txt');
  const r = next(repo);
  assert.ok(r.review, r.out);
  return repo;
};

test('the reviewer gets the plan and the changes, and a clean review ends the run', () => {
  const repo = passedBuild();
  assert.match(content(repo, '.orchestra/briefs/review.md'), /New files: a\.txt[\s\S]*the files say good/);
  assert.ok(next(repo).review); // no reply saved yet: asked again
  reply(repo, 'No problems found.\n');
  const r = next(repo);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /RESULT: PASSED/);
  assert.match(r.out, /1: haiku/);
  assert.match(content(repo, '.orchestra/report.md'), /PASSED/);
  assert.ok(!exists(repo, '.orchestra/claude.json'));
});

test('what the review finds goes back once, and the checks run again', () => {
  const repo = passedBuild();
  reply(repo, 'a.txt:1 lacks a dot');
  const r = next(repo);
  assert.deepEqual(ids(r), ['review:opus']);
  assert.match(r.build[0].brief, /lacks a dot/);
  write(repo, 'a.txt', 'good.\n');
  assert.match(next(repo).out, /RESULT: PASSED[\s\S]*checks still pass/);
  assert.equal(content(repo, 'a.txt'), 'good.\n');
});

test('a review fix that breaks a check is taken back', () => {
  const repo = passedBuild();
  reply(repo, 'a.txt:1 lacks a dot');
  next(repo);
  write(repo, 'a.txt', 'broken\n');
  const r = next(repo);
  assert.match(r.out, /RESULT: PASSED[\s\S]*put back/);
  assert.equal(content(repo, 'a.txt'), 'good\n');
});

test('a review fix that was cut off is taken back', () => {
  const repo = passedBuild();
  reply(repo, 'a.txt:1 lacks a dot');
  next(repo);
  write(repo, 'a.txt', 'good but half\n');
  assert.match(next(repo, '--cut', 'review').out, /RESULT: PASSED[\s\S]*put back/);
  assert.equal(content(repo, 'a.txt'), 'good\n');
});

const history = (repo, rows) => fs.writeFileSync(path.join(repo.home, 'claude-builds.jsonl'), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));

test('a model that mostly failed at this difficulty before is not tried first again', () => {
  const repo = repoWith(PLAN(part(1, 'easy', 'a.txt') + part(2, 'normal', 'b.txt')));
  history(repo, [false, false, true, false].map((passed) => ({ level: 'easy', model: 'haiku', passed })));
  const r = next(repo);
  assert.deepEqual(ids(r), ['1:sonnet', '2:sonnet']);
  assert.match(r.out, /haiku passed 1 of its last 4 easy parts/);
});

test('every try is remembered, and --stats shows it', () => {
  const repo = repoWith(PLAN(part(1, 'easy', 'a.txt')));
  next(repo);
  write(repo, 'a.txt', 'bad\n');
  next(repo);
  write(repo, 'a.txt');
  next(repo);
  assert.match(next(repo, '--stats').out, /easy, haiku: 0 of 1 passed[\s\S]*easy, sonnet: 1 of 1 passed/);
});

test('--undo puts everything back, only with --yes', () => {
  const repo = passedBuild();
  reply(repo, 'No problems found.');
  next(repo);
  assert.match(next(repo, '--undo').out, /delete a\.txt/);
  assert.ok(exists(repo, 'a.txt'));
  next(repo, '--undo', '--yes');
  assert.ok(!exists(repo, 'a.txt'));
});

test('--undo also works on a run that is not finished', () => {
  const repo = repoWith(PLAN(part(1, 'easy', 'a.txt')));
  next(repo);
  write(repo, 'a.txt', 'bad\n');
  next(repo, '--undo', '--yes');
  assert.ok(!exists(repo, 'a.txt'));
  assert.ok(!exists(repo, '.orchestra/claude.json'));
});

test('it refuses a dirty tree and plans it cannot trust', () => {
  const dirty = repoWith(PLAN(part(1, 'easy', 'a.txt')));
  write(dirty, 'src.js', 'mine\n');
  assert.match(next(dirty).out, /uncommitted/);
  const refused = (plan, why) => {
    const r = next(repoWith(plan));
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, why);
  };
  refused('## Done card\nx\n## Checks\n- node check.js\n', /no parts/);
  refused(PLAN(part(1, 'tiny', 'a.txt')), /easy, normal or hard/);
  refused(PLAN(part(1, 'easy', 'a.txt') + part(2, 'easy', 'a.txt')), /two parts/);
  refused(PLAN(part(1, 'easy', 'a.txt', 'After: 2\n') + part(2, 'easy', 'b.txt', 'After: 1\n')), /wait for each other/);
  refused(PLAN(part(1, 'easy', 'a.txt', 'After: 9\n')), /part 9/);
  refused(PLAN(part(1, 'easy', '.env')), /\.env/);
  refused(PLAN('## Part 1: easy\nFiles: a.txt\nWrite it.\n'), /no check/);
  refused(PLAN(part(1, 'easy', 'a.txt'), 'node --check a.js'), /runs the code/);
});
