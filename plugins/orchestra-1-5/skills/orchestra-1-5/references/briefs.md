# Brief template

Subagents start with no context. Write full sentences. Never put caveman or lean style in a brief.

```
Goal: <one or two sentences: what should exist or be answered when this is done>

Files you may edit:
- <path, or "none, read-only">

Files you must NOT touch:
- <path or "anything not listed above">

Decisions already made (do not reopen):
- <decision from this conversation>

Done means:
- <observable check, e.g. "npm test passes" or "the quote and URL for X are returned">

Return at most 15 lines: done / not done, files changed, commands run and results, anything guessed or skipped.
```

## Example: explorer
Goal: Map how posts are created and saved, for planning a "slug from title" feature.
Files you may edit: none, read-only.
Done means: the files, functions and types involved, and how they call each other, in at most 30 lines.

## Example: planner
Goal: Posts get a URL slug made from the title on save; old posts keep working.
Constraints: Next.js 15 app router; no schema change unless the plan argues for it; Vercel deploys on push.
Decisions already made: use the existing `slugify` package.
Lessons: [blog] `npm test` needs `DATABASE_URL` from `.env.test`.
Code map: <the explorer's summary>
Ask: approach, steps with files and a done-test each, risks, blocking questions. No code.

## Example: test-runner
Goal: Check step 2 of the plan.
Run: `npm test -- slug` and `npm run lint` in `C:\path\to\project`.
Done means: pass, or each failure with file:line and the error line.

## Example: web-reader
Goal: Find what the Next.js docs say about caching of `fetch` in the App Router.
Files you may edit: none, read-only.
Decisions already made: we are on Next.js 15.
Done means: exact quotes with source URLs for the default caching behaviour and how to opt out.

## Example: advisor
Decision: step 3's done-test still fails after 2 fixes: <error line>.
Tried: <fix 1>, <fix 2>.
Options: (A) <option>, (B) <option>, (C) <option>.
Constraints: live data, no downtime.
Snippet: <the relevant lines only>
Ask: pick one with reasons and the main risk. No code.
