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

## npm dependencies

Dependencies are declared in package.json and pinned in package-lock.json.
Their respective license files are distributed with the installed packages.
No node_modules or prebuilt dependency bundle is committed.
