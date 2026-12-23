# supersync-headless-mcp

An MCP server for [Super Productivity](https://super-productivity.com) that
works **without the app running**. It connects to your SuperSync server like
any other device, decrypts the end-to-end encrypted sync log in memory,
rebuilds your tasks with Super Productivity's own code, and lets an AI
assistant (Claude, ChatGPT, or any MCP client) read and update them.

> Unofficial. Not affiliated with the Super Productivity project.
> Started as a fork of [yamichi77/supersync-mcp](https://github.com/yamichi77/supersync-mcp)
> (original Japanese documentation: [README.ja.md](README.ja.md)), with tools
> ported from [JoaoNov/supersync-mcp](https://github.com/JoaoNov/supersync-mcp)
> and [nikchester/supersync-mcp](https://github.com/nikchester/supersync-mcp).
> See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## How it works

```
MCP client ──HTTP /mcp──▶ supersync-headless-mcp ──/api/sync/ops──▶ SuperSync server ◀── your devices
                           │ decrypts in memory
                           │ replays the op log with the app's own reducers
                           └ writes = new encrypted ops, like any other device
```

- **Reads** download the operation log, decrypt it, and replay it through
  Super Productivity's reducers and operation converter, compiled from a
  pinned, checksum-verified upstream revision ([upstream.json](upstream.json)).
  Nothing about task behaviour is re-implemented by hand.
- **Writes** become ordinary encrypted operations under the server's own
  device ID. Your other devices apply them with their own code.
- **It fails closed.** Unknown operation types, a newer sync schema,
  decryption failures, or gaps in the log stop it with an error instead of
  guessing.
- **Writes are guarded.** Every write re-syncs first, must quote the
  `serverSeq` it last read (so it is rejected if anything changed since),
  and is stored in a local outbox before sending, so a retry can never apply
  twice. Each write is predicted with the official reducers and checked
  before it is sent.
- **Deleting is a separate switch.** `delete_task`, `delete_habit` and
  undoing a create need `MCP_DELETE_ENABLED=true` on top of writes.
- **Every write is logged** (append-only, in the data directory) with the
  before and after state of what it touched, so `undo_change` can reverse it
  if nothing has changed since.

## Tools

**Read (always):**

| Tool | |
|---|---|
| `get_sync_status` | serverSeq, write mode, task count |
| `list_today` | Today list in app order, overdue tasks, overdue deadlines; optional `timezone` when travelling |
| `search_tasks` | text, project, tag, done, scheduled-day range, archived |
| `list_tasks` / `get_task` / `list_archived_tasks` | |
| `list_projects` / `list_tags` / `get_board` | |
| `get_task_time` | time spent, estimate, per-day worklog of one task |
| `time_by_day` / `worklog_report` | tracked time per day, or grouped by day/project/task (default: this week) |
| `list_habits` / `get_habit` | habits (simple counters) with today's value, streak, day history |
| `list_changes` | the write log |

**Write (`MCP_WRITE_ENABLED=true`):**

| Area | Tools |
|---|---|
| Tasks | `create_task`, `update_task` (title, notes, schedule, deadline, reminders), `complete_task`, `reopen_task`, `move_task` (to another project), `archive_done_tasks` (like Finish Day) |
| Subtasks | `create_subtask`, `reorder_subtask`, `detach_subtask`, `attach_task` |
| Tags & boards | `update_task_tags`, `set_task_kanban_status`, `create_tag`, `rename_tag`, `create_board`, `update_board`, `create_project` |
| Time | `log_task_time`, `set_task_time` (exact value for a day), `set_task_estimate` |
| Habits | `create_habit`, `update_habit`, `increment_habit`, `set_habit_value`, `set_habit_values`, `toggle_habit_day` |
| Several at once | `batch`: up to 20 operations in one conflict-checked upload; later operations can use IDs created by earlier ones; contradicting operations are rejected before anything is sent |
| Undo | `undo_change` |
| Delete (`MCP_DELETE_ENABLED=true` too) | `delete_task`, `delete_habit` |

Not supported: deleting projects or tags, restoring archived tasks, notes,
repeating tasks, issue providers.

## Compatibility

Each release targets one Super Productivity version, the one in
[upstream.json](upstream.json) (currently **v20.3.2**, sync schema 4).
Keep this server on the same version as your apps. If your apps move to a
newer sync schema, the server refuses to read or write until it is updated.

## Quick start (Docker, bearer token)

Bearer mode is for running behind something you trust that holds the token,
such as an MCP gateway on a private network. For direct internet exposure,
use OIDC mode (below).

1. **Get a SuperSync access token.** Open your SuperSync server's web page,
   log in, and use **Copy Token**. Tokens are long-lived (365 days by default
   on the official server), so note when to replace it.
2. **Run it:**

```yaml
services:
  supersync-headless-mcp:
    image: ghcr.io/mcginn/supersync-headless-mcp:0.5.0
    restart: unless-stopped
    environment:
      MCP_AUTH_MODE: bearer
      MCP_BEARER_TOKEN: ${MCP_BEARER_TOKEN}        # openssl rand -hex 32
      MCP_WRITE_ENABLED: "false"                   # start read-only
      SP_TIMEZONE: America/Toronto                 # your timezone (IANA name)
      SUPERSYNC_BASE_URL: https://sync.example.com
      SUPERSYNC_ACCESS_TOKEN: ${SUPERSYNC_ACCESS_TOKEN}
      SUPERSYNC_ENCRYPTION_PASSWORD: ${SUPERSYNC_ENCRYPTION_PASSWORD}
    volumes:
      - ./data:/data          # encrypted op cache, device ID, write outbox, write log
    ports:
      - "127.0.0.1:1901:1901"
```

3. Point your MCP client at `http://<host>:1901/mcp` with the header
   `Authorization: Bearer <MCP_BEARER_TOKEN>`. Call `get_sync_status`, then
   `list_today`.
4. When reads look right, set `MCP_WRITE_ENABLED: "true"`. **Try writes on a
   separate test SuperSync account first.**

The `/data` volume must be writable by uid 1000. Keep it: it holds this
server's device ID and any pending writes.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `MCP_AUTH_MODE` | `oidc` | `bearer` (static token) or `oidc` (Keycloak JWTs with roles) |
| `MCP_BEARER_TOKEN` | | Bearer mode: shared secret, at least 32 characters |
| `MCP_WRITE_ENABLED` | `false` | Bearer mode: expose write tools |
| `MCP_DELETE_ENABLED` | `false` | Also allow removing data: `delete_task`, `delete_habit`, and undoing a create (both modes) |
| `SP_TIMEZONE` | process TZ | IANA zone deciding which day "today" and `YYYY-MM-DD` dates mean |
| `SUPERSYNC_BASE_URL` | | SuperSync server URL. If unset, credentials come from `secrets/supersync.json` |
| `SUPERSYNC_ACCESS_TOKEN` | | SuperSync access token |
| `SUPERSYNC_ENCRYPTION_PASSWORD` | | Your sync encryption password |
| `SUPERSYNC_ALLOW_HTTP` | `false` | Allow `http://` for a server on a private container network |
| `MCP_DATA_DIR` | `/data` (image) | Bearer mode data directory |
| `DAY_START_HOUR` | `4` | Time reports: hour the working day ends when the account has no start-of-next-day setting |
| `CHANGE_LOG_MAX_BYTES` | `1048576` | Write log size before it rotates once to `.1` |
| `PORT` | `1901` | Listen port |

OIDC mode (`OIDC_ISSUER`, `MCP_RESOURCE`, roles, multiple accounts) is
documented in Japanese in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and
[docs/USER-ACCOUNTS.md](docs/USER-ACCOUNTS.md).

The server replays the whole log once at startup (bearer mode) and then
applies only new operations, so tool calls stay fast after the first boot.

Not included (yet): nikchester's built-in OAuth 2.1 sign-in and per-client
keys, for MCP clients that cannot send a static bearer token. Today, put an
OAuth proxy in front of bearer mode, or use OIDC mode.

## Security notes

- This process can decrypt all of your sync data. Run it on a host you trust.
- Never put tokens, the encryption password, `data/` or logs into issues.
- Bearer mode compares tokens in constant time. Bind to localhost or a private
  network and keep TLS and authentication of remote callers in front of it.

## Development

Node.js 24:

```sh
npm ci
npm run setup   # fetch the pinned upstream source into vendor-source/ (checksum-verified)
npm run build   # dist/official.mjs + dist/server.mjs
npm run check
npm test
```

Tests use fixtures and mocked network calls; no credentials are needed. Each
test file runs in a fixed timezone (see `tests/setup-timezone.ts`).

`npm run live-write-test` exercises every write tool against a real SuperSync
server. It refuses to run unless the access token belongs to
`SP_LIVE_TEST_EMAIL`: use a throwaway account, never your real one.

To move to a new Super Productivity release, update `upstream.json` (commit
and SHA-256 of the codeload tarball), align the Angular/NgRx versions with
that release's lockfile, rebuild and run the tests.

## License

MIT. Upstream-derived code keeps its notice; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
