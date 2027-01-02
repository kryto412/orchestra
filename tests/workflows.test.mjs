import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { here, makeRepo } from './helpers.mjs';

const skills = path.resolve(here, '../plugins/orchestra-2-0/skills');
const referee = path.join(skills, 'orchestra-claude/referee.mjs');
const maestro = path.resolve(here, '../plugins/maestro/skills/maestro/ask.mjs');
const plan = '## Done card\ngood\n## Part 1: easy\nFiles: src.js\nCheck: node check.js\nWrite good.\n## Checks\n- node check.js\n';

function run(repo, script, ...args) {
  const fake = path.join(here, 'fake-brain.mjs');
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: repo.dir, encoding: 'utf8',
    env: { ...process.env, ORCH_HOME: repo.home, ORCH_NO_ALERT: '1', MAESTRO_HOME: repo.home,
      MAESTRO_CODEX: repo.codex ?? fake, MAESTRO_AGY: fake, FAKE_USAGE: 'Gemini 80%', FAKE_CALLS: path.join(repo.home, 'calls') },
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

for (const [provider, first, retry, review] of [
  ['claude', 'haiku', 'sonnet', 'opus'],
  ['codex', 'gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'],
  ['gemini', 'gemini-helium-low', 'gemini-helium-medium', 'gemini-helium-high'],
]) {
  test(provider + ' stays pinned through retry, review and stats', () => {
    const repo = makeRepo({ plan, map: null });
    const next = (...args) => run(repo, referee, '--provider', provider, ...args);
    assert.ok(next().out.includes('BUILD 1 | ' + first + ' |'));
    assert.equal(run(repo, referee, '--provider', provider === 'codex' ? 'gemini' : 'codex').code, 2);
    assert.ok(next().out.includes('BUILD 1 | ' + retry + ' |'));
    fs.writeFileSync(path.join(repo.dir, 'src.js'), 'good');
    assert.ok(next().out.includes('REVIEW | ' + review + ' |'));
    fs.writeFileSync(path.join(repo.dir, '.orchestra/review.md'), 'No problems found.');
    assert.match(next().out, /RESULT: PASSED/);
    assert.ok(next('--stats').out.includes(retry));
    assert.ok(fs.existsSync(path.join(repo.home, provider + '-builds.jsonl')));
  });
}

test('invalid providers and duplicate selectors cannot start a build', () => {
  const repo = makeRepo({ plan });
  for (const args of [[], ['unknown'], ['codex', '--provider', 'claude']])
    assert.equal(run(repo, referee, '--provider', ...args).code, 2);
});

test('explicit workflows are selected offline and never silently change provider', () => {
  const repo = makeRepo();
  for (const [choice, skill] of Object.entries({ mixed: '2-0', claude: 'claude', opus: 'claude', gemini: 'gemini', codex: 'codex', sol: 'codex', astra: 'codex' })) {
    const r = run(repo, maestro, '--workflow', choice);
    assert.equal(r.out.trim(), 'WORKFLOW: orchestra-' + skill);
    assert.ok(fs.existsSync(path.join(skills, 'orchestra-' + skill, 'SKILL.md')));
  }
  for (const bad of ['unknown', 'codex+gemini', 'constructor'])
    assert.equal(run(repo, maestro, '--workflow', bad).code, 2);
  assert.equal(fs.existsSync(path.join(repo.home, 'calls')), false);
});

test('auto considers available builders and low Claude quota', () => {
  const repo = makeRepo();
  const pick = (...args) => run(repo, maestro, '--workflow', 'auto', ...args).out;
  assert.match(pick(), /WORKFLOW: orchestra-claude/);
  assert.match(pick('--claude-left', '3'), /WORKFLOW: orchestra-codex/);
  repo.codex = path.join(repo.home, 'missing-cli');
  assert.match(pick('--claude-left', '3'), /WORKFLOW: orchestra-gemini/);
  assert.equal(run(repo, maestro, '--workflow', 'auto', '--claude-left', '101').code, 2);
});

test('a skipped review pauses and can be resumed', () => {
  const repo = makeRepo({ plan, map: null });
  const next = () => run(repo, referee);
  assert.match(next().out, /BUILD 1/);
  fs.writeFileSync(path.join(repo.dir, 'src.js'), 'good');
  assert.match(next().out, /REVIEW/);
  const file = path.join(repo.dir, '.orchestra/review.md');
  fs.writeFileSync(file, 'Skipped: unavailable');
  assert.equal(next().code, 2);
  fs.writeFileSync(file, 'No problems found.');
  assert.match(next().out, /RESULT: PASSED/);
});
