// Shared by the test files: a throwaway repo and a way to run orch.mjs with fake builders.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const ORCH = path.join(here, '../plugins/orchestra-2-0/skills/orchestra-2-0/orch.mjs');
export const FAKE = path.join(here, 'fake-agy.mjs');
export const CODEX = path.join(here, 'fake-codex.mjs');

// check.js passes only when src.js contains "good".
export const CHECK_JS = `const s = require('fs').readFileSync('src.js', 'utf8');
if (!s.includes('good')) { console.log('want good, got ' + s); process.exit(1); }
`;

export const planText = ({ files = ['src.js'], checks = ['node check.js'], shots = [], model } = {}) =>
  ['## Done card', 'src.js says good', ...(model ? ['## Model', `- ${model}`] : []), '## Steps', '1. edit src.js', '## Files', ...files.map((f) => `- ${f}`),
    '## Checks', ...checks.map((c) => `- ${c}`), ...(shots.length ? ['## Screenshots', ...shots.map((s) => `- ${s}`)] : []), ''].join('\n');

export const git = (dir, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });

export function makeRepo({ plan = planText(), map = '- src.js: the only source', name = 'app', extra = {} } = {}) {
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

const jsonLines = (file) => (fs.existsSync(file)
  ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  : []);

// Astra is off ('none') unless a test turns it on, so no test can reach the real one. Reviews are off unless a test asks.
export function run(repo, script = [], args = [], env = {}, codexScript = []) {
  const scriptFile = path.join(repo.root, 'script.json');
  const callsFile = path.join(repo.root, 'calls.jsonl');
  const codexFile = path.join(repo.root, 'codex.json');
  const codexCalls = path.join(repo.root, 'codex-calls.jsonl');
  fs.writeFileSync(scriptFile, JSON.stringify(script));
  fs.writeFileSync(codexFile, JSON.stringify(codexScript));
  const r = spawnSync(process.execPath, [ORCH, ...args], {
    cwd: repo.dir,
    encoding: 'utf8',
    env: {
      ...process.env, ORCH_NO_AWAKE: '1', ORCH_NO_ALERT: '1', ORCH_NO_REVIEW: '1', ORCH_AGY: FAKE, ORCH_CODEX: 'none', ORCH_HOME: repo.home,
      FAKE_SCRIPT: scriptFile, FAKE_CALLS: callsFile, FAKE_CODEX_SCRIPT: codexFile, FAKE_CODEX_CALLS: codexCalls, ...env,
    },
  });
  return { code: r.status, out: r.stdout + r.stderr, calls: jsonLines(callsFile), codex: jsonLines(codexCalls) };
}

export const good = { write: { 'src.js': 'good\n' } };
export const bad = { write: { 'src.js': 'bad\n' } };
export const prompt = (argv) => argv[argv.indexOf('-p') + 1];
export const after = (argv, flag) => argv[argv.indexOf(flag) + 1];
export const exists = (repo, f) => fs.existsSync(path.join(repo.dir, f));
export const content = (repo, f) => fs.readFileSync(path.join(repo.dir, f), 'utf8');
export const quota = {
  exit: 3,
  stderr: 'AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","error_code":429}\n',
  json: { conversation_id: 'c1', status: 'ERROR', response: '', error: 'Your AI credits balance is too low to continue.', usage: { total_tokens: 50 } },
};
