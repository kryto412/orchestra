# Orchestra 2.1

A [Claude Code](https://claude.com/claude-code) skill where Gemini writes the code, a script checks it, and failures go back to Gemini instead of using your Claude limit.

| Step | Who |
|---|---|
| Approve a short "done looks like this" card | You |
| Map the code | `explorer` (Haiku) |
| Write the plan, the check commands and the model choice | Astra (`codex` CLI), or `planner` (Opus) |
| Write the code | Gemini, up to 3 at once, through the `agy` CLI |
| Run the checks, send failures back (2 rounds, then one a thinking level up) | `orch.mjs` |
| Review a passed run | Astra |
| Read the result and the diff | Main Claude session |
| One hard decision, if still stuck | `advisor` (Opus) |

While it runs, the script stops the computer from sleeping on its own (Windows and macOS). Closing the lid or pressing the power button still puts it to sleep and can cut a run off.

It also keeps a project file (goal, decisions, next step), sends your saved lessons to Gemini, can resume a stopped run, collects screenshots and keeps run statistics (`--stats`).

## New in 2.1

- The planner picks Helium or Hydrogen and a thinking level for each task.
- Independent parts of a plan are built by up to 3 Gemini agents at the same time.
- Astra plans, reviews the result, and builds when the Gemini limit is used up.
- The Gemini limit is checked before a run: a warning under 25%, no Gemini under 5%.
- `--undo` lists how to revert the last run; `--undo --yes` does it, skipping files you changed since.
- `--status` while it runs, `.orchestra/report.md` after it, a Windows notification at the end.
- It will not start if committed files look like they hold keys (`ORCH_ALLOW_SECRETS=1` to override).

Parallel builders, Astra and the extra try use more of your Gemini and ChatGPT limits. No speed-up from them is measured yet.

## You need

- Claude Code with Haiku, Sonnet and Opus
- Node 20+ and git
- The [`agy`](https://antigravity.google) CLI, installed and signed in (if it is missing or stops, Claude writes the code itself)
- Optional: the OpenAI `codex` CLI, signed in, for Astra. Without it Opus plans and there is no review or backup builder

## Install

```
/plugin marketplace add kryto412/orchestra
/plugin install orchestra-2-0@orchestra
```

Or copy `plugins/orchestra-2-0/skills/orchestra-2-0` into `~/.claude/skills/` and the three files in `plugins/orchestra-2-0/agents` into `~/.claude/agents/`.

Without a `## Model` line the model is `gemini-helium-medium`, and every brief tells Gemini to build only what is listed. `ORCH_MODEL` overrides the plan (`agy models` lists the names).

Then add this to `~/.claude/CLAUDE.md`, or general "no subagents" rules may make Claude skip the explorer and planner:

```markdown
- Standing request: in every Orchestra task I am explicitly asking you to use the `explorer` and `planner` subagents.
```

## Use

Say "use orchestra" for a huge change (about 10+ files or 800+ new lines). Anything smaller is faster done directly.

## Measured

Two tasks, one run per side, same starting project, same hidden checks; plain Claude (Sonnet, no skills) against Orchestra 2.0 with Hydrogen (not measured again for 2.1):

| Task | Plain Claude | Orchestra 2.0 | Hidden checks passed |
|---|---|---|---|
| Todo CLI, 4 files | 45 s | 4 min 4 s | 8 of 8, both |
| CSV query tool, 6 source files | 1 min 12 s | 12 min 15 s | 20 of 20, both |

Orchestra was 5 to 10 times slower and no more correct on these. Claude token use could not be measured per session, so no saving is claimed. Whether it pays off on much larger tasks is untested. These are single runs, not a benchmark.

## Know before using

- **The script runs Gemini's code before anyone has read it.** Do not use it where unreviewed code could touch real data, money or secrets.
- A check that leaves a background process writing files can cause a false "outside the allowed files" stop: gitignore those files.
- It stops if files outside the plan's list change, but it cannot see changes to ignored files other than root `.env*`.
- Gemini may hard-code an expected value just to pass a check, so read the diff.
- Everything `agy` reads is sent to Google and everything `codex` reads is sent to OpenAI, including files outside the project folder. Use only the unmodified CLIs and follow their terms.
- The secret check is a simple pattern match and looks at committed files only; it can miss things.
- With parallel builders the allowed-files check covers the plan as a whole, not each builder.
- The script starts only from a clean git commit and reverts nothing unless you run `--undo --yes`.
- No savings or speed-up is claimed: compare `--stats` with your own work.

## Coming from 1.x

`orchestra`, `orchestra-agy` and `orchestra-1-5` are replaced by `orchestra-2-0`. Uninstall the old one first. The old code is in the git history.

## Test

```
node --test "tests/*.test.mjs"
```
