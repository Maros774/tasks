# Tasks

A task board and GitHub status panel that your coding agent keeps up to date.

- The agent (Codex, Claude Code, any MCP client) gets one MCP tool, `tasks`, and keeps
  the board current: what runs now, the steps done, what waits on whom.
- A local page, <http://127.0.0.1:4777>, shows the board beside your open pull requests
  and issues: CI, reviewers, and whose move it is, in colour. It redraws the moment the
  agent changes something.

The board lives in `~/.tasks/board.json`, so every agent window shares it and it survives
restarts. Pull requests and issues are read with your own `gh` login every few minutes.

Upgrading from Tasky: on the first start, the board and config in `~/.tasky` are copied to
`~/.tasks` wherever `~/.tasks` has none yet (the old folder stays). Stop running Tasky sessions first, as their later changes
stay in `~/.tasky`, and rename the `tasky` entry in your agent config to `tasks`. If the copy
fails, `tasks` stops with the reason instead of starting on an empty board.

## Requirements

- Node.js 20 or newer
- [GitHub CLI](https://cli.github.com), signed in (`gh auth status`)

## Set up with Codex

Add the server to `~/.codex/config.toml`:

```toml
[mcp_servers.tasks]
command = "npx"
args = ["-y", "github:Maros774/tasks#v0.1.0", "mcp"]
# The first start downloads the package; give it more than Codex's default 10 s.
startup_timeout_sec = 60
```

`npx github:…` needs `git` on your PATH. Codex starts the server with every session; the
first one also serves the panel, and when that session ends another running one takes it
over within 20 seconds. Open it with:

```bash
npx -y github:Maros774/tasks#v0.1.0 open
```

To have the panel without Codex running, start it on its own:

```bash
npx -y github:Maros774/tasks#v0.1.0 serve
```

Tell the agent to use it, for example in your `AGENTS.md`:

```md
Keep the Tasks board up to date with the `tasks` tool: add a task when work starts,
tick steps as they finish, set `mine: true` with `next` when the next move is mine,
start `next` with "agent:" while you work on it, and remove a task when it is done.
```

## Set up with Claude Code

```bash
claude mcp add --scope user tasks -- npx -y github:Maros774/tasks#v0.1.0 mcp
```

## Windows

`npx` is `npx.cmd` there, so start it through `cmd /c`: in Codex `command = "cmd"` and
`args = ["/c", "npx", "-y", "github:Maros774/tasks#v0.1.0", "mcp"]`; in Claude Code
`claude mcp add --scope user tasks -- cmd /c npx -y github:Maros774/tasks#v0.1.0 mcp`.

## Settings

`~/.tasks/config.json` (created by you; every field is optional):

```json
{
  "repos": ["acme/shop", "acme/platform-monorepo"],
  "repoAliases": { "acme/platform-monorepo": "platform" },
  "people": {
    "octocat": { "name": "Mona", "initials": "MO" },
    "hubot": { "name": "Hubot", "initials": "HB" }
  },
  "port": 4777,
  "syncMinutes": 3
}
```

"Mine" is decided by the login `gh` is signed in as: PRs you wrote or review, issues
assigned to you, and board tasks the agent marks `mine`.

## The tool

One tool, `tasks`, with an `action`:

| Action    | Arguments                    | Does                              |
| --------- | ---------------------------- | --------------------------------- |
| `list`    | –                            | returns the board                 |
| `upsert`  | `task`                       | adds a task or replaces it by id  |
| `step`    | `id`, `step` (index), `done` | ticks or unticks a step           |
| `remove`  | `id`                         | removes a task                    |
| `replace` | `tasks`                      | replaces the whole board          |

A task: `{ id, title, group: now|next|waiting|backlog|chores, repo?, steps?: [{ text, done }], next?, mine?, url? }`.

## Colours

- lime: your move ("čaká na tvoje review", "→ ty → …")
- red: something of yours is broken or sent back (CI fails, changes requested, `bug`)
- green: it can go in (approved, CI passed, `ready-*`)
- amber: waiting on someone else (`needs-*`, "čaká na autora")
- violet: an agent is working on it

## Privacy

The panel listens on 127.0.0.1 only, answers only to the `127.0.0.1` and `localhost`
host names, and starts a GitHub read only for its own page. Nothing leaves your machine
except the `gh` calls to GitHub.

## Development

```bash
npm install
npm test
TASKS_HOME=/tmp/tasks-dev node bin/tasks.mjs serve
```
