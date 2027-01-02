---
name: orchestra-codex
description: Use for Orchestra Codex or Codex-only coding tasks with planning, checked builds, retries and review restricted to Codex.
---

# Orchestra Codex

Keep planning, edits, repairs and review within Codex. For a strict end-to-end run, the lead session must also be Codex. If another host opened this skill, explain that it already sees the request and hand off to the matching host before reading project files. Never silently use mixed Orchestra.

Use gpt-6.3-astra for planning when available. Follow [the shared run guide](../orchestra-claude/workflow.md) with this command on every round, including resume and undo. Resolve the script relative to this skill folder and run from the project root.

```text
node "<skill-folder>/../orchestra-claude/referee.mjs" --provider codex
```

For each assignment use the installed worker from the project root. Pass the exact model and brief path printed by the referee as separate arguments. On Windows the worker launches the standalone npm CLI with its own sandbox helpers.

```text
node "<skill-folder>/worker.mjs" build MODEL "BRIEF"
node "<skill-folder>/worker.mjs" review MODEL "BRIEF"
```

Builds use workspace-write. Reviews use read-only. Save only a successful review's stdout to `.orchestra/review.md`. A zero exit code means the model answered. Run the referee again to verify the actual files and checks. Never copy suggested code from a reply to make a failed edit appear successful.

Use Luna for easy work, Sol for normal work and Astra for hard work and review as scheduled. For visual inspection use Terra (`gpt-6.1-terra`) if available within Codex. Keep its findings separate from the code review.

If a requested model cannot run or the provider hits quota, pause and report the blocked job. Never impersonate a completed builder or switch providers.
