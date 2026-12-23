import test from 'node:test';import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
// dates.ts reads SP_TIMEZONE once at import, so each zone runs in its own process.
function dayIn(zone:string,ms:number){
 const code=`const d=await import('./src/dates.ts');const official={getStartOfNextDayDiffMs:()=>0};console.log(JSON.stringify({zone:d.TIMEZONE,tz:process.env.TZ,day:d.dateContext(official,{},${ms}).today}));`;
 return JSON.parse(execFileSync(process.execPath,['--import','tsx','--input-type=module','-e',code],{env:{...process.env,SP_TIMEZONE:zone,TZ:''},encoding:'utf8'}).trim());
}
test('SP_TIMEZONE decides the calendar day and the process TZ',()=>{
 const instant=Date.UTC(2026,9,15,0,0); // 2026-10-15 09:00 Tokyo, 2026-10-14 20:00 Toronto
 assert.deepEqual(dayIn('Asia/Tokyo',instant),{zone:'Asia/Tokyo',tz:'Asia/Tokyo',day:'2026-10-15'});
 assert.deepEqual(dayIn('America/Toronto',instant),{zone:'America/Toronto',tz:'America/Toronto',day:'2026-10-14'});
});
test('an invalid SP_TIMEZONE stops startup',()=>{
 assert.throws(()=>dayIn('Not/AZone',0),/SP_TIMEZONE_INVALID/);
});
