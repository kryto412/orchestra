// Stands in for the agy CLI in tests. FAKE_SCRIPT is a JSON list, one entry per call.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const calls = process.env.FAKE_CALLS;
const n = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).length : 0;
fs.appendFileSync(calls, JSON.stringify(process.argv.slice(2)) + '\n');

const script = JSON.parse(fs.readFileSync(process.env.FAKE_SCRIPT, 'utf8'));
const step = script[n] ?? {};

for (const [file, content] of Object.entries(step.write ?? {})) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, content);
}
if (step.commit) {
  spawnSync('git', ['add', '-A']);
  spawnSync('git', ['commit', '-qm', 'agy']);
}
if (step.sleep) await new Promise((r) => setTimeout(r, step.sleep));
if (step.stderr) process.stderr.write(step.stderr);
if (step.raw !== undefined) process.stdout.write(step.raw);
else process.stdout.write(JSON.stringify(step.json ?? {
  conversation_id: 'c1', status: 'SUCCESS', response: 'done', usage: { total_tokens: 100 * (n + 1) },
}));
process.exitCode = step.exit ?? 0;
