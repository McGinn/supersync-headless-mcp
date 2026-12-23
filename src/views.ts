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
export function dayOf(ms:number,offset:number){
 return new Intl.DateTimeFormat('en-CA',{timeZone:TIMEZONE,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms-offset));
}

export function todayView(official:any,state:any,now=Date.now()){
 const {today,offset}=dateContext(official,state,now);
 const tasks=activeProjectTasks(state);
 const ids:string[]=official.computeOrderedTaskIdsForToday(state.tag?.entities?.TODAY,tasks,today,offset);
 const todaySet=new Set(ids);
 const overdue=Object.values(tasks).filter((t:any)=>{
  if(t.isDone||todaySet.has(t.id))return false;
  if(t.parentId&&tasks[t.parentId]&&!tasks[t.parentId].isDone&&isOverdue(tasks[t.parentId],today,offset))return false; // shown under its parent
  return isOverdue(t,today,offset);
 }).sort((a:any,b:any)=>dueKey(a,offset).localeCompare(dueKey(b,offset))).map((t:any)=>t.id);
 return {today,ids,overdue,tasks};
}
function dueKey(t:any,offset:number){return t.dueWithTime?dayOf(t.dueWithTime,offset):t.dueDay??'';}
function isOverdue(t:any,today:string,offset:number){
 // Same mutual exclusivity as the app: dueWithTime wins over dueDay.
 if(t.dueWithTime)return dayOf(t.dueWithTime,offset)<today;
 return typeof t.dueDay==='string'&&t.dueDay<today;
}

export type SearchInput={query?:string;projectId?:string;tagId?:string;isDone?:boolean;includeArchived?:boolean};
export function searchTasks(official:any,state:any,input:SearchInput,now=Date.now()){
 const pool:Record<string,any>=input.includeArchived?{...state.archiveOld?.task?.entities,...state.archiveYoung?.task?.entities,...state.tasks.entities}:state.tasks.entities;
 const needle=input.query?.trim().toLowerCase();
 const today=input.tagId==='TODAY'?new Set(todayView(official,state,now).ids):undefined;
 return Object.values(pool).filter((t:any)=>{
  if(!t)return false;
  if(needle&&!(String(t.title??'').toLowerCase().includes(needle)||String(t.notes??'').toLowerCase().includes(needle)))return false;
  if(input.projectId!==undefined&&t.projectId!==input.projectId)return false;
  if(today){if(!today.has(t.id)&&!(t.parentId&&today.has(t.parentId)))return false;}
  else if(input.tagId!==undefined&&!(t.tagIds??[]).includes(input.tagId))return false;
  if(input.isDone!==undefined&&Boolean(t.isDone)!==input.isDone)return false;
  return true;
 }).sort((a:any,b:any)=>(b.created??0)-(a.created??0));
}
export {TIMEZONE};
