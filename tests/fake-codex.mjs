// Stands in for the codex CLI (Astra) in tests. FAKE_CODEX_SCRIPT is a JSON list, one entry per call.
import fs from 'node:fs';
import path from 'node:path';

const calls = process.env.FAKE_CODEX_CALLS;
const n = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).length : 0;
const argv = process.argv.slice(2);
// "-" means the prompt comes on stdin: record it in that place.
if (argv.at(-1) === '-') argv[argv.length - 1] = fs.readFileSync(0, 'utf8');
fs.appendFileSync(calls, JSON.stringify(argv) + '\n');

const step = JSON.parse(fs.readFileSync(process.env.FAKE_CODEX_SCRIPT, 'utf8'))[n] ?? {};
for (const [file, content] of Object.entries(step.write ?? {})) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, content);
}
const out = argv[argv.indexOf('-o') + 1];
if (!step.exit) fs.writeFileSync(out, step.answer ?? 'done');
if (step.stderr) process.stderr.write(step.stderr);
process.stderr.write('tokens used\n1,000\n');
process.exitCode = step.exit ?? 0;
