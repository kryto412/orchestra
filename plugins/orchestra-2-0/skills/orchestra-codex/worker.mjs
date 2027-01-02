import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { callCodex } from '../orchestra-2-0/orch.mjs';

const [role, model, brief] = process.argv.slice(2);
const effort = { 'gpt-6-luna': 'low', 'gpt-6.2-sol': 'medium', 'gpt-6.3-astra': 'high' };
if (!['build', 'review'].includes(role) || !Object.hasOwn(effort, model) || !brief) {
  console.error('Usage: node worker.mjs build|review MODEL BRIEF');
  process.exit(2);
}

const prompt = fs.readFileSync(brief, 'utf8').trim();
if (!prompt) throw new Error('Empty worker brief');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'orchestra-worker-'));
const answer = path.join(temp, 'answer.txt');
try {
  const sandbox = role === 'build' ? 'workspace-write' : 'read-only';
  const result = await callCodex(prompt, effort[model], sandbox, answer, model);
  if (result.problem) throw new Error(result.problem);
  const reply = fs.readFileSync(answer, 'utf8').trim();
  if (!reply) throw new Error('Codex returned an empty reply');
  console.log(reply);
} finally {
  fs.rmSync(answer, { force: true });
  fs.rmdirSync(temp);
}
