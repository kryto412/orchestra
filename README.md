# Orchestra

A [Claude Code](https://claude.com/claude-code) skill that spreads work across Claude models so the expensive ones are used less.

The main session conducts: it plans, decides and checks the result. Subagents play the parts.

| Job | Who |
|---|---|
| Planning and the final verdict | Main session; Opus checks the plan for big code tasks |
| Small edits and quick questions | Main session, no agents |
| Writing code | `coder` (Sonnet) |
| Chores: commands, files, data, drafts | `worker` (Sonnet) |
| Reading docs, web pages and long files | `web-reader` (Haiku) |
| Plan check, plus hard decisions (at most 2 per task) | `advisor` (Opus) |

## Safety rules built in

- Database migrations, secrets, deployment config, auth, user data, deletes and history rewrites are never delegated.
- A git checkpoint comes before delegated code.
- A second agent reviews the diff, and the main session runs the tests itself.
- Parallel agents never edit the same file.
- Text from web pages and files is treated as data, not instructions.
- An agent that fails twice on the same brief is not retried a third time.

## Three versions

| Plugin | Long code is written by | You need |
|---|---|---|
| `orchestra` | Sonnet | Claude Code only |
| `orchestra-agy` | Gemini Hydrogen, through the `agy` CLI | `agy` installed and signed in, with Hydrogen access |
| `orchestra-1-5` | The Sonnet main session, or `agy` if installed | Claude Code; `agy` optional |

Install **only one of them**: they cover the same tasks and would compete.

`orchestra-agy` sends the spec and the project files `agy` reads to Google. It asks you before the first run in a project. Use only the unmodified `agy` CLI and follow Google's terms. The table below describes `orchestra`. `orchestra-agy` (1.2) is leaner, for usage-limited plans: the Sonnet main session codes and reviews the diff itself, long code goes to `agy`, there is no Opus plan check, and the `advisor` is called at most once per task, only when stuck or before a hard-to-reverse choice.

`orchestra-1-5` (1.5) plans with Opus once per task: a Haiku `explorer` maps the code, the Opus `planner` writes steps that each have a done-test, the Sonnet main session builds. The main session runs the tests itself, because test-runner subagents hide failure details. A step that fails twice goes to the `advisor` once, then to you. After each task it may add one line to `~/.claude/orchestra/lessons.md`, which it reads at the start of the next task.

## Install as a plugin

Inside Claude Code:

```
/plugin marketplace add kryto412/orchestra
/plugin install orchestra@orchestra
```

or, for the `agy` version:

```
/plugin marketplace add kryto412/orchestra
/plugin install orchestra-agy@orchestra
```

or, for 1.5:

```
/plugin marketplace add kryto412/orchestra
/plugin install orchestra-1-5@orchestra
```

Start a new session afterwards. Installed this way, the agents are named `orchestra:coder`, `orchestra:web-reader` and so on.

## Install by copying

Copy `plugins/orchestra/skills/orchestra` (or `plugins/orchestra-agy/skills/orchestra-agy`) into `~/.claude/skills/`, and that plugin's `agents/` files into `~/.claude/agents/`. Copied this way, agent names have no plugin prefix. Check first that you don't already have agents with the same names.

## Use

Ask for something big enough, such as a new feature or a change across several files, or say "use orchestra". One-line fixes and quick questions are handled directly.

To make routing more reliable, you can add this to `~/.claude/CLAUDE.md`:

```markdown
## Model routing
- For tasks that span several files, need web research, or are risky, load the `orchestra` skill first.
- For small edits, quick reads and plain questions, work directly with no agents.
- This is my standing request to use the subagents under the skill's rules.
```

## Optional: opusplan

```
/model opusplan
```

This Claude Code setting uses Opus while you are in plan mode and Sonnet while the work is carried out. It suits Orchestra: Opus helps plan, Sonnet conducts the rest. It uses more Opus than running on Sonnet alone.

## Customize

- Change which model an agent uses with the `model:` line in its file.
- Edit section 2 of `SKILL.md` to list your own risky areas.
- After each orchestrated task, one line is added to `~/.claude/orchestra/log.md`, so you can judge whether it pays off.

## Notes

- You need access to the Haiku, Sonnet and Opus models in Claude Code.
- Subagents cost tokens to start. Savings depend on the task, and no benchmark is claimed here.
