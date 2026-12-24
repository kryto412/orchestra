// Stands in for codex and agy in the Maestro tests. FAKE_BRAIN maps a model name to what it does.
import fs from 'node:fs';

const argv = process.argv.slice(2);
if (argv[0] === 'usage') { process.stdout.write(process.env.FAKE_USAGE || ''); process.exit(0); }
const codex = argv[0] === 'exec';
const model = argv[argv.indexOf(codex ? '-m' : '--model') + 1];
const asked = codex ? fs.readFileSync(0, 'utf8') : argv[argv.indexOf('-p') + 1];
// A long brief arrives as a file the prompt points to.
const named = asked.match(/The full brief is in this file: (.+)/)?.[1];
const brief = named ? fs.readFileSync(named, 'utf8') : asked;
fs.appendFileSync(process.env.FAKE_CALLS, `${JSON.stringify({ argv, asked, brief, cwd: process.cwd(), files: fs.readdirSync('.') })}\n`);
const step = JSON.parse(process.env.FAKE_BRAIN || '{}')[model] ?? {};
if (step.waitFor) for (let i = 0; !fs.readFileSync(process.env.FAKE_CALLS, 'utf8').includes(step.waitFor) && i < 100; i++) await new Promise((r) => setTimeout(r, 50));
if (step.sleep) await new Promise((r) => setTimeout(r, step.sleep));
for (const [file, text] of Object.entries(step.write ?? {})) fs.writeFileSync(file, text);
if (step.stderr) process.stderr.write(step.stderr);
const answer = step.answer ?? `answer from ${model}`;
if (codex) {
  if (!step.exit) fs.writeFileSync(argv[argv.indexOf('-o') + 1], answer);
  process.stderr.write(step.blank ? ' \n' : 'tokens used\n1,234\n');
} else {
  const bytes = Buffer.from(JSON.stringify({ status: step.exit ? 'ERROR' : 'SUCCESS', response: answer, usage: { total_tokens: 99 } }));
  // Cut inside the first letter that takes more than one byte.
  const cut = step.split ? bytes.findIndex((b) => b > 127) + 1 : bytes.length;
  process.stdout.write(bytes.subarray(0, cut));
  if (step.split) await new Promise((resolve) => setTimeout(resolve, 200));
  process.stdout.write(bytes.subarray(cut));
}
process.exitCode = step.exit ?? 0;
