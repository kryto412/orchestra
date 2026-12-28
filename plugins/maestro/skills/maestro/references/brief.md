# Brief another brain

The brain sees nothing of this chat and may not be able to browse, so everything it needs goes in, with sources:

```
Goal: <what the user wants and what it is for, in their words>
Done when: <2-5 points that can be checked>
Facts: <what you know that matters: files, numbers, links read, what was tried>
Limits: <language, length, budget, what not to touch>
What good looks like: <the "Good" lines from the guide, and rules of any other skill you loaded>
Hand back: <the exact form: the finished text, a table, edited files>
```

No opinion of yours in it: it steers the brain. No passwords, keys or other people's private details. The user's own private details (age, health, family, address, exact finances) go in only if they typed them for this task; otherwise write the limit without the reason, such as "cannot open a seller account".

## Run it

**Astra, Sol, Gemini:** save the brief to a new temp file and run, in the background if it may take over 2 minutes:

```bash
node <this skill's folder>/ask.mjs --brains astra --brief <brief file> --out <new temp folder>
```

From the brief alone: add nothing. To read this project: `--read`. To edit it: `--work` (one brain; needs git with everything committed; `--out` outside the project). `--effort low|medium|high|xhigh` (default high), `--minutes N` (default 10). What they read is sent to OpenAI or Google.

**Opus, Fable:** one subagent (`general-purpose`) with `model: opus` or `model: fable`. The user picking that brain is their request for it.

## Send faults back

Write each fault to a file (where it is, what is wrong, the correct fact with its source), then run the same command again with the same `--brief`, `--out` and mode, plus `--faults <file>`. For Opus or Fable, send the subagent the same three things. The fix run itself fails: deliver the last good answer and name each fault still in it.

## Several brains

Give all of them the same brief, at the same time. If one of them is you, write your answer to a file before you open theirs. To edit files, all of them only propose (`--read`, no edits by you either); after you have compared, the best one makes the edits alone.

Settle disagreements about facts by looking them up or running them, never by counting votes. Choose the answer that meets "Done when" best with the fewest wrong facts: that brain is now the main brain. Deliver its answer whole, with no numbers averaged or parts mixed in, and send faults back to it alone. A good point only the other one made goes under "They disagreed on".

## When something goes wrong

- `FAILED` (limit used up, not installed, timed out): say so in one line. If the user picked that brain, ask before using another one. With several, go on with those that answered and say who is missing.
- Fable answers "requires usage credits": the user's plan does not include it. Say so and offer `opus` or `astra`. Never turn on or buy credits.
- `REFUSED`: it says why. Over keys or passwords, tell the user which files; use `--allow-secrets` only on their yes. Over uncommitted changes, ask before committing.
- `WARNING`: show the user what changed. Do not revert without asking.
