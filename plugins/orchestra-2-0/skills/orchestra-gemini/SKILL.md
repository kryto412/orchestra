---
name: orchestra-gemini
description: Use for Orchestra Gemini or Gemini-only coding tasks with planning, checked builds, retries and review restricted to Gemini.
---

# Orchestra Gemini

Keep planning, edits, repairs and review within Gemini. For a strict end-to-end run, the lead session must also be Gemini. If another host opened this skill, explain that it already sees the request and hand off to the matching host before reading project files. Never silently use mixed Orchestra.

Use gemini-helium-high for planning when available. Follow [the shared run guide](../orchestra-claude/workflow.md) with this command on every round, including resume and undo. Resolve the script relative to this skill folder and run from the project root.

```text
node "<skill-folder>/../orchestra-claude/referee.mjs" --provider gemini
```

Use the official Antigravity CLI. Confirm the model with `agy models`. Run `agy -p "Read the assigned brief at PATH and follow it." --model MODEL --output-format json --print-timeout 20m` from the project root. Substitute only the exact path and model printed by the referee, as separate arguments without shell interpolation. For review, extract the final answer from the response, never the JSON envelope. Helium Low, Medium and High start easy, normal and hard parts. XHigh handles difficult retries. Do not grant additional permissions for review.

If a requested model cannot run or the provider hits quota, pause and report the blocked job. Never impersonate a completed builder or switch providers.
