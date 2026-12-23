import test from 'node:test';import assert from 'node:assert/strict';
import {officialModule} from '../src/projection.js';import {todayView,searchTasks} from '../src/views.js';
// Suite runs in Asia/Tokyo (tests/setup-timezone.ts). NOW = 2026-10-15 12:00 JST.
const NOW=Date.UTC(2026,9,15,3,0);
const task=(id:string,extra:any={})=>({id,title:id,notes:'',isDone:false,projectId:'p1',tagIds:[],subTaskIds:[],created:0,...extra});
function state(){
 const tasks=[
  task('byDay',{dueDay:'2026-10-15',created:3}),
  task('byTime',{dueWithTime:Date.UTC(2026,9,15,9,0),created:4}),           // 18:00 JST today
  task('timeWinsOverDay',{dueDay:'2026-10-15',dueWithTime:Date.UTC(2026,9,16,1,0)}), // tomorrow by time
  task('doneToday',{dueDay:'2026-10-15',isDone:true}),
  task('parent',{dueDay:'2026-10-15',subTaskIds:['child']}),
  task('child',{dueDay:'2026-10-15',parentId:'parent',title:'Child with Milk'}),
  task('overdueDay',{dueDay:'2026-10-10'}),
  task('overdueTime',{dueWithTime:Date.UTC(2026,9,13,1,0)}),
  task('overdueDone',{dueDay:'2026-10-10',isDone:true}),
  task('future',{dueDay:'2026-10-20',tagIds:['t1'],notes:'buy MILK'}),
  task('archivedProject',{projectId:'p2',dueDay:'2026-10-15'}),
 ];
 return {
  tasks:{ids:tasks.map(t=>t.id),entities:Object.fromEntries(tasks.map(t=>[t.id,t]))},
  projects:{ids:['p1','p2'],entities:{p1:{id:'p1',isArchived:false},p2:{id:'p2',isArchived:true}}},
  tag:{ids:['TODAY','t1'],entities:{TODAY:{id:'TODAY',taskIds:['parent','byTime']},t1:{id:'t1',taskIds:[]}}},
  archiveYoung:{task:{ids:['old'],entities:{old:task('old',{title:'old milk receipt',isDone:true})}}},
  globalConfig:{misc:{}},appState:{},
 };
}
test('Today uses the app membership rules and stored order; overdue excludes done and today',async()=>{
 const official=await officialModule();const v=todayView(official,state(),NOW);
 assert.equal(v.today,'2026-10-15');
 assert.deepEqual(v.ids.slice(0,2),['parent','byTime']); // stored order first
 assert.deepEqual(new Set(v.ids),new Set(['parent','byTime','byDay','doneToday']));
 assert.ok(!v.ids.includes('child'),'subtask nests under its parent');
 assert.ok(!v.ids.includes('timeWinsOverDay'),'dueWithTime takes priority over dueDay');
 assert.ok(!v.ids.includes('archivedProject'),'archived projects are hidden like in the app');
 assert.deepEqual(v.overdue,['overdueDay','overdueTime']);
});
test('search matches title and notes, filters, TODAY, and archives only on request',async()=>{
 const official=await officialModule();const s=state();
 const ids=(input:any)=>searchTasks(official,s,input,NOW).map((t:any)=>t.id).sort();
 assert.deepEqual(ids({query:'milk'}),['child','future']);
 assert.deepEqual(ids({query:'milk',includeArchived:true}),['child','future','old']);
 assert.deepEqual(ids({tagId:'t1'}),['future']);
 assert.deepEqual(ids({tagId:'TODAY'}),['byDay','byTime','child','doneToday','parent']);
 assert.deepEqual(ids({tagId:'TODAY',isDone:true}),['doneToday']);
 assert.deepEqual(ids({projectId:'p2'}),['archivedProject']);
});
test('a viewer timezone moves "today" and maps timed tasks to that zone',async()=>{
 const official=await officialModule();const s=state();
 // NOW = 2026-10-15 03:00 UTC: still 2026-10-14 in Los Angeles (20:00).
 const la=todayView(official,s,NOW,'America/Los_Angeles');
 assert.equal(la.today,'2026-10-14');
 assert.ok(!la.ids.includes('byDay'),'a task dated 10-15 is not today in LA yet');
 // byTime = 2026-10-15 09:00 UTC = 02:00 LA on 10-15: tomorrow there, not overdue.
 assert.ok(!la.ids.includes('byTime'));assert.ok(!la.overdue.includes('byTime'));
 // overdueTime = 2026-10-13 01:00 UTC = 10-12 18:00 LA: overdue in both zones.
 assert.ok(la.overdue.includes('overdueTime'));
 const home=todayView(official,s,NOW);
 assert.ok(home.ids.includes('byTime'));
 assert.deepEqual(searchTasks(official,s,{tagId:'TODAY',timezone:'America/Los_Angeles'},NOW).length,0);
});
test('overdue deadlines list undone tasks whose deadline day has passed, in the viewer zone',async()=>{
 const official=await officialModule();const s=state();
 const add=(t:any)=>{s.tasks.ids.push(t.id);(s.tasks.entities as any)[t.id]=t;};
 add(task('deadlinePast',{deadlineDay:'2026-10-14'}));
 add(task('deadlineToday',{deadlineDay:'2026-10-15'}));
 add(task('deadlinePastDone',{deadlineDay:'2026-10-01',isDone:true}));
 // 2026-10-14 16:00 UTC = 10-15 01:00 JST (today, not overdue) but 10-14 09:00 in Los Angeles.
 add(task('deadlineTime',{deadlineWithTime:Date.UTC(2026,9,14,16,0)}));
 assert.deepEqual(todayView(official,s,NOW).overdueDeadlines,['deadlinePast']);
 // NOW is 10-14 20:00 in LA, so a 10-14 deadline is not overdue there yet.
 assert.deepEqual(todayView(official,s,NOW,'America/Los_Angeles').overdueDeadlines,[]);
});
test('search filters by scheduled-day range and rejects an inverted range',async()=>{
 const official=await officialModule();const s=state();
 const ids=(r:any[])=>r.map(t=>t.id).sort();
 assert.deepEqual(ids(searchTasks(official,s,{dueFrom:'2026-10-11',dueTo:'2026-10-14'},NOW)),['overdueTime']);
 assert.deepEqual(ids(searchTasks(official,s,{dueFrom:'2026-10-16'},NOW)),['future','timeWinsOverDay']);
 assert.throws(()=>searchTasks(official,s,{dueFrom:'2026-10-20',dueTo:'2026-10-10'},NOW),/SEARCH_VALIDATION_FAILED/);
});
