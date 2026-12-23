import {createServer} from 'node:http';
import {createHash,timingSafeEqual} from 'node:crypto';
import {createRemoteJWKSet} from 'jose';
import {makeServer} from './tools.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {authorize} from './auth.js';
import {loadServerConfig} from './config.js';
import {loadAccounts,parseAccounts,resolveAccount,type Account} from './accounts.js';
import {createSync} from './sync.js';
import {createWriter,accountChangeLogPath} from './write.js';

const settings=loadServerConfig();
process.umask(0o077);

const runtimes=new Map<string,{sync:ReturnType<typeof createSync>;writer:ReturnType<typeof createWriter>}>();
function runtime(account:Account){
 let value=runtimes.get(account.identity);
 if(!value){const sync=createSync(account);value={sync,writer:createWriter(account,sync,{canDelete:settings.canDelete})};runtimes.set(account.identity,value);}return value;
}

type Authenticated={account:Account;canWrite:boolean};
type Authenticator={
 authenticate(header:string|undefined):Promise<Authenticated>;
 account?:Account;
 unauthorizedHeaders():Record<string,string>;
 metadata?:{path:string;body:unknown};
};

function bearerAuthenticator(cfg:Extract<typeof settings,{mode:'bearer'}>):Authenticator{
 // One SuperSync account; credentials come from SUPERSYNC_* env or the JSON file.
 const issuer='urn:sp-mcp:bearer';
 const [account]=parseAccounts({accounts:[{issuer,subject:'owner',credentialsPath:process.env.MCP_CREDENTIALS_FILE??'secrets/supersync.json',dataDir:process.env.MCP_DATA_DIR??'data'}]},issuer);
 const digest=(value:string)=>createHash('sha256').update(value).digest();
 const expected=digest(cfg.token);
 return {
  account,
  async authenticate(header){
   if(!header?.startsWith('Bearer '))throw new Error('NO_TOKEN');
   if(!timingSafeEqual(digest(header.slice(7)),expected))throw new Error('AUTH_FAILED');
   return {account,canWrite:cfg.canWrite};
  },
  unauthorizedHeaders:()=>({'WWW-Authenticate':'Bearer'}),
 };
}

function oidcAuthenticator(cfg:Extract<typeof settings,{mode:'oidc'}>):Authenticator{
 const accounts=loadAccounts(cfg.issuer);
 const jwks=createRemoteJWKSet(new URL(cfg.issuer+'/protocol/openid-connect/certs'));
 const path='/.well-known/oauth-protected-resource/mcp';
 return {
  async authenticate(header){
   if(!header?.startsWith('Bearer '))throw new Error('NO_TOKEN');
   const auth=await authorize(header.slice(7),jwks,cfg);
   return {account:resolveAccount(accounts,auth.issuer,auth.subject),canWrite:auth.canWrite};
  },
  unauthorizedHeaders:()=>({'WWW-Authenticate':'Bearer resource_metadata="'+new URL(path,cfg.resource).href+'"'}),
  metadata:{path,body:{resource:cfg.resource,authorization_servers:[cfg.issuer],bearer_methods_supported:['header'],scopes_supported:['openid'],resource_name:'Super Productivity MCP'}},
 };
}

const auth=settings.mode==='bearer'?bearerAuthenticator(settings):oidcAuthenticator(settings);

const server=createServer(async(req,res)=>{
 const path=(req.url??'').split('?')[0];
 const json=(status:number,data:unknown,headers:Record<string,string>={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',...headers});res.end(JSON.stringify(data));};
 if(auth.metadata&&req.method==='GET'&&(path===auth.metadata.path||path==='/.well-known/oauth-protected-resource'))return json(200,auth.metadata.body);
 if(path==='/healthz')return json(200,{status:'ok'});
 if(path!=='/mcp')return json(404,{error:'not_found'});
 const header=req.headers.authorization;let caller:Authenticated;
 try{caller=await auth.authenticate(header);}
 catch(e){
  if(header?.startsWith('Bearer ')){const err=e as {code?:string;message?:string;claim?:string};const known=['ACCOUNT_NOT_LINKED','ROLE_REQUIRED'];console.warn(JSON.stringify({event:'auth_rejected',reason:known.includes(err.message??'')?err.message:(err.code??'AUTH_FAILED'),claim:['iss','aud','exp','iat','sub'].includes(err.claim??'')?err.claim:undefined}));}
  if(e instanceof Error&&e.message==='ACCOUNT_NOT_LINKED')return json(403,{error:'account_not_linked'});
  return json(401,{error:'unauthorized'},auth.unauthorizedHeaders());
 }
 if(req.method!=='POST')return json(405,{error:'method_not_allowed'},{Allow:'POST'});
 if(Number(req.headers['content-length']??0)>65536)return json(413,{error:'request_too_large'});
 const chunks:Buffer[]=[];let size=0;
 try{for await(const chunk of req){size+=chunk.length;if(size>65536){json(413,{error:'request_too_large'});return;}chunks.push(chunk);}}
 catch{return;}
 let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return json(400,{error:'invalid_json'});}
 const selected=runtime(caller.account);const mcp=makeServer(selected.sync.current,caller.canWrite,selected.writer,{canDelete:settings.canDelete,changeLogPath:accountChangeLogPath(caller.account)});const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
 res.on('close',()=>{void transport.close();void mcp.close();});
 try{await mcp.connect(transport);await transport.handleRequest(req,res,body);console.info(JSON.stringify({event:'mcp_request',method:['initialize','tools/list','notifications/initialized'].includes(body?.method)?body.method:'other',status:res.statusCode}));}catch{if(!res.headersSent)json(500,{error:'mcp_failed'});}
});
server.requestTimeout=30000;server.headersTimeout=10000;
server.listen(settings.port,'0.0.0.0',()=>{
 console.log(JSON.stringify({event:'listening',port:settings.port,auth:settings.mode,writes:settings.mode==='bearer'?settings.canWrite:'role-gated',deletes:settings.canDelete}));
 // Single-account bearer mode: replay the log now so the first tool call is fast.
 if(auth.account)void runtime(auth.account).sync.warm();
});
