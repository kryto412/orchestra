# Orchestra 2.0 design

## Why

Orchestra 1.5 has four problems:

- Gemini's code often does not run, and Claude spends its turns finding and fixing that.
- This uses up Claude usage on a Pro plan.
- Tasks take too long.
- There are three versions and many roles, so steps get skipped.

## Goal

Errors in Gemini's code go back to Gemini, not to Claude. Claude writes the brief and judges the result.

## Non-goals

- Not a paid product.
- No parallel agents, no dashboard, no background service.
- No automatic judging of how a UI or video looks. A person or Claude still looks at it.

## Approaches

- **A. Trim 1.5.** Optional planner and explorer, stricter brief. Fastest, but Claude still fixes the errors.
- **B. Check-and-return loop (chosen).** A script runs Gemini, runs the checks and sends failures back to Gemini. It targets all four problems. It needs a script that must itself be tested, and the savings are unproven until measured.
- **C. Gemini also plans and reviews.** Lowest Claude usage, weakest quality, which is already the main complaint.

## How it works

### Task sizes

- **Small** (under 3 files and under about 150 new lines): not an Orchestra task. Claude just does it.
- **Big:** Claude asks any open questions, then the explorer maps the code, the planner writes the plan, Claude writes one brief with its check commands, and runs the script.

### Explorer and planner

Both stay. In 1.5 they were skipped because general rules (the app says not to spawn agents unless asked; the user's own settings said no subagents for reads) outweighed the skill, and nothing checked. The skill therefore states that invoking it is the request for both, and the README tells users to add the same standing request to their `CLAUDE.md`.

- **Explorer (Haiku):** one call per big task, returning files, symbols and how they connect, saved to `.orchestra/map.md`. Skipped only for a project with no code yet, or when `graphify-out/` already answers.
- **Planner (Opus):** one call per big task, returning steps with a check for each, saved to `.orchestra/plan.md`.
- **Enforcement:** the script refuses to start without both files (the map may instead state why it was skipped). It can check that they exist, not who wrote them.
- The skill says these two calls are part of the task, so a general "no subagents for reads" rule does not cancel them.

The cost is one Opus call per big task, which uses more of the plan's limit than leaving it out.

### The brief

Goal, files Gemini may edit, files it must not touch, decisions already made, and **check commands**. Every brief has at least one check that actually runs the code. A syntax check alone does not count. If the project has no test, the brief asks Gemini to write one and Claude reads that test before trusting it.

### The script: `orch.mjs`

One Node file with no dependencies.

Input: the brief file, the plan and map files, the list of allowed files, the check commands, the number of fix rounds (default 2).

1. Stop if the plan or map file is missing, or git has uncommitted changes. The clean commit is the checkpoint.
2. Run agy with the brief and record its conversation ID.
3. Before running any check, stop if a file outside the allowed list changed, including package and lock files.
4. Run the checks.
5. On failure, send the end of the error output to the same agy conversation and go to step 3. At most 2 fix rounds.
6. Print a short summary: passed or failed, rounds used, files changed, failing lines, Gemini tokens. Add one line to the usage log.

It stops at once and says why on: agy missing or not signed in, a denied tool, a quota error, or a timeout. It never passes `--dangerously-skip-permissions` and never reverts anything.

### After the script

- **Passed:** Claude reads the diff. For visual work it also looks at screenshots or frames.
- **Failed:** Claude reads the failing lines and fixes them itself, at most 2 times. Then one Opus `advisor` call. Then it stops and explains the root cause.
- **agy stopped or missing** (quota, sign-in, timeout, denied tool): Claude says so and finishes the plan itself with the same checks, without waiting. `--resume` is used only if the user chooses to wait. This uses Claude's limit.

### Kept from 1.5

- Never delegated: database changes, secrets, auth, payments, user data, deletes, git history.
- The lessons file, read at the start of a task.
- A privacy line: whatever agy reads is sent to Google.

### Removed

- The `coder`, `worker` and `web-reader` agents from the plugin.
- The `orchestra-agy` and `orchestra-1-5` plugins. One plugin remains, `orchestra-2-0` (shown as Orchestra 2.0), version 2.0.0; `orchestra` is replaced by it. The old ones stay in git history.

## Features

All are part of the script, so Claude spends no turns on them.

- **Lessons to Gemini.** The script adds the lessons for this project and for "all" to every brief. When a fix round was needed, the summary shows the error so Claude can record a lesson.
- **Screenshots.** For UI and video work the brief may give a command that writes images. The script runs it after the checks pass and lists the image paths, so Claude looks once. The project supplies the command; the script does not drive a browser or render video itself.
- **Resume.** The script saves the run's state (conversation ID, round, checkpoint commit) in `.orchestra/run.json`. After a quota error or a stopped session, `--resume` continues it. It waits for the user to resume and never retries by itself.
- **Stats.** `--stats` reads the usage log and shows runs, pass rate, fix rounds, minutes and Gemini tokens. Each run records whether the plan and map files were present.

## Done card and project file

Both are instructions in the skill, not script code.

- **Done card.** Before the explorer runs, Claude shows a few lines: what the user will see, what is left out, and any example the user gave (their words or file, not a retelling). The user approves it. The explorer, planner and Gemini brief all include it unchanged.
- **Project file.** `.orchestra/project.md` holds the goal, decisions made and the next step, at most 30 lines. Claude reads it when a task starts and updates it when the task ends. It stays out of git, like the rest of `.orchestra/`.

## Faster and smarter

- The planner returns the brief itself, including the check commands, so Claude does not rewrite it.
- Checks run cheapest first and stop at the first failure.
- Fix rounds reuse the same agy conversation and send only the failing output.
- Git checkpoint, file-scope check and logging are done by the script.
- The script keeps the computer from idle sleep while it runs; it cannot stop a lid close.

No speed or quality multiple is promised. The old usage log is the comparison.

## Build order

1. The core loop, with its tests and one real run.
2. The done card and project file.
3. Lessons, then resume, then stats, then screenshots, each with its own test.

## Known risk

The script runs code Gemini wrote before Claude has read it. The allowed-files stop (step 3) limits what can change, but not what an allowed file does when run. Do not use the loop on a project where running unreviewed code could touch real data, money or secrets.

## Done means

- The script's own tests pass, using a fake agy: pass first time, pass after one fix, fail after two, file outside the list, quota error, dirty git, missing plan or map, lessons added to the brief, resume after a quota error, stats from a sample log, screenshot command listed.
- One real run with real agy where a failing check is sent back and fixed.
- The next 3 real tasks are compared with the old usage log: fix rounds Claude had to do itself, and time. If it is not better, say so.
- README rewritten, plugin validated, no personal details in the repo.

## Left to the builder

- agy's JSON field names for the conversation ID and token count. Check against a real run first. If there is no ID, use `--continue`.
- The script's argument format and summary wording.
