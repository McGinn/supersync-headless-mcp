# SuperSync MCP

An MCP server for [Super Productivity](https://super-productivity.com) that
works **without the app running**. It connects to your SuperSync server like
any other device, decrypts the end-to-end encrypted sync log in memory,
rebuilds your tasks with Super Productivity's own code, and lets an AI
assistant (Claude, ChatGPT, or any MCP client) read and update them.

> Unofficial. Not affiliated with the Super Productivity project.
> Forked from [yamichi77/supersync-mcp](https://github.com/yamichi77/supersync-mcp)
> (original Japanese documentation: [README.ja.md](README.ja.md)).

## How it works

```
MCP client ──HTTP /mcp──▶ supersync-mcp ──/api/sync/ops──▶ SuperSync server ◀── your devices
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
  twice. There is no delete tool.

## Tools

| Read (always) | Write (only when enabled) |
|---|---|
| `get_sync_status` | `create_task` (incl. subtasks, schedule, deadline, reminders) |
| `list_today` (Today list + overdue) | `update_task` (title, notes, schedule, deadline, reminders) |
| `search_tasks` (text, project, tag, done, archived) | `complete_task` / `reopen_task` |
| `list_tasks` / `get_task` | `update_task_tags` / `set_task_kanban_status` |
| `list_projects` / `list_tags` | `create_project` |
| `list_archived_tasks` | `create_board` / `update_board` |
| `get_board` | |

Not supported: deleting, archiving or restoring, reordering, time tracking.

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
  supersync-mcp:
    image: ghcr.io/mcginn/supersync-mcp:main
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
      - ./data:/data          # encrypted op cache, device ID and write outbox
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
| `SP_TIMEZONE` | process TZ | IANA zone deciding which day "today" and `YYYY-MM-DD` dates mean |
| `SUPERSYNC_BASE_URL` | | SuperSync server URL. If unset, credentials come from `secrets/supersync.json` |
| `SUPERSYNC_ACCESS_TOKEN` | | SuperSync access token |
| `SUPERSYNC_ENCRYPTION_PASSWORD` | | Your sync encryption password |
| `SUPERSYNC_ALLOW_HTTP` | `false` | Allow `http://` for a server on a private container network |
| `MCP_DATA_DIR` | `/data` (image) | Bearer mode data directory |
| `PORT` | `1901` | Listen port |

OIDC mode (`OIDC_ISSUER`, `MCP_RESOURCE`, roles, multiple accounts) is
documented in Japanese in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and
[docs/USER-ACCOUNTS.md](docs/USER-ACCOUNTS.md).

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

Tests use fixtures and mocked network calls; no credentials are needed. The
suite runs in `Asia/Tokyo` because its date fixtures assume it.
`src/smoke-write.ts` writes to a real account: only run it against a
dedicated test account.

To move to a new Super Productivity release, update `upstream.json` (commit
and SHA-256 of the codeload tarball), align the Angular/NgRx versions with
that release's lockfile, rebuild and run the tests.

## License

MIT. Upstream-derived code keeps its notice; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
