// Date fixtures are written for a fixed zone so results do not depend on the
// developer's or CI runner's local timezone. node --test runs every file in
// its own process, so the zone is chosen per file: tests ported from
// JoaoNov/supersync-mcp assume Europe/Brussels, the original ones Asia/Tokyo.
import {basename} from 'node:path';
const BRUSSELS=new Set(['batch','habits','set-task-time','time-by-day','time-tracking','undo-log','worklog-report','write-sequence','archive-done','delete-task','move-task','subtask-tools','tags']);
const file=basename(process.argv[1]??'').replace(/\.test\.ts$/,'');
process.env.SP_TIMEZONE=BRUSSELS.has(file)?'Europe/Brussels':'Asia/Tokyo';
