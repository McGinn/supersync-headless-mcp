/**
 * Live write test against a REAL SuperSync server, for a THROWAWAY account only.
 *
 *   SP_LIVE_TEST_EMAIL=throwaway@example.com \
 *   SUPERSYNC_BASE_URL=https://sync.example.com \
 *   SUPERSYNC_ACCESS_TOKEN=... SUPERSYNC_ENCRYPTION_PASSWORD=... \
 *   npm run live-write-test
 *
 * Refuses to run unless the access token belongs to SP_LIVE_TEST_EMAIL. If the
 * account is empty it is seeded with upstream's frozen test state (encrypted
 * snapshot, as the app does on first sync). It then drives every write tool
 * through the real HTTP server (bearer mode), checks idempotent retries, stale
 * reads and reused request IDs, and verifies the result from a second,
 * independent instance (own data dir = own SuperSync device) that also makes a
 * concurrent edit. Prints one line per step; exits non-zero on failure.
 */
import assert from 'node:assert/strict';
import {spawn,type ChildProcess} from 'node:child_process';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {encrypt} from '@sp/sync-core';
import {CURRENT_SCHEMA_VERSION} from '@sp/shared-schema';

const env=process.env;
const base=env.SUPERSYNC_BASE_URL!,token=env.SUPERSYNC_ACCESS_TOKEN!,password=env.SUPERSYNC_ENCRYPTION_PASSWORD!;
assert.ok(base&&token&&password,'SUPERSYNC_BASE_URL, SUPERSYNC_ACCESS_TOKEN and SUPERSYNC_ENCRYPTION_PASSWORD are required');
const claims=JSON.parse(Buffer.from(token.split('.')[1]??'','base64url').toString('utf8'));
if(!env.SP_LIVE_TEST_EMAIL||claims.email!==env.SP_LIVE_TEST_EMAIL){
 console.error('Refusing: SP_LIVE_TEST_EMAIL must be set and equal the access token\'s email. Never run this against a real account.');process.exit(2);
}
const step=(name:string,detail:unknown='')=>console.log(JSON.stringify({step:name,ok:true,...(detail&&typeof detail==='object'?detail:{detail})}));
const api=async(path:string,init:RequestInit={})=>{
 const r=await fetch(new URL(path,base),{...init,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...init.headers}});
 const text=await r.text();if(!r.ok)throw new Error(`${path} ${r.status}: ${text.slice(0,300)}`);return text?JSON.parse(text):{};
};

// 1. Seed an empty account with an encrypted snapshot, as the app does.
const first=await api('/api/sync/ops?sinceSeq=0&limit=1');
if(first.latestSeq===0){
 const fixture=JSON.parse(readFileSync('vendor-source/src/app/op-log/validation/test-fixtures/frozen-state-v18.15.json','utf8')).state;
 const clientId='live-test-seed-'+randomBytes(4).toString('hex');
 const res=await api('/api/sync/snapshot',{method:'POST',body:JSON.stringify({state:await encrypt(JSON.stringify(fixture),password),clientId,reason:'initial',
  vectorClock:{[clientId]:1},schemaVersion:CURRENT_SCHEMA_VERSION,isPayloadEncrypted:true,opId:(await import('uuidv7')).uuidv7()})});
 assert.equal(res.accepted,true,JSON.stringify(res));step('seed_snapshot',{serverSeq:res.serverSeq});
}else step('account_already_seeded',{latestSeq:first.latestSeq});

// 2. Two independent server instances = two SuperSync devices.
const bearer=randomBytes(24).toString('hex');
const children:ChildProcess[]=[];const dirs:string[]=[];
async function startServer(opts:{deletes:boolean}={deletes:true}){
 const dir=mkdtempSync(join(tmpdir(),'sp-live-'));dirs.push(dir);const port=21000+Math.floor(Math.random()*20000);
 const child=spawn(process.execPath,['dist/server.mjs'],{env:{...env,PORT:String(port),MCP_AUTH_MODE:'bearer',MCP_BEARER_TOKEN:bearer,MCP_WRITE_ENABLED:'true',MCP_DELETE_ENABLED:String(opts.deletes),MCP_DATA_DIR:join(dir,'data')},stdio:['ignore','pipe','inherit']});
 children.push(child);
 await new Promise<void>((ok,fail)=>{child.stdout!.on('data',d=>{if(String(d).includes('"listening"'))ok();});child.on('exit',c=>fail(new Error('server exited '+c)));});
 let id=0;
 return async(name:string,args:Record<string,unknown>={})=>{
  const r=await fetch(`http://127.0.0.1:${port}/mcp`,{method:'POST',headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
   body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}})});
  const result=(await r.json()).result;
  return result.isError?{error:result.content[0].text as string}:result.structuredContent;
 };
}
const ok=(v:any)=>{if(v?.error)throw new Error(v.error);return v;};

try{
 const a=await startServer();
 let seq=ok(await a('get_sync_status')).serverSeq;step('instance_a_read',{serverSeq:seq});
 const req=()=>randomUUID();const today=ok(await a('list_today')).today;

 // Project + task + subtask, scheduled for today.
 const proj=ok(await a('create_project',{requestId:req(),expectedServerSeq:seq,title:'MCP live test '+new Date().toISOString().slice(0,19)+' '+randomBytes(2).toString('hex')}));seq=proj.serverSeq;
 const createArgs={requestId:req(),expectedServerSeq:seq,projectId:proj.projectId,title:'Live test task',notes:'created by live-write-test',dueDay:today};
 const task=ok(await a('create_task',createArgs));seq=task.serverSeq;
 const retry=ok(await a('create_task',createArgs));assert.equal(retry.replayed,true);assert.equal(retry.taskId,task.taskId);
 step('create_project_task_and_idempotent_retry',{taskId:task.taskId});
 const reused=await a('create_task',{...createArgs,title:'different'});assert.match(reused.error,/IDEMPOTENCY_KEY_REUSED/);step('reused_request_id_rejected');
 const stale=await a('update_task',{requestId:req(),expectedServerSeq:seq-1,id:task.taskId,notes:'x'});assert.match(stale.error,/STALE_REVISION_READ_AGAIN/);step('stale_server_seq_rejected');
 let t=ok(await a('list_today'));assert.ok(t.tasks.some((x:any)=>x.id===task.taskId),'task on Today');step('task_on_today');
 const sub=ok(await a('create_task',{requestId:req(),expectedServerSeq:seq,projectId:proj.projectId,parentId:task.taskId,title:'Live test subtask'}));seq=sub.serverSeq;step('create_subtask');

 // Timed schedule with reminder, deadline, tags, kanban, complete/reopen.
 const due=Math.floor((Date.now()+2*86400000)/60000)*60000; // two days out, whole minute
 seq=ok(await a('update_task',{requestId:req(),expectedServerSeq:seq,id:task.taskId,title:'Live test task (updated)',dueWithTime:due,scheduleReminder:{minutesBefore:15},deadlineDay:new Date(due+86400000).toISOString().slice(0,10)})).serverSeq;
 let g=ok(await a('get_task',{id:task.taskId})).task;
 assert.equal(g.title,'Live test task (updated)');assert.equal(g.dueWithTime,due);assert.equal(g.scheduleReminder.minutesBefore,15);assert.ok(g.deadlineDay);
 t=ok(await a('list_today'));assert.ok(!t.tasks.some((x:any)=>x.id===task.taskId),'moved off Today');step('update_title_time_reminder_deadline');
 const tags=ok(await a('list_tags',{limit:100})).items.filter((x:any)=>x.id!=='TODAY');
 if(tags.length){
  seq=ok(await a('update_task_tags',{requestId:req(),expectedServerSeq:seq,id:task.taskId,addTagIds:[tags[0].id]})).serverSeq;
  assert.ok(ok(await a('get_task',{id:task.taskId})).task.tagIds.includes(tags[0].id));
  seq=ok(await a('update_task_tags',{requestId:req(),expectedServerSeq:seq,id:task.taskId,removeTagIds:[tags[0].id]})).serverSeq;step('tag_add_remove');
 }else step('tag_add_remove_skipped_no_tags');
 const kanban=await a('set_task_kanban_status',{requestId:req(),expectedServerSeq:seq,id:task.taskId,status:'in_progress'});
 if(kanban.error){assert.match(kanban.error,/TAG_NOT_FOUND/);step('kanban_skipped_no_in_progress_tag');}else{seq=kanban.serverSeq;step('kanban_in_progress');}
 for(const kind of ['complete_task','reopen_task','complete_task']){seq=ok(await a(kind,{requestId:req(),expectedServerSeq:seq,id:sub.taskId})).serverSeq;}
 assert.equal(ok(await a('get_task',{id:sub.taskId})).task.isDone,true);step('complete_reopen_complete');
 const board=ok(await a('create_board',{requestId:req(),expectedServerSeq:seq,projectId:proj.projectId,title:'Live test board',columns:[{title:'Open',taskDoneState:'undone'},{title:'Done',taskDoneState:'done'}]}));seq=board.serverSeq;
 seq=ok(await a('update_board',{requestId:req(),expectedServerSeq:seq,id:board.boardId,title:'Live test board (renamed)'})).serverSeq;step('create_update_board');

 // Tags.
 const stamp=Date.now().toString(36);
 const tag=ok(await a('create_tag',{requestId:req(),expectedServerSeq:seq,title:'live-'+stamp,color:'#336699'}));seq=tag.serverSeq;
 seq=ok(await a('rename_tag',{requestId:req(),expectedServerSeq:seq,id:tag.tagId,title:'live-renamed-'+stamp})).serverSeq;
 assert.ok(ok(await a('list_tags',{limit:100})).items.some((x:any)=>x.id===tag.tagId&&x.title==='live-renamed-'+stamp));step('create_rename_tag');

 // Subtask tools.
 const sub2=ok(await a('create_subtask',{requestId:req(),expectedServerSeq:seq,projectId:proj.projectId,parentId:task.taskId,title:'Second subtask'}));seq=sub2.serverSeq;
 seq=ok(await a('reorder_subtask',{requestId:req(),expectedServerSeq:seq,id:sub2.taskId,direction:'top'})).serverSeq;
 assert.equal(ok(await a('get_task',{id:task.taskId})).task.subTaskIds[0],sub2.taskId);
 seq=ok(await a('detach_subtask',{requestId:req(),expectedServerSeq:seq,id:sub2.taskId})).serverSeq;
 assert.equal(ok(await a('get_task',{id:sub2.taskId})).task.parentId,undefined);
 seq=ok(await a('attach_task',{requestId:req(),expectedServerSeq:seq,id:sub2.taskId,parentId:task.taskId})).serverSeq;
 assert.equal(ok(await a('get_task',{id:sub2.taskId})).task.parentId,task.taskId);step('subtask_create_reorder_detach_attach');

 // Time tracking on the leaf subtask.
 seq=ok(await a('log_task_time',{requestId:req(),expectedServerSeq:seq,id:sub2.taskId,duration:30*60000})).serverSeq;
 seq=ok(await a('set_task_time',{requestId:req(),expectedServerSeq:seq,id:sub2.taskId,day:today,timeSpent:45*60000})).serverSeq;
 seq=ok(await a('set_task_estimate',{requestId:req(),expectedServerSeq:seq,id:sub2.taskId,timeEstimate:60*60000})).serverSeq;
 const tt=ok(await a('get_task_time',{id:sub2.taskId})).task;
 assert.equal(tt.timeSpentOnDay[today],45*60000);assert.equal(tt.timeSpent,45*60000);assert.equal(tt.timeEstimate,60*60000);
 const week=ok(await a('time_by_day',{includeTasks:5}));const todayRow=week.days.find((d:any)=>d.date===today);
 assert.ok(todayRow&&todayRow.tasks.some((x:any)=>x.id===sub2.taskId&&x.timeMs===45*60000),'time_by_day has the logged time');
 const report=ok(await a('worklog_report',{from:today,to:today,projectId:proj.projectId,groupBy:['task']}));
 assert.equal(report.totalMs,45*60000);step('time_log_set_estimate_reports');

 // Move between projects.
 const proj2=ok(await a('create_project',{requestId:req(),expectedServerSeq:seq,title:'MCP live test target '+stamp}));seq=proj2.serverSeq;
 const mover=ok(await a('create_task',{requestId:req(),expectedServerSeq:seq,projectId:proj.projectId,title:'Task to move'}));seq=mover.serverSeq;
 seq=ok(await a('move_task',{requestId:req(),expectedServerSeq:seq,id:mover.taskId,targetProjectId:proj2.projectId})).serverSeq;
 assert.equal(ok(await a('get_task',{id:mover.taskId})).task.projectId,proj2.projectId);step('move_task');

 // Batch: create, then update and complete the created task through idFrom.
 const batch=ok(await a('batch',{requestId:req(),expectedServerSeq:seq,operations:[{kind:'create',projectId:proj.projectId,title:'Batch task'},{kind:'update',idFrom:0,notes:'set in the same batch'},{kind:'tags',idFrom:0,addTagIds:[tag.tagId]},{kind:'complete',idFrom:0}]}));seq=batch.serverSeq;
 const batchTask=batch.operations[0].taskId;const bt=ok(await a('get_task',{id:batchTask})).task;
 assert.equal(bt.notes,'set in the same batch');assert.ok(bt.isDone);assert.ok(bt.tagIds.includes(tag.tagId));
 const contradiction=await a('batch',{requestId:req(),expectedServerSeq:seq,operations:[{kind:'delete',id:mover.taskId,confirm:true},{kind:'update',id:mover.taskId,notes:'x'}]});
 assert.match(contradiction.error,/BATCH_CONFLICT/);step('batch_and_conflict_rejection');

 // Habits.
 const habit=ok(await a('create_habit',{requestId:req(),expectedServerSeq:seq,title:'Live habit '+stamp,type:'ClickCounter',isTrackStreaks:true,streakMinValue:1}));seq=habit.serverSeq;
 seq=ok(await a('toggle_habit_day',{requestId:req(),expectedServerSeq:seq,id:habit.habitId})).serverSeq;
 seq=ok(await a('increment_habit',{requestId:req(),expectedServerSeq:seq,id:habit.habitId,by:2})).serverSeq;
 const yesterday=new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10),twoAgo=new Date(Date.parse(today+'T12:00:00Z')-2*86400000).toISOString().slice(0,10);
 seq=ok(await a('set_habit_values',{requestId:req(),expectedServerSeq:seq,id:habit.habitId,values:[{day:yesterday,value:1},{day:twoAgo,value:1}]})).serverSeq;
 seq=ok(await a('set_habit_value',{requestId:req(),expectedServerSeq:seq,id:habit.habitId,value:5})).serverSeq;
 seq=ok(await a('update_habit',{requestId:req(),expectedServerSeq:seq,id:habit.habitId,title:'Live habit renamed '+stamp})).serverSeq;
 const gh=ok(await a('get_habit',{id:habit.habitId,from:twoAgo,to:today}));
 assert.equal(gh.habit.title,'Live habit renamed '+stamp);assert.equal(gh.habit.today.value,5);assert.equal(gh.habit.currentStreak>=1,true);
 assert.deepEqual(gh.days.map((d:any)=>d.value),[1,1,5]);
 assert.ok(ok(await a('list_habits')).items.some((h:any)=>h.id===habit.habitId));step('habits_create_toggle_increment_set_update');

 // Change log and undo: undo the rename (tag title comes back) and a create (removes it, needs deletes).
 const changes=ok(await a('list_changes',{limit:50}));
 const renameEntry=changes.items.find((c:any)=>c.tool==='rename_tag');assert.ok(renameEntry,'rename_tag is logged');
 // The batch later added a task to this tag, so its logged state is stale: undo must refuse.
 assert.match((await a('undo_change',{requestId:req(),expectedServerSeq:seq,id:renameEntry.id})).error,/UNDO_CONFLICT/);
 seq=ok(await a('rename_tag',{requestId:req(),expectedServerSeq:seq,id:tag.tagId,title:'live-again-'+stamp})).serverSeq;
 const rename2=ok(await a('list_changes',{limit:5})).items.find((c:any)=>c.tool==='rename_tag');
 seq=ok(await a('undo_change',{requestId:req(),expectedServerSeq:seq,id:rename2.id})).serverSeq;
 assert.ok(ok(await a('list_tags',{limit:100})).items.some((x:any)=>x.id===tag.tagId&&x.title==='live-renamed-'+stamp));
 const scratch=ok(await a('create_task',{requestId:req(),expectedServerSeq:seq,projectId:proj.projectId,title:'Undo me'}));seq=scratch.serverSeq;
 const scratchEntry=ok(await a('list_changes',{limit:5})).items.find((c:any)=>c.requestId&&c.entities.some((e:any)=>e.id===scratch.taskId));
 seq=ok(await a('undo_change',{requestId:req(),expectedServerSeq:seq,id:scratchEntry.id})).serverSeq;
 assert.equal(ok(await a('get_task',{id:scratch.taskId})).task,null);step('list_changes_and_undo');

 // Delete, then archive done tasks.
 seq=ok(await a('delete_task',{requestId:req(),expectedServerSeq:seq,id:mover.taskId,confirm:true})).serverSeq;
 assert.equal(ok(await a('get_task',{id:mover.taskId})).task,null);
 const archived=ok(await a('archive_done_tasks',{requestId:req(),expectedServerSeq:seq,confirm:true}));seq=archived.serverSeq;
 assert.ok(archived.archivedTaskIds.includes(batchTask));
 assert.ok(ok(await a('list_archived_tasks',{limit:100})).items.some((x:any)=>x.id===batchTask)||ok(await a('get_task',{id:batchTask})).task,'archived task still readable');
 step('delete_task_and_archive_done',{archived:archived.archivedTaskIds.length});

 // Second device: fresh download + replay must reproduce the same state.
 const b=await startServer({deletes:false});
 const bs=ok(await b('get_sync_status'));assert.equal(bs.serverSeq,seq,'instance B sees the same log head');
 assert.deepEqual(ok(await b('get_task',{id:task.taskId})).task,ok(await a('get_task',{id:task.taskId})).task);
 assert.equal(ok(await b('get_task',{id:sub.taskId})).task.isDone,true);
 for(const id of [sub2.taskId,batchTask,mover.taskId,scratch.taskId])assert.deepEqual(ok(await b('get_task',{id})).task,ok(await a('get_task',{id})).task,'task '+id);
 assert.deepEqual(ok(await b('get_habit',{id:habit.habitId,from:twoAgo,to:today})),ok(await a('get_habit',{id:habit.habitId,from:twoAgo,to:today})));
 assert.deepEqual(ok(await b('list_tags',{limit:100})).items,ok(await a('list_tags',{limit:100})).items);
 assert.deepEqual(ok(await b('get_task_time',{id:sub2.taskId})),ok(await a('get_task_time',{id:sub2.taskId})));
 step('independent_replay_matches',{serverSeq:bs.serverSeq});
 // Instance B runs without MCP_DELETE_ENABLED: no delete tools, and deletes inside a batch are refused.
 const noDelete=await b('delete_task',{requestId:req(),expectedServerSeq:bs.serverSeq,id:task.taskId,confirm:true});
 assert.match(noDelete.error,/not found|DELETE_DISABLED/);step('deletes_disabled_on_second_device');

 // Concurrent edit: B writes, A's next write with its old serverSeq is stale, re-read, retry.
 const bw=ok(await b('update_task',{requestId:req(),expectedServerSeq:bs.serverSeq,id:task.taskId,notes:'edited by device B'}));
 const aStale=await a('update_task',{requestId:req(),expectedServerSeq:seq,id:task.taskId,title:'edited by device A'});
 assert.match(aStale.error,/STALE_REVISION_READ_AGAIN/);
 const fresh=ok(await a('get_sync_status')).serverSeq;assert.equal(fresh,bw.serverSeq);
 seq=ok(await a('update_task',{requestId:req(),expectedServerSeq:fresh,id:task.taskId,title:'edited by device A'})).serverSeq;
 const fa=ok(await a('get_task',{id:task.taskId})).task,fb=ok(await b('get_task',{id:task.taskId})).task;
 assert.equal(fa.title,'edited by device A');assert.equal(fa.notes,'edited by device B');assert.deepEqual(fa,fb);
 step('concurrent_devices_converge',{serverSeq:seq});
 console.log(JSON.stringify({result:'PASS',serverSeq:seq,projectId:proj.projectId,taskId:task.taskId}));
}catch(e){console.log(JSON.stringify({result:'FAIL',error:String((e as Error).stack??e)}));process.exitCode=1;}
finally{for(const c of children)c.kill();for(const d of dirs)rmSync(d,{recursive:true,force:true});}
