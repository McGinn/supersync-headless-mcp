import {dateContext,TIMEZONE} from './dates.js';

// Read-only views computed the same way the app computes them, from the
// replayed state. Membership of Today uses the app's own
// computeOrderedTaskIdsForToday, fed the tasks of non-archived projects.

export function activeProjectTasks(state:any):Record<string,any>{
 const archived=new Set(Object.values(state.projects?.entities??{}).filter((p:any)=>p?.isArchived).map((p:any)=>p.id));
 const out:Record<string,any>={};
 for(const id of state.tasks.ids){const t=state.tasks.entities[id];if(t&&(!t.projectId||!archived.has(t.projectId)))out[id]=t;}
 return out;
}

/** Calendar day (YYYY-MM-DD) of an instant in TIMEZONE, honouring the app's start-of-next-day offset. */
export function dayOf(ms:number,offset:number,zone:string=TIMEZONE){
 return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms-offset));
}

/**
 * zone: the viewer's timezone (default: the home TIMEZONE). The app decides
 * which day a timed task is on from the process clock zone, so for another
 * zone timed tasks are first mapped to their calendar day there and passed to
 * the same official function as date-only tasks.
 */
export function todayView(official:any,state:any,now=Date.now(),zone:string=TIMEZONE){
 const {today,offset}=dateContext(official,state,now,zone);
 const tasks=activeProjectTasks(state);
 const membership=zone===TIMEZONE?tasks:Object.fromEntries(Object.entries(tasks).map(([id,t]:[string,any])=>[id,t.dueWithTime?{id,parentId:t.parentId,dueDay:dayOf(t.dueWithTime,offset,zone),dueWithTime:undefined}:t]));
 const ids:string[]=official.computeOrderedTaskIdsForToday(state.tag?.entities?.TODAY,membership,today,offset);
 const todaySet=new Set(ids);
 const overdue=Object.values(tasks).filter((t:any)=>{
  if(t.isDone||todaySet.has(t.id))return false;
  if(t.parentId&&tasks[t.parentId]&&!tasks[t.parentId].isDone&&isOverdue(tasks[t.parentId],today,offset,zone))return false; // shown under its parent
  return isOverdue(t,today,offset,zone);
 }).sort((a:any,b:any)=>dueKey(a,offset,zone).localeCompare(dueKey(b,offset,zone))).map((t:any)=>t.id);
 // Undone tasks whose deadline has passed (as the app's overdue-deadline list).
 const overdueDeadlines=Object.values(tasks).filter((t:any)=>!t.isDone&&(t.deadlineWithTime?dayOf(t.deadlineWithTime,offset,zone)<today:typeof t.deadlineDay==='string'&&t.deadlineDay<today))
  .sort((a:any,b:any)=>deadlineKey(a,offset,zone).localeCompare(deadlineKey(b,offset,zone))).map((t:any)=>t.id);
 return {today,ids,overdue,overdueDeadlines,tasks};
}
function deadlineKey(t:any,offset:number,zone:string){return t.deadlineWithTime?dayOf(t.deadlineWithTime,offset,zone):t.deadlineDay??'';}
function dueKey(t:any,offset:number,zone:string){return t.dueWithTime?dayOf(t.dueWithTime,offset,zone):t.dueDay??'';}
function isOverdue(t:any,today:string,offset:number,zone:string){
 // Same mutual exclusivity as the app: dueWithTime wins over dueDay.
 if(t.dueWithTime)return dayOf(t.dueWithTime,offset,zone)<today;
 return typeof t.dueDay==='string'&&t.dueDay<today;
}

export type SearchInput={query?:string;projectId?:string;tagId?:string;isDone?:boolean;includeArchived?:boolean;timezone?:string;dueFrom?:string;dueTo?:string};
export function searchTasks(official:any,state:any,input:SearchInput,now=Date.now()){
 const pool:Record<string,any>=input.includeArchived?{...state.archiveOld?.task?.entities,...state.archiveYoung?.task?.entities,...state.tasks.entities}:state.tasks.entities;
 const needle=input.query?.trim().toLowerCase();
 if(input.dueFrom&&input.dueTo&&input.dueFrom>input.dueTo)throw new Error('SEARCH_VALIDATION_FAILED');
 const zone=input.timezone??TIMEZONE;const offset=input.dueFrom||input.dueTo?dateContext(official,state,now,zone).offset:0;
 const today=input.tagId==='TODAY'?new Set(todayView(official,state,now,input.timezone??TIMEZONE).ids):undefined;
 return Object.values(pool).filter((t:any)=>{
  if(!t)return false;
  if(needle&&!(String(t.title??'').toLowerCase().includes(needle)||String(t.notes??'').toLowerCase().includes(needle)))return false;
  if(input.projectId!==undefined&&t.projectId!==input.projectId)return false;
  if(today){if(!today.has(t.id)&&!(t.parentId&&today.has(t.parentId)))return false;}
  else if(input.tagId!==undefined&&!(t.tagIds??[]).includes(input.tagId))return false;
  if(input.isDone!==undefined&&Boolean(t.isDone)!==input.isDone)return false;
  if(input.dueFrom||input.dueTo){
   const day=dueKey(t,offset,zone);
   if(!day||(input.dueFrom&&day<input.dueFrom)||(input.dueTo&&day>input.dueTo))return false;
  }
  return true;
 }).sort((a:any,b:any)=>(b.created??0)-(a.created??0));
}
export {TIMEZONE};
