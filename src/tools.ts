import {publicReminder,reminderOutput} from './reminders.js';
import {dateSchema,hasDates,validateDates} from './dates.js';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';import {TIMEZONE,validTimeZone} from './dates.js';import {todayView,searchTasks} from './views.js';import {officialModule} from './projection.js';import {boardOutput,columnSchema,columnPatchSchema,publicBoard} from './boards.js';import {writeTask} from './write.js';import {current} from './sync.js';
function selectFields(value:any,keys:string[]){return Object.fromEntries(keys.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));}
const taskFields=['id','title','notes','isDone','projectId','tagIds','parentId','subTaskIds','timeEstimate','timeSpent','dueDay','dueWithTime','deadlineDay','deadlineWithTime','created','doneOn'];
function publicTask(task:any){return {...selectFields(task,taskFields),scheduleReminder:publicReminder(task.dueWithTime,task.remindAt),deadlineReminder:publicReminder(task.deadlineWithTime,task.deadlineRemindAt)};}
const taskOutput=z.object({
 scheduleReminder:reminderOutput,deadlineReminder:reminderOutput,
 id:z.string(),title:z.string(),notes:z.string().optional(),isDone:z.boolean().optional(),
 projectId:z.string().optional(),tagIds:z.array(z.string()).optional(),
 parentId:z.string().optional(),subTaskIds:z.array(z.string()).optional(),
 timeEstimate:z.number().optional(),timeSpent:z.number().optional(),
 dueDay:z.string().nullable().optional(),dueWithTime:z.number().nullable().optional(),
 deadlineDay:z.string().nullable().optional(),deadlineWithTime:z.number().nullable().optional(),created:z.number().optional(),doneOn:z.number().optional(),
});
const contextOutput=z.object({id:z.string(),title:z.string(),color:z.string().nullable().optional(),isArchived:z.boolean().optional()});
const serverSeqOutput=z.number().int().min(0);
const writeOutput={taskId:z.string(),serverSeq:serverSeqOutput,requestId:z.string(),replayed:z.boolean()};
const TZ_PARAM=z.string().max(64).refine(validTimeZone,'Unknown IANA timezone').optional().describe(`IANA timezone of the user right now, e.g. Europe/Paris, if it differs from the home timezone ${TIMEZONE}. Only changes which day counts as today.`);
const LIST_DESCRIPTIONS={
 tasks:'List active tasks (not archived), paginated with offset/limit. Includes done tasks until they are archived. Each task has its project, tags, schedule (dueDay/dueWithTime), deadline and time estimates.',
 archives:'List archived tasks, paginated with offset/limit.',
 projects:'List projects (id, title, color, archived flag). Use the IDs for create_task.',
 tag:'List tags (id, title, color). TODAY is a virtual tag driven by the scheduled day.',
} as const;
const ERROR_HINTS:Record<string,string>={
 STALE_REVISION_READ_AGAIN:'Data changed since your last read. Read again and retry with the new serverSeq and a new requestId.',
 WRITE_PENDING_RETRY_SAME_REQUEST:'The result of a previous write is unknown. Retry with the same requestId and identical arguments.',
 IDEMPOTENCY_KEY_REUSED:'This requestId was already used with different arguments. Use a new requestId.',
 WRITE_REJECTED:'The sync server rejected the change, usually because of a conflicting edit from another device. Read again before retrying.',
 SUPERSYNC_UNAVAILABLE:'The sync server could not be reached. Try again shortly.',
 SUPERSYNC_AUTH_FAILED:'The sync server rejected the access token (expired or revoked). The server operator must set a new SuperSync access token.',
 DECRYPTION_FAILED:'Sync data could not be decrypted. The configured encryption password does not match the app.',
 PROJECTION_ACTION_UNSUPPORTED:'The sync log contains a change this server version does not understand. It needs updating to match the app version.',
 UNSUPPORTED_SCHEMA_VERSION:'The app uses a newer sync format than this server supports. It needs updating to match the app version.',
 TODAY_REQUIRES_SCHEDULING:'To add a task to Today, set dueDay to today with update_task.',
 REMINDER_REQUIRES_TIME:'Reminders need a timed schedule or deadline (dueWithTime or deadlineWithTime).',
};
export function makeServer(provider:typeof current=current,canWrite=false,writer:typeof writeTask=writeTask){
 // Keep the largest supported 50-column board request valid, but bound work
 // before schema validation (including unknown nested properties).
 const mcp=new McpServer({name:'super-productivity-mcp',version:'0.4.1'},{maxToolInputElements:16_384});
 const annotations={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
 const output=(value:Record<string,unknown>)=>{
  const text=JSON.stringify(value);
  return {content:[{type:'text' as const,text}],structuredContent:JSON.parse(text) as Record<string,unknown>};
 };
 const error=(e:unknown)=>{
  const known=new Set(['PROJECTION_ACTION_UNSUPPORTED','PROJECTION_CONFLICT_UNSUPPORTED','PROJECTION_LOG_GAP','PROJECTION_SNAPSHOT_REQUIRED','PROJECTION_NOT_CURRENT','SUPERSYNC_UNAVAILABLE','SUPERSYNC_AUTH_FAILED','DECRYPTION_FAILED','UNSUPPORTED_SCHEMA_VERSION','SYNC_LIMIT','SYNC_NO_PROGRESS','WRITE_REJECTED','WRITE_PARTIALLY_ACCEPTED','WRITE_PENDING_RETRY_SAME_REQUEST','IDEMPOTENCY_KEY_REUSED','STALE_REVISION_READ_AGAIN','PROJECT_NOT_FOUND','BOARD_NOT_FOUND','PROJECT_NAME_ALREADY_EXISTS','TASK_NOT_FOUND','WRITE_VALIDATION_FAILED','TAG_NOT_FOUND','TODAY_REQUIRES_SCHEDULING','PARENT_PROJECT_MISMATCH','INVALID_TASK_HIERARCHY','REMINDER_REQUIRES_TIME','REMINDER_SCHEDULE_CONFLICT']);
  const code=e instanceof Error&&known.has(e.message)?e.message:'SYNC_FAILED';const hint=ERROR_HINTS[code];
  console.warn(JSON.stringify({event:'sync_failed',reason:code}));
  return {isError:true,content:[{type:'text' as const,text:'Operation failed. Code: '+code+(hint?'. '+hint:'')}]};
 };
 mcp.registerTool('get_sync_status',{description:'SuperSync connection status: latest server sequence (serverSeq), whether write tools are enabled, and the number of active tasks.',outputSchema:{serverSeq:serverSeqOutput,readOnly:z.boolean(),activeTasks:z.number().int().min(0),archivesIncluded:z.boolean()},annotations},async()=>{try{const p=await provider();return output({serverSeq:p.serverSeq,readOnly:!canWrite,activeTasks:p.state.tasks.ids.length,archivesIncluded:true});}catch(e){return error(e);}});
 const pageSchema={offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(100).default(50)};
 for(const [tool,key] of [['list_tasks','tasks'],['list_archived_tasks','archives'],['list_projects','projects'],['list_tags','tag']] as const){
  mcp.registerTool(tool,{description:LIST_DESCRIPTIONS[key],inputSchema:pageSchema,outputSchema:{serverSeq:serverSeqOutput,total:z.number().int().min(0),items:z.array(['tasks','archives'].includes(key)?taskOutput:contextOutput)},annotations},async({offset,limit})=>{
   try{const p=await provider();const archivedEntities={...p.state.archiveOld?.task?.entities,...p.state.archiveYoung?.task?.entities};const model=key==='archives'?{ids:Object.keys(archivedEntities).sort(),entities:archivedEntities}:p.state[key];const ids=model.ids.slice(offset,offset+limit);return output({serverSeq:p.serverSeq,total:model.ids.length,items:ids.map((id:string)=>['tasks','archives'].includes(key)?publicTask(model.entities[id]):selectFields(model.entities[id],['id','title','color','isArchived']))});}catch(e){return error(e);}
  });
 }
 mcp.registerTool('get_task',{description:'Get one task by ID, including archived tasks. Returns task: null if not found.',inputSchema:{id:z.string().min(1).max(255)},outputSchema:{serverSeq:serverSeqOutput,task:taskOutput.nullable()},annotations},async({id})=>{
  try{const p=await provider();const task=Object.hasOwn(p.state.tasks.entities,id)?p.state.tasks.entities[id]:(p.state.archiveYoung?.task?.entities?.[id]??p.state.archiveOld?.task?.entities?.[id]??null);return output({serverSeq:p.serverSeq,task:task?publicTask(task):null});}catch(e){return error(e);}
 });

 mcp.registerTool('list_today',{description:`The Today list, as the app shows it: tasks scheduled for today (by day or time) in the user order, plus overdue undone tasks scheduled for an earlier day. Subtasks of a listed task are in its subTaskIds. Use this for "what is on my plate today". "Today" is in the home timezone ${TIMEZONE} unless you pass timezone (e.g. when the user is travelling).`,inputSchema:{timezone:TZ_PARAM},outputSchema:{serverSeq:serverSeqOutput,today:z.string(),timezone:z.string(),tasks:z.array(taskOutput),overdue:z.array(taskOutput)},annotations},async({timezone})=>{
  try{const zone=timezone??TIMEZONE;const p=await provider();const official=await officialModule();const v=todayView(official,p.state,Date.now(),zone);return output({serverSeq:p.serverSeq,today:v.today,timezone:zone,tasks:v.ids.map(id=>publicTask(v.tasks[id])),overdue:v.overdue.map(id=>publicTask(v.tasks[id]))});}catch(e){return error(e);}
 });
 mcp.registerTool('search_tasks',{description:'Find tasks by text and/or filters, newest first, paginated. query matches title and notes (case-insensitive). tagId TODAY means "on the Today list". Archived tasks only with includeArchived.',inputSchema:{query:z.string().max(200).optional(),projectId:z.string().min(1).max(255).optional(),tagId:z.string().min(1).max(255).optional(),isDone:z.boolean().optional(),includeArchived:z.boolean().default(false),timezone:TZ_PARAM,...pageSchema},outputSchema:{serverSeq:serverSeqOutput,total:z.number().int().min(0),items:z.array(taskOutput)},annotations},async({offset,limit,...filters})=>{
  try{const p=await provider();const official=await officialModule();const found=searchTasks(official,p.state,filters);return output({serverSeq:p.serverSeq,total:found.length,items:found.slice(offset,offset+limit).map(publicTask)});}catch(e){return error(e);}
 });
 mcp.registerTool('get_board',{description:'Get a board by ID: its settings, columns and the order of cards in each column. Returns board: null if not found.',inputSchema:{id:z.string().min(1).max(255)},outputSchema:{serverSeq:serverSeqOutput,board:boardOutput.nullable()},annotations},async({id})=>{try{const p=await provider();return output({serverSeq:p.serverSeq,board:publicBoard(p.state.boards.boardCfgs.find((b:any)=>b.id===id))});}catch(e){return error(e);}});

 if(canWrite){
  const base={requestId:z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).describe('Unique ID for this write (letters, digits, _ or -, max 64 chars). Use a new ID for each new write; reuse the same ID with identical arguments only to retry after a network error or WRITE_PENDING_RETRY_SAME_REQUEST.'),expectedServerSeq:z.number().int().min(0).describe('The serverSeq returned by your most recent read. If the write fails with STALE_REVISION_READ_AGAIN, read again and retry with the new serverSeq and a new requestId.')};
  const writeAnnotations={readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false};
  mcp.registerTool('create_board',{description:'Create a board in a project with any set of columns. Each column filters tasks by included/excluded tags, done state, scheduled state and backlog; columns do not have to be mutually exclusive.',inputSchema:{...base,projectId:z.string().min(1).max(255),title:z.string().min(1).max(200),cols:z.number().int().min(1).max(12).optional(),columns:z.array(columnSchema).min(1).max(50)},outputSchema:{boardId:z.string(),serverSeq:serverSeqOutput,requestId:z.string(),replayed:z.boolean()},annotations:writeAnnotations},async args=>{try{const {taskId,...result}=await writer({...args,kind:'create_board'});return output({...result,boardId:taskId});}catch(e){return error(e);}});
  mcp.registerTool('update_board',{description:'Update a board title, its number of display columns, or the settings of existing columns. Cannot add, remove or reorder columns, and never changes card order, tasks or their tags.',inputSchema:{...base,id:z.string().min(1).max(255),title:z.string().min(1).max(200).optional(),cols:z.number().int().min(1).max(12).optional(),columns:z.array(columnPatchSchema).min(1).max(50).optional()},outputSchema:{boardId:z.string(),serverSeq:serverSeqOutput,requestId:z.string(),replayed:z.boolean()},annotations:writeAnnotations},async args=>{try{if(args.title===undefined&&args.cols===undefined&&args.columns===undefined)throw new Error('WRITE_VALIDATION_FAILED');const {taskId,...result}=await writer({...args,kind:'update_board'});return output({...result,boardId:taskId});}catch(e){return error(e);}});
  mcp.registerTool('create_project',{description:'Create a project with the given title. Fails with PROJECT_NAME_ALREADY_EXISTS if one with the same title exists.',inputSchema:{...base,title:z.string().trim().min(1).max(200)},outputSchema:{projectId:z.string(),serverSeq:serverSeqOutput,requestId:z.string(),replayed:z.boolean()},annotations:writeAnnotations},async args=>{try{const {taskId,...result}=await writer({...args,kind:'create_project'});return output({...result,projectId:taskId});}catch(e){return error(e);}});
  mcp.registerTool('create_task',{description:`Create a task in a project (use list_projects for IDs). With parentId, creates a subtask of an active top-level task in the same project (one level only). Optionally set a schedule (dueDay or dueWithTime) and/or a deadline (deadlineDay or deadlineWithTime). Days are YYYY-MM-DD in ${TIMEZONE}; date-times are Unix epoch milliseconds. Reminders (scheduleReminder/deadlineReminder) need a timed schedule or deadline; null = never.`,inputSchema:{...base,projectId:z.string().min(1).max(255),parentId:z.string().min(1).max(255).optional().describe('ID of an active top-level task in the same project. Omit to create a normal task.'),title:z.string().min(1).max(2000),notes:z.string().max(20000).optional(),...dateSchema},outputSchema:writeOutput,annotations:writeAnnotations},async args=>{try{validateDates(args);return output(await writer({...args,kind:'create'}));}catch(e){return error(e);}});
  mcp.registerTool('update_task',{description:`Update a task title, notes, schedule or deadline. Omitted fields are kept; null clears the whole schedule or deadline. Days are YYYY-MM-DD in ${TIMEZONE}; date-times are Unix epoch milliseconds. Setting dueDay to today puts the task in Today. Reminders: omit to keep (they move with the time), null = never; date-only schedules cannot have reminders.`,inputSchema:{...base,id:z.string().min(1).max(255),title:z.string().min(1).max(2000).optional(),notes:z.string().max(20000).optional(),...dateSchema},outputSchema:writeOutput,annotations:writeAnnotations},async args=>{try{validateDates(args);if(args.title===undefined&&args.notes===undefined&&!hasDates(args))throw new Error('WRITE_VALIDATION_FAILED');return output(await writer({...args,kind:'update'}));}catch(e){return error(e);}});
  mcp.registerTool('update_task_tags',{description:'Add and/or remove tags on a task; tags not listed are kept. Use it to move a task between tag-based board columns. TODAY cannot be set here because it follows the scheduled day: use update_task with dueDay instead. To mark a task done, use complete_task.',inputSchema:{...base,id:z.string().min(1).max(255),addTagIds:z.array(z.string().min(1).max(255)).max(100).default([]),removeTagIds:z.array(z.string().min(1).max(255)).max(100).default([])},outputSchema:writeOutput,annotations:writeAnnotations},async args=>{try{return output(await writer({...args,kind:'tags'}));}catch(e){return error(e);}});
  mcp.registerTool('set_task_kanban_status',{description:'Set a task status on the standard Kanban board: todo, in_progress or done. Updates the in-progress tag and the done state together; other tags are kept. For custom columns, use update_task_tags.',inputSchema:{...base,id:z.string().min(1).max(255),status:z.enum(['todo','in_progress','done'])},outputSchema:writeOutput,annotations:writeAnnotations},async args=>{try{return output(await writer({...args,kind:'kanban'}));}catch(e){return error(e);}});
  for(const kind of ['complete','reopen'] as const)mcp.registerTool(kind+'_task',{description:kind==='complete'?'Mark a task as done.':'Mark a done (not yet archived) task as not done. Does not restore archived tasks.',inputSchema:{...base,id:z.string().min(1).max(255)},outputSchema:writeOutput,annotations:writeAnnotations},async args=>{try{return output(await writer({...args,kind}));}catch(e){return error(e);}});
 }
 return mcp;
}
