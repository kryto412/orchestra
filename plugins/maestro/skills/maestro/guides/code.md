# Code

**Good**
- Does what was asked, including empty, wrong and huge input, and nothing extra.
- Follows how this project already does things: names, folders, libraries.
- Errors are shown or raised, never swallowed.

**Brief needs:** the files involved, how to run it, the exact error text for a bug, what must not change.

**Check:** run the build, lint and tests, then use it the way the user will (open the page, run the command). For a bug, reproduce it before and after. Read the whole diff. Look for values written in just to pass a test.

**Traps:** tests that only repeat the code; a fix that hides the symptom; new packages nobody asked for. Over about 10 files, offer an Orchestra run if that skill is installed.
