#!/usr/bin/env node
// Orchestra 2.0: run agy on a plan, check its code, send failures back to it.
// Usage, from the project root: node orch.mjs [--rounds N] [--resume] [--stats]
// Exit codes: 0 passed, 1 checks still failing, 2 refused to start, 3 agy problem, 4 scope violation.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODEL = 'gemini-4-hydrogen-medium';
const MAX_PROMPT = 24000; // Windows limits a command line to about 32k characters
const IS_WIN = process.platform === 'win32';
const HOME = process.env.ORCH_HOME || path.join(os.homedir(), '.claude', 'orchestra');
const PLAN = '.orchestra/plan.md';
const MAP = '.orchestra/map.md';
const RUN = '.orchestra/run.json';
const RULES = 'Edit only the files listed under "## Files". Do not open .env files or anything with secrets. Do not run git commands. Do not install packages or download anything. Build only the behaviour listed: no extra features or options, and a few focused tests per feature.';

export function parsePlan(text) {
  const sections = {};
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) current = sections[heading[1].toLowerCase()] = [];
    else if (current) {
      const item = line.match(/^\s*-\s+(.+?)\s*$/);
      // "`npm test` (unit)" means npm test: a note after the backticks is dropped.
      if (item) current.push(item[1].match(/^`([^`]+)`/)?.[1] ?? item[1]);
    }
  }
  const shots = sections.screenshots || [];
  const output = shots.find((s) => /^output:/i.test(s));
  return {
    files: (sections.files || []).map((f) => f.replace(/\s+\([^)]*\)$/, '').replace(/\\/g, '/').replace(/^\.\//, '')),
    checks: sections.checks || [],
    shots: {
      commands: shots.filter((s) => s !== output),
      output: output ? output.replace(/^output:\s*/i, '') : null,
    },
  };
}

// A sleeping computer cuts an agy call off. This stops idle sleep only, not a closed lid or the power button.
export function awakeCommand(platform, pid) {
  if (platform === 'darwin') return ['caffeinate', ['-i', '-w', String(pid)]];
  if (platform !== 'win32') return null;
  // 2147483649 = ES_CONTINUOUS | ES_SYSTEM_REQUIRED. It holds while this PowerShell waits for us.
  const script = [
    "$k = Add-Type -Name Power -Namespace Orch -PassThru -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint flags);'",
    "if ($k::SetThreadExecutionState([uint32]2147483649)) { 'awake' }",
    `Wait-Process -Id ${pid} -ErrorAction SilentlyContinue`,
  ].join('; ');
  return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]];
}

function keepAwake() {
  const command = !process.env.ORCH_NO_AWAKE && awakeCommand(process.platform, process.pid);
  if (!command) return () => {};
  const child = spawn(command[0], command[1], { stdio: 'ignore', windowsHide: true });
  child.on('error', () => { /* the run still works, the computer may just sleep */ });
  child.unref();
  return () => child.kill();
}

class Refuse extends Error {}

function git(...args) {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Refuse(`git ${args[0]} failed: ${(r.stderr || '').trim()}`);
  return r.stdout;
}

const head = () => git('rev-parse', 'HEAD').trim();

const hash = (file) => {
  try {
    return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return 'gone';
  }
};

// Files git reports as changed or new, plus root .env files, which git usually ignores.
function snapshot() {
  const files = git('status', '--porcelain', '-z', '--untracked-files=all', '--no-renames')
    .split('\0').filter(Boolean).map((entry) => entry.slice(3));
  files.push(...fs.readdirSync('.').filter((f) => f.startsWith('.env') && fs.statSync(f).isFile()));
  return new Map(files.filter((f) => !f.startsWith('.orchestra/')).map((f) => [f, hash(f)]));
}

const changedBetween = (before, after) =>
  [...new Set([...before.keys(), ...after.keys()])].filter((f) => before.get(f) !== after.get(f));

// Windows file names ignore case.
const fold = (name) => (IS_WIN ? name.toLowerCase() : name);
const allowed = (file, list) => list.map(fold).some((entry) => (entry.endsWith('/') ? fold(file).startsWith(entry) : fold(file) === entry));

function killTree(child) {
  if (IS_WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
  }
}

function runProcess(command, args, { timeout, shell = false }) {
  return new Promise((resolve) => {
    const options = { shell, stdio: ['ignore', 'pipe', 'pipe'], detached: !IS_WIN };
    const child = shell ? spawn(command, options) : spawn(command, args, options);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeout);
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: null, stdout, stderr, timedOut, error }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
  });
}

function agyCommand(args) {
  const local = path.join(os.homedir(), '.gemini', 'bin', IS_WIN ? 'agy.exe' : 'agy');
  const bin = process.env.ORCH_AGY || (fs.existsSync(local) ? local : 'agy');
  return bin.endsWith('.mjs') ? [process.execPath, [bin, ...args]] : [bin, args];
}

async function callAgy(prompt, conversationId) {
  const args = ['-p', prompt, '--model', process.env.ORCH_MODEL || MODEL, '--output-format', 'json', '--print-timeout', '20m'];
  if (conversationId) args.push('--conversation', conversationId);
  const [command, argv] = agyCommand(args);
  const timeout = Number(process.env.ORCH_AGY_TIMEOUT_MS) || 21 * 60 * 1000;
  const r = await runProcess(command, argv, { timeout });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* reported below */ }
  return { json, problem: agyProblem(r, json) };
}

function agyProblem(r, json) {
  if (r.error) return r.error.code === 'ENOENT' ? 'agy not found' : `agy could not start: ${r.error.message}`;
  if (r.timedOut) return 'agy timed out';
  const detail = `${json?.error || ''}\n${r.stderr}`;
  if (r.code !== 0 || json?.status !== 'SUCCESS') {
    if (/RESOURCE_EXHAUSTED|\b429\b|quota|credits|rate limit|capacity/i.test(detail)) return 'agy quota is used up (check `agy usage`)';
    if (/not (signed|logged) ?in|sign ?in|log ?in required|unauthenticated|\b401\b/i.test(detail)) return 'agy needs you to sign in: run `agy login`';
    if (/not found/i.test(detail) && !json) return 'agy not found';
    return json ? `agy failed: ${(json.error || detail).trim().slice(0, 300)}` : `agy returned no JSON: ${detail.trim().slice(0, 300)}`;
  }
  const denied = r.stderr.split('\n').find((line) => /(tool|command|action)\b.*\b(denied|rejected)|\b(denied|rejected)\b.*\b(tool|command|action)\b/i.test(line));
  return denied ? `agy was denied a tool: ${denied.trim().slice(0, 200)}` : null;
}

async function runChecks(checks) {
  const timeout = Number(process.env.ORCH_CHECK_TIMEOUT_MS) || 5 * 60 * 1000;
  for (const command of checks) {
    const r = await runProcess(command, [], { timeout, shell: true });
    if (r.code !== 0 || r.timedOut) {
      // Capped so the fix prompt always fits on a command line.
      const lines = `${r.stdout}${r.stderr}`.trim().slice(-4000).split(/\r?\n/).slice(-30);
      if (r.timedOut) lines.unshift(`timed out after ${timeout / 1000}s`);
      return { ok: false, command, tail: lines.join('\n') };
    }
  }
  return { ok: true };
}

async function takeScreenshots(shots, since) {
  const failed = [];
  for (const command of shots.commands) {
    const r = await runProcess(command, [], { timeout: 5 * 60 * 1000, shell: true });
    if (r.code !== 0 || r.timedOut) failed.push(command);
  }
  let images = [];
  if (shots.output && fs.existsSync(shots.output)) {
    images = fs.readdirSync(shots.output, { recursive: true })
      .map((f) => path.join(shots.output, f).replace(/\\/g, '/'))
      .filter((f) => /\.(png|jpe?g|webp)$/i.test(f) && fs.statSync(f).mtimeMs >= since - 2000);
  }
  return { images, failed };
}

function lessons() {
  const project = path.basename(process.cwd()).toLowerCase();
  let text = '';
  try { text = fs.readFileSync(path.join(HOME, 'lessons.md'), 'utf8'); } catch { return []; }
  return text.split(/\r?\n/).filter((line) => {
    const tag = line.match(/^- \[([^\]]+)\]/);
    return tag && ['all', project].includes(tag[1].toLowerCase());
  });
}

function firstPrompt(planText) {
  const learned = lessons();
  return [planText.trim(), RULES, ...(learned.length ? [`Lessons from earlier runs:\n${learned.join('\n')}`] : [])].join('\n\n');
}

const fixPrompt = (failure) => `The checks failed. Command: ${failure.command}\nOutput:\n${failure.tail}\n\nFix the code. ${RULES}`;

function logRun(row) {
  fs.mkdirSync(HOME, { recursive: true });
  fs.appendFileSync(path.join(HOME, 'runs.jsonl'), `${JSON.stringify(row)}\n`);
}

function stats() {
  let lines = [];
  try { lines = fs.readFileSync(path.join(HOME, 'runs.jsonl'), 'utf8').split('\n'); } catch { /* no runs yet */ }
  const rows = lines.flatMap((line) => {
    try { return line.trim() ? [JSON.parse(line)] : []; } catch { return []; }
  });
  console.log(`Runs: ${rows.length}`);
  if (!rows.length) return;
  const sum = (key) => rows.reduce((total, row) => total + (row[key] || 0), 0);
  console.log(`Passed: ${Math.round((100 * rows.filter((r) => r.result === 'PASSED').length) / rows.length)}%`);
  console.log(`Average fix rounds: ${(sum('rounds') / rows.length).toFixed(1)}`);
  console.log(`Minutes: ${Math.round(sum('minutes'))}`);
  console.log(`Tokens: ${sum('tokens')}`);
  console.log(`With code map: ${rows.filter((r) => r.map === 'written').length} of ${rows.length}`);
}

const read = (file) => {
  if (!fs.existsSync(file)) throw new Refuse(`missing ${file}`);
  return fs.readFileSync(file, 'utf8');
};

function exclude() {
  const file = git('rev-parse', '--git-path', 'info/exclude').trim();
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (text.split(/\r?\n/).includes('.orchestra/')) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}.orchestra/\n`);
}

function prepare(resume) {
  if (git('rev-parse', '--show-prefix').trim()) throw new Refuse('run this from the project root');
  const planText = read(PLAN);
  const map = read(MAP);
  const plan = parsePlan(planText);
  if (!plan.files.length) throw new Refuse(`${PLAN} lists nothing under "## Files"`);
  if (!plan.checks.length) throw new Refuse(`${PLAN} lists nothing under "## Checks"`);
  if (plan.checks.every((c) => /^\s*(node\s+(--check|-c)\b|python3?\s+-m\s+py_compile\b|(npx\s+)?tsc\b.*--noEmit)/.test(c))) {
    throw new Refuse('every check only reads the syntax or types: add one that runs the code');
  }
  if (firstPrompt(planText).length > MAX_PROMPT) throw new Refuse(`the plan and lessons are over ${MAX_PROMPT} characters`);
  exclude();

  let state;
  if (resume) {
    if (!fs.existsSync(RUN)) throw new Refuse(`nothing to resume: missing ${RUN}`);
    state = JSON.parse(fs.readFileSync(RUN, 'utf8'));
    if (head() !== state.checkpoint) throw new Refuse('HEAD moved since the stopped run; delete .orchestra/run.json to start again');
  } else {
    if (fs.existsSync(RUN)) throw new Refuse(`an earlier run stopped: use --resume, or delete ${RUN}`);
    if (git('status', '--porcelain', '--untracked-files=all').trim()) throw new Refuse('uncommitted changes: commit first, that is the checkpoint');
    state = {
      checkpoint: head(), startedAt: Date.now(), conversationId: null, round: 0, tokens: 0,
      files: [], pending: false, before: [], lastFailure: null, firstFailure: null,
    };
  }
  return { planText, plan, map: map.trim().startsWith('Skipped') ? 'skipped' : 'written', state };
}

async function main(argv) {
  if (argv.includes('--stats')) { stats(); return 0; }
  const at = argv.indexOf('--rounds');
  const maxRounds = at >= 0 ? Number(argv[at + 1]) : 2;
  if (!Number.isInteger(maxRounds) || maxRounds < 0) throw new Refuse('--rounds needs a whole number');
  const { planText, plan, map, state } = prepare(argv.includes('--resume'));
  const save = () => fs.writeFileSync(RUN, JSON.stringify(state));
  const started = Date.now();
  const letSleep = keepAwake();

  const finish = (result, code, extra = {}) => {
    const minutes = Math.round((Date.now() - started) / 6000) / 10;
    logRun({ date: new Date().toISOString(), project: path.basename(process.cwd()), result, rounds: state.round, files: state.files.length, tokens: state.tokens, minutes, map });
    letSleep();
    if (code !== 3) fs.rmSync(RUN, { force: true });
    console.log(`RESULT: ${result}`);
    if (extra.reason) console.log(`Reason: ${extra.reason}`);
    console.log(`Rounds: ${state.round}`);
    console.log(`Files: ${state.files.join(', ') || 'none'}`);
    console.log(`Tokens: ${state.tokens}`);
    console.log(`Minutes: ${minutes}`);
    if (extra.failure) console.log(`Failing: ${extra.failure.command}\n${extra.failure.tail}`);
    if (extra.shots?.images.length) console.log(`Images: ${extra.shots.images.join(', ')}`);
    for (const command of extra.shots?.failed || []) console.log(`Screenshot failed: ${command}`);
    if (state.firstFailure) console.log(`Lesson?: ${state.firstFailure}`);
    if (code === 3) console.log('Continue later with: --resume');
    return code;
  };

  for (;;) {
    // A call that was cut off keeps its earlier snapshot, so its edits are still checked.
    const before = state.pending ? new Map(state.before) : snapshot();
    Object.assign(state, { pending: true, before: [...before] });
    save();

    const prompt = state.round > 0 && state.lastFailure ? fixPrompt(state.lastFailure) : firstPrompt(planText);
    const { json, problem } = await callAgy(prompt, state.conversationId);
    const changed = changedBetween(before, snapshot());
    state.files = [...new Set([...state.files, ...changed])];
    state.conversationId = json?.conversation_id || state.conversationId;
    state.tokens = json?.usage?.total_tokens || state.tokens;
    state.pending = false;
    save();

    if (head() !== state.checkpoint) return finish('STOPPED', 4, { reason: 'agy made a git commit' });
    const outside = changed.filter((f) => !allowed(f, plan.files));
    if (outside.length) return finish('STOPPED', 4, { reason: `changed outside the allowed files: ${outside.join(', ')}` });
    if (problem) return finish('STOPPED', 3, { reason: problem });
    if (!state.files.length) return finish('FAILED', 1, { reason: 'no files changed' });

    const checked = await runChecks(plan.checks);
    if (checked.ok) {
      return finish('PASSED', 0, { shots: await takeScreenshots(plan.shots, state.startedAt) });
    }
    const failure = { command: checked.command, tail: checked.tail };
    state.firstFailure ||= `${checked.command}: ${checked.tail.split('\n').find((l) => l.trim()) || 'failed'}`;
    if (state.round >= maxRounds) return finish('FAILED', 1, { failure });
    state.round += 1;
    state.lastFailure = failure;
    save();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error) => {
      console.log(`RESULT: STOPPED\nReason: ${error instanceof Refuse ? error.message : error.stack}`);
      process.exitCode = 2;
    },
  );
}
