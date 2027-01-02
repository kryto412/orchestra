# Orchestra 2.4

Choose a workflow for a coding job. All four use local checks. Maestro 1.4 can select a workflow for large builds or follow a direct request.

| Request | Workflow | Planning, builders and review |
|---|---|---|
| Orchestra Claude | `orchestra-claude` | Claude with Haiku, Sonnet and Opus |
| Orchestra Gemini | `orchestra-gemini` | Gemini Helium through Antigravity |
| Orchestra Codex | `orchestra-codex` | Codex with Luna, Sol and Astra, plus optional Terra for visual inspection |
| Orchestra mixed | `orchestra-2-0` | Original cross-provider workflow below |

For a fully single-provider run, start in the matching host. Installing the Claude Code plugin only registers skills in Claude Code. For Codex or Gemini, keep the checkout intact and ask the matching host to follow [Codex instructions](plugins/orchestra-2-0/skills/orchestra-codex/SKILL.md) or [Gemini instructions](plugins/orchestra-2-0/skills/orchestra-gemini/SKILL.md) by path. Both need Git, Node, the sibling skill folders and access to the listed models. A host already sees any request you send it. Strict workflows pause if the host or model is unavailable.

The single-provider skills share one referee. It prints assignments for the host, checks changes and remembers results separately for each provider. Skipped reviews pause for a real reply. Run only one workflow at a time per checkout. See the [plan and recovery guide](plugins/orchestra-2-0/skills/orchestra-claude/workflow.md).

Preview Maestro's choice from the repository root with `node plugins/maestro/skills/maestro/ask.mjs --workflow auto`. Auto assumes a Claude host and checks available CLIs. Replace auto with `mixed`, `claude`, `gemini` or `codex` to select directly without checking other providers. Previewing a workflow does not start a build.

## Mixed Orchestra

A [Claude Code](https://claude.com/claude-code) skill where Gemini writes the code, a script checks it, and failures go back to Gemini instead of using your Claude limit.

| Step | Who |
|---|---|
| Approve a short "done looks like this" card | You |
| Map the code | `explorer` (Haiku) |
| Write the plan, the check commands and the model choice | Astra (`codex` CLI), `planner` (Opus) or Gemini: you can choose |
| Write the code | Gemini, up to 3 at once, through the `agy` CLI |
| Run the checks, send failures back (2 rounds, then one a thinking level up or with Astra) | `orch.mjs` |
| Review a passed run | Astra, or Gemini when Astra cannot |
| Try once to fix what the review found | The builder |
| Read the result and the diff | Main Claude session |
| One hard decision, if still stuck | `advisor` (Opus) |

While it runs, the script stops the computer from sleeping on its own (Windows and macOS). Closing the lid or pressing the power button still puts it to sleep and can cut a run off.

It also keeps a project file (goal, decisions, next step), sends your saved lessons to Gemini, can resume a stopped run, collects screenshots and keeps run statistics (`--stats`).

## New in 2.2

- Every failing check goes back to the builder in one round, not only the first one.
- When one of the parallel builders is cut off, only that one is tried again, and `--resume` keeps the finished parts.
- Gemini reviews when Astra is missing or out of limit.
- What a review finds goes back to the builder once. If that breaks a check, the version that passed is put back.
- You choose who plans: Astra, Opus or Gemini (`--plan`).

## Fixed in 2.1.1

- Astra no longer stops to ask "may I proceed?" when your own `AGENTS.md` tells Codex to ask first. As the backup builder it used to write nothing.
- When Gemini already runs at `xhigh`, the extra try goes to Astra instead of the older Hydrogen.

## New in 2.1

- The planner picks the Gemini model and a thinking level for each task.
- Independent parts of a plan are built by up to 3 Gemini agents at the same time.
- Astra plans, reviews the result, and builds when the Gemini limit is used up.
- The Gemini limit is checked before a run: a warning under 25%, no Gemini under 5%.
- `--undo` lists how to revert the last run; `--undo --yes` does it, skipping files you changed since.
- `--status` while it runs, `.orchestra/report.md` after it, a Windows notification at the end.
- It will not start if committed files look like they hold keys (`ORCH_ALLOW_SECRETS=1` to override).

Parallel builders, Astra and the extra try use more of your Gemini and ChatGPT limits. See [Measured](#measured).

## You need

- Claude Code with Haiku, Sonnet and Opus
- Node 20+ and git
- The [`agy`](https://antigravity.google) CLI, installed and signed in (if it is missing or stops, Claude writes the code itself)
- Optional: the OpenAI `codex` CLI, signed in, for Astra. Without it Opus or Gemini plans, Gemini reviews, and there is no backup builder

## Install

```
/plugin marketplace add kryto412/orchestra
/plugin install orchestra-2-0@orchestra
```

Or copy both folders in `plugins/orchestra-2-0/skills` into `~/.claude/skills/` and the files in `plugins/orchestra-2-0/agents` into `~/.claude/agents/`.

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

Builders in 2.1.1, one run each on the same plan (7 source files, 7 test files), scored by the same 102 hidden checks:

| Builder | Time | Tokens | Hidden checks passed |
|---|---|---|---|
| 3 Gemini Helium at once | 2 min 6 s | 239,102 | 102 of 102 |
| 1 Gemini Helium | 2 min 42 s | 102,627 | 102 of 102 |
| Astra | 5 min 7 s | 44,623 | 102 of 102 |

Planning took about 50 seconds more. Three builders were 22% faster than one and used 2.3 times the tokens. Tokens are counted differently by each program, so compare them only between the Gemini rows. Plain Claude was not run on this task.

In the first two tasks, Orchestra 2.0 was 5 to 10 times slower and no more correct on these. Claude token use could not be measured per session, so no saving is claimed. Whether it pays off on much larger tasks is untested. These are single runs, not a benchmark.

## Know before using

- **The script runs Gemini's code before anyone has read it.** Do not use it where unreviewed code could touch real data, money or secrets.
- A check that leaves a background process writing files can cause a false "outside the allowed files" stop: gitignore those files.
- It stops if files outside the plan's list change, but it cannot see changes to ignored files other than root `.env*`.
- Gemini may hard-code an expected value just to pass a check, so read the diff.
- Everything `agy` reads is sent to Google and everything `codex` reads is sent to OpenAI, including files outside the project folder. Use only the unmodified CLIs and follow their terms.
- `agy` has no reliable read-only mode, so when Gemini plans or reviews, the script compares the files before and after and stops if any changed.
- A Gemini review of Gemini's own code is a weaker check than one by Astra, and the fixes made after a review are not reviewed again.
- The secret check is a simple pattern match and looks at committed files only; it can miss things.
- With parallel builders the allowed-files check covers the plan as a whole, not each builder.
- The script starts only from a clean git commit and reverts nothing unless you run `--undo --yes`.
- No savings over plain Claude are claimed: compare `--stats` with your own work.

## Also here: Orchestra Claude

The same idea with only Claude. It comes with the `orchestra-2-0` plugin and needs neither `agy` nor `codex`. Say "use orchestra claude".

- The plan rates each part easy, normal or hard. Haiku, Sonnet or Opus starts on it, up to 3 at once.
- `referee.mjs` runs each part's check. Only a part that fails moves up to a stronger model, with the failure in its brief.
- The builders can read and write files but have no terminal. Edits outside the parts being built stop the run.
- An Opus reviewer that did not write the code reads the changes. What it finds goes back once, and if that breaks a check, the version that passed is put back.
- It remembers which model passed at which level (`--stats`) and skips a first model that mostly failed there. `--undo` works as above.

It uses only your Claude limit, so for huge work Gemini is easier on it. Your code goes to nobody but Anthropic. The builders cannot test their own code: that is the script's job, and each failure costs another builder.

## Also here: Maestro

A second, separate skill. You pick the main brain for any task, and it plans and does the work itself:

```
/plugin install maestro@orchestra
/maestro astra find the weak spots in my business idea
/maestro both should I rewrite this app or fix it?
```

Brains: `opus`, `fable` (Claude), `astra`, `sol` (through `codex`), `gemini` (through `agy`), `both` (Opus and Astra), a list such as `astra+gemini`, or `auto`. With no name it uses `auto`, which picks by the kind of task, who has limit left and how earlier results went; its starting order is a judgement, not a benchmark. It has short guides for code, design, writing, study, research, business, media and decisions, and Claude checks the result. Huge code jobs (about 10+ files or 800+ new lines) go to Orchestra if it is installed. If the check finds faults, the same brain gets them back once (`--faults`). `--status` shows who has limit left before you choose. The brains outside Claude refuse to start if they could read files that look like they hold keys.

## Coming from 1.x

`orchestra`, `orchestra-agy` and `orchestra-1-5` are replaced by `orchestra-2-0`. Uninstall the old one first. The old code is in the git history.

## Test

```
node --test "tests/*.test.mjs"
```
