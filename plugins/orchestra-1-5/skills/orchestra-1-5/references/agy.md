# Running Gemini Hydrogen through agy

## Setup
- Find agy: `command -v agy`, otherwise look for `agy` or `agy.exe` in `~/.gemini/bin/`.
- Pick the model: run `agy models`, choose a Gemini Hydrogen model (the High variant is a good default), and save its slug in `~/.claude/orchestra/agy-model.txt`. Read it from there next time.
- agy must have been signed in once interactively; headless runs cannot sign in.
- Never use `--dangerously-skip-permissions`. Do not pass `--mode`; the default mode works headless.
- If agy is missing or not signed in, tell the user and use Sonnet instead.

## Spec
Save it as `.orchestra/spec-<slug>.md` and add `.orchestra/` to `.git/info/exclude`. Full sentences, under 6,000 characters:
- Goal, in one paragraph
- Files it may create or edit, and files it must NOT touch
- Decisions already made: stack, names, one existing file to copy the style from
- "Do not open .env files or anything with secrets. Do not run git commands. Do not install packages or run other commands that download things."
- "Finish with a list of the files you changed and anything you are unsure about."

## Run
Run in the background, one agy job at a time (Bash tool):

```bash
AGY="$(command -v agy || ls ~/.gemini/bin/agy ~/.gemini/bin/agy.exe 2>/dev/null | head -1)"
"$AGY" -p "$(cat .orchestra/spec-<slug>.md)" --model "$(cat ~/.claude/orchestra/agy-model.txt)" --output-format json --print-timeout 20m < /dev/null > .orchestra/out-<slug>.json 2> .orchestra/err-<slug>.txt
```

- Wait for the background task to finish. Do not poll in a loop.
- The JSON file stays empty until agy exits. A "waiting for background task" notice in stderr is normal.

## Check the result
1. Read only `status`, `error`, `usage.total_tokens` and the last part of `response` from the JSON, plus stderr. Never paste the whole output.
2. Exit code 0 does not mean success. If agy could not get an approval it skips that step, still exits 0, and only notes it in stderr. Look for denied tools, then check the actual files.
3. Continue with scope check, tests and review (SKILL.md, steps 4-6).

## Quota
If `status` is `ERROR` and the error or stderr mentions quota, rate limit or capacity, do not retry in a loop. Ask the user:
1. Give it to Sonnet (recommended)
2. Do the critical part now and leave the rest until the quota resets
3. Opus writes it (most expensive)
