# Brief template

Subagents start with no context. Write full sentences.

```
Goal: <one or two sentences: what should exist or be answered when this is done>

Files you may edit:
- <path>

Files you must NOT touch:
- <path, or "anything not listed above">

Decisions already made (do not reopen):
- <decision>

Done means:
- <observable check, for example "npm test passes">

Return at most 15 lines: done or not, files changed, commands run and results, anything guessed or skipped.
```

## Example: coder
Goal: Turn post titles into URL slugs when the post form is saved.
Files you may edit: `app/posts/form.tsx`, `lib/slug.ts`.
Files you must NOT touch: `db/schema.ts` and anything not listed.
Decisions already made: use the existing `slugify` package; no schema change.
Done means: `npm test -- slug` passes and `npm run lint` is clean.

## Example: web-reader
Goal: Find what the framework docs say about default caching of `fetch`.
Files you may edit: none. This is read-only.
Done means: exact quotes with source URLs for the default behaviour and how to opt out.

## Example: advisor
Decision: add a nullable column or a separate table for the new field?
Options: (A) nullable column, (B) separate table, (C) JSON column.
Constraints: live data, no downtime.
Snippet: <only the relevant schema lines>
Ask: pick one, with reasons and the main risk. No code.
