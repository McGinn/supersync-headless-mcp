import test from 'node:test';import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
const TOKEN='t'.repeat(40);
async function withServer(write:boolean,fn:(url:string)=>Promise<void>){
 const dir=mkdtempSync(join(tmpdir(),'sp-bearer-'));const port=20000+Math.floor(Math.random()*20000);
 const child=spawn(process.execPath,['--import','tsx','src/server.ts'],{env:{...process.env,PORT:String(port),MCP_AUTH_MODE:'bearer',MCP_BEARER_TOKEN:TOKEN,MCP_WRITE_ENABLED:String(write),MCP_DATA_DIR:join(dir,'data'),
  SUPERSYNC_BASE_URL:'https://sync.invalid',SUPERSYNC_ACCESS_TOKEN:'unused',SUPERSYNC_ENCRYPTION_PASSWORD:'unused'},stdio:['ignore','pipe','pipe']});
 try{
  await new Promise<void>((resolve,reject)=>{child.stdout.on('data',d=>{if(String(d).includes('"listening"'))resolve();});child.on('exit',c=>reject(new Error('server exited '+c)));});
  await fn(`http://127.0.0.1:${port}/mcp`);
 }finally{child.kill();rmSync(dir,{recursive:true,force:true});}
}
const rpc=(url:string,auth:string|undefined,method:string,id=1)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',...(auth?{Authorization:auth}:{})},
 body:JSON.stringify({jsonrpc:'2.0',id,method,params:method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'0'}}:{}})});
test('bearer mode rejects missing and wrong tokens and gates write tools on MCP_WRITE_ENABLED',async()=>{
 await withServer(false,async url=>{
  const none=await rpc(url,undefined,'tools/list');assert.equal(none.status,401);assert.equal(none.headers.get('www-authenticate'),'Bearer');
  assert.equal((await rpc(url,'Bearer '+'x'.repeat(40),'tools/list')).status,401);
  assert.equal((await rpc(url,'Bearer '+TOKEN.slice(1),'tools/list')).status,401);
  assert.equal((await rpc(url,'Bearer '+TOKEN,'initialize')).status,200);
  const tools=(await (await rpc(url,'Bearer '+TOKEN,'tools/list',2)).json()).result.tools.map((t:any)=>t.name);
  assert.equal(tools.length,15);assert.ok(!tools.includes('create_task'));
  assert.equal((await fetch(url.replace('/mcp','/.well-known/oauth-protected-resource'))).status,404);
 });
 await withServer(true,async url=>{
  const tools=(await (await rpc(url,'Bearer '+TOKEN,'tools/list',2)).json()).result.tools.map((t:any)=>t.name);
  assert.equal(tools.length,43);assert.ok(tools.includes('create_task'));assert.ok(!tools.some((n:string)=>n.startsWith('delete')));
 });
});
