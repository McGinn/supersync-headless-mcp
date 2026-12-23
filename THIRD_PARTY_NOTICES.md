# Third-party notices

## Super Productivity

Source: https://github.com/super-productivity/super-productivity
Pinned revision: see [upstream.json](upstream.json).

Copyright (c) 2018 Johannes Millan.
License: MIT; full notice is preserved in [licenses/super-productivity-LICENSE](licenses/super-productivity-LICENSE).

This repository includes a copy of:
- ArchiveCompressionService._compressArchiveData → src/official-archive.ts

`npm run setup` downloads the pinned upstream source (checksum-verified) into
vendor-source/. The build bundles upstream reducers, operation conversion,
packages/sync-core and packages/shared-schema from it into dist/official.mjs
and dist/server.mjs. Container images ship those bundles together with
licenses/super-productivity-LICENSE.

src/archive.ts adapts the archive side effects from the pinned upstream implementation.
src/official-entry.ts bundles upstream reducers and operation conversion code.
Test fixtures are obtained from the pinned source archive during setup.
The downloaded source retains its own LICENSE. Generated bundles are local build artifacts.

The MIT notice above applies to upstream-derived code even when that code resides
outside vendor-source/. The project root LICENSE covers this project's original contributions.

## yamichi77/supersync-mcp, JoaoNov/supersync-mcp, nikchester/supersync-mcp

Sources: https://github.com/yamichi77/supersync-mcp (this project's origin),
https://github.com/JoaoNov/supersync-mcp and https://github.com/nikchester/supersync-mcp.

Copyright (c) 2026 sp-mcp contributors. License: MIT (same text as this
project's LICENSE).

Ported from JoaoNov/supersync-mcp (at 57cd790) and adapted to the pinned
Super Productivity release: src/change-log.ts, src/undo.ts, src/habits.ts,
src/habit-tools.ts, src/time-by-day.ts, src/worklog.ts, most of src/write.ts
(subtask, move, archive, delete, time, tag, habit, batch and undo writes) and
the corresponding tool registrations in src/tools.ts, plus their tests.
Ported from nikchester/supersync-mcp (at 95fa481): incremental projection
(src/projection.ts), startup warm-up and network-error causes (src/sync.ts),
and their tests.

## npm dependencies

Dependencies are declared in package.json and pinned in package-lock.json.
Their respective license files are distributed with the installed packages.
No node_modules or prebuilt dependency bundle is committed.
