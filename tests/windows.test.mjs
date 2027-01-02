import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { here, makeRepo } from './helpers.mjs';

const skills = path.resolve(here, '../plugins/orchestra-2-0/skills');
const worker = path.join(skills, 'orchestra-codex/worker.mjs');
const maestro = path.resolve(here, '../plugins/maestro/skills/maestro/ask.mjs');

test('Codex builders can read their files and apply patches', () => {
  const repo = makeRepo({ plan: '## Part 1: easy\nFiles: src.js\nCheck: node check.js\nFix it.\n## Checks\n- node check.js\n' });
  const r = spawnSync(process.execPath, [path.join(skills, 'orchestra-claude/referee.mjs'), '--provider', 'codex'],
    { cwd: repo.dir, env: { ...process.env, ORCH_HOME: repo.home } });
  assert.equal(r.status, 0, String(r.stderr));
  const brief = fs.readFileSync(path.join(repo.dir, '.orchestra/briefs/1.md'), 'utf8');
  assert.doesNotMatch(brief, /cannot run commands/);
  assert.match(brief, /apply_patch/);
});

test('Windows npm workers drop the desktop marker but preserve sandbox roles', { skip: process.platform !== 'win32' }, () => {
  const { dir, root, home } = makeRepo({ plan: null, map: null });
  const bin = path.join(root, 'npm/node_modules/@openai/codex/bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'codex.js'), `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const prompt = fs.readFileSync(0, 'utf8');
    fs.appendFileSync(process.env.CALLS, JSON.stringify({
      marker: process.env.CODEX_WINDOWS_REGISTERED_CORE ?? null,
      model: args[args.indexOf('-m')+1], sandbox: args[args.indexOf('--sandbox')+1]
    }) + '\\n');
    fs.writeFileSync(args[args.indexOf('-o')+1], 'No problems found.');
  `);
  const env = { ...process.env, APPDATA: root, CODEX_WINDOWS_REGISTERED_CORE: '1',
    MAESTRO_CODEX: '', ORCH_CODEX: '', MAESTRO_HOME: home, MAESTRO_NO_AWAKE: '1', CALLS: path.join(root, 'calls') };
  const brief = path.join(root, 'brief.md');
  fs.writeFileSync(brief, 'Check the example.');
  const run = (...args) => {
    const r = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  };
  run(maestro, '--brains', 'sol', '--brief', brief, '--out', path.join(root, 'out'), '--work');
  assert.equal(JSON.parse(fs.readFileSync(env.CALLS, 'utf8')).marker, null);
  run(worker, 'build', 'gpt-6-luna', brief);
  run(worker, 'review', 'gpt-6.3-astra', brief);
  assert.deepEqual(fs.readFileSync(env.CALLS, 'utf8').trim().split('\n').map(s => JSON.parse(s)), [
    { marker: null, model: 'gpt-6.2-sol', sandbox: 'workspace-write' },
    { marker: null, model: 'gpt-6-luna', sandbox: 'workspace-write' },
    { marker: null, model: 'gpt-6.3-astra', sandbox: 'read-only' },
  ]);
});
