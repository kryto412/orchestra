# Planner brief

Send this, filled in:

```
Done card (approved by the user, do not change it):
<done card>

Code map:
<contents of .orchestra/map.md>

Decisions already made:
- <decision>

Lessons:
- <lesson lines for this project or all>

Return only the plan, in exactly the format below. It is given to another model that sees nothing else.
```

## Plan format

Headings and `-` items are read by a script, so keep them exact.

```markdown
## Done card
The sign-up form shows "Email already used" under the field.
## Steps
1. Add the duplicate check in src/users.js. Check: the new test passes.
2. Show the message in src/form.js. Check: the new test passes.
## Files
- src/users.js
- src/form.js
- test/
## Checks
- node --test test/
## Screenshots
- npm run shots
- output: .orchestra/shots/
```

- One path or command per item, with no notes after it.
- Checks must not start watchers or background processes; files they produce should be gitignored.
- **Files:** everything that may change. A trailing slash allows a whole folder. Include test files.
- **Checks:** shell commands, cheapest first, on Windows run by `cmd.exe`. At least one must run the code. If the project has no test, a step must write one.
- **Screenshots:** only for UI or video work, and only if the project can already produce images; otherwise leave the section out.
- Never list `.env` files, and never write checks that touch real data, money or secrets.
