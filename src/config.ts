import {readFileSync,statSync} from 'node:fs';
import {z} from 'zod';

const urlParts=(value:string)=>{const u=new URL(value);return !u.username&&!u.password&&!u.search&&!u.hash;};
const httpsUrl=z.string().url().refine(value=>new URL(value).protocol==='https:'&&urlParts(value));
// Plain http is only for a private container network (e.g. http://supersync:1900),
// and only when SUPERSYNC_ALLOW_HTTP=true is set explicitly.
const privateHttpUrl=z.string().url().refine(value=>['https:','http:'].includes(new URL(value).protocol)&&urlParts(value));
const credentialFields=(baseUrl:z.ZodType<string>)=>z.object({baseUrl,accessToken:z.string().min(1),encryptionPassword:z.string().min(1)}).strict();

export type Credentials={baseUrl:string;accessToken:string;encryptionPassword:string};

/**
 * SuperSync credentials. When SUPERSYNC_BASE_URL is set they are read from
 * SUPERSYNC_BASE_URL / SUPERSYNC_ACCESS_TOKEN / SUPERSYNC_ENCRYPTION_PASSWORD
 * (e.g. injected from a secrets manager); otherwise from a 0600 JSON file.
 */
export function loadCredentials(path='secrets/supersync.json',env:NodeJS.ProcessEnv=process.env):Credentials{
 const schema=credentialFields(env.SUPERSYNC_ALLOW_HTTP==='true'?privateHttpUrl:httpsUrl);
 if(env.SUPERSYNC_BASE_URL!==undefined){
  const parsed=schema.safeParse({baseUrl:env.SUPERSYNC_BASE_URL,accessToken:env.SUPERSYNC_ACCESS_TOKEN,encryptionPassword:env.SUPERSYNC_ENCRYPTION_PASSWORD});
  if(!parsed.success)throw new Error('CREDENTIALS_NOT_CONFIGURED');
  return parsed.data;
 }
 if((statSync(path).mode & 0o077)!==0)throw new Error('CREDENTIAL_FILE_PERMISSIONS');
 const parsed=schema.safeParse(JSON.parse(readFileSync(path,'utf8')));
 if(!parsed.success)throw new Error('CREDENTIALS_NOT_CONFIGURED');
 return parsed.data;
}

const port=z.coerce.number().int().min(1).max(65535);
const oidcSchema=z.object({
 issuer:httpsUrl,resource:httpsUrl,
 roleClientId:z.string().min(1),readRole:z.string().min(1),writeRole:z.string().min(1),
 port
});
const bearerSchema=z.object({
 // A static shared secret for a trusted gateway (e.g. an MCP aggregator) in
 // front of this server. Long random values only.
 token:z.string().min(32),
 canWrite:z.boolean(),
 port
});

export type OidcServerConfig=z.infer<typeof oidcSchema>&{mode:'oidc'};
export type BearerServerConfig=z.infer<typeof bearerSchema>&{mode:'bearer'};

/**
 * MCP_AUTH_MODE=oidc (default): Keycloak-issued JWTs with read/write roles.
 * MCP_AUTH_MODE=bearer: one static token (MCP_BEARER_TOKEN); write tools are
 * exposed only when MCP_WRITE_ENABLED=true.
 * In both modes, tools and undo steps that remove data (delete_task,
 * delete_habit, undoing a create) additionally need MCP_DELETE_ENABLED=true.
 */
export function loadServerConfig(env:NodeJS.ProcessEnv=process.env):(OidcServerConfig|BearerServerConfig)&{canDelete:boolean}{
 const mode=env.MCP_AUTH_MODE??'oidc';
 if(env.MCP_DELETE_ENABLED!==undefined&&!['true','false'].includes(env.MCP_DELETE_ENABLED))throw new Error('SERVER_CONFIG_INVALID');
 const canDelete=env.MCP_DELETE_ENABLED==='true';
 if(mode==='bearer'){
  if(env.MCP_WRITE_ENABLED!==undefined&&!['true','false'].includes(env.MCP_WRITE_ENABLED))throw new Error('SERVER_CONFIG_INVALID');
  const parsed=bearerSchema.safeParse({token:env.MCP_BEARER_TOKEN,canWrite:env.MCP_WRITE_ENABLED==='true',port:env.PORT??1901});
  if(!parsed.success)throw new Error('SERVER_CONFIG_INVALID');
  return {mode,canDelete,...parsed.data};
 }
 if(mode!=='oidc')throw new Error('SERVER_CONFIG_INVALID');
 const parsed=oidcSchema.safeParse({
  issuer:env.OIDC_ISSUER,resource:env.MCP_RESOURCE,
  roleClientId:env.OIDC_ROLE_CLIENT_ID??'sp-mcp',
  readRole:env.OIDC_READ_ROLE??'mcp.read',writeRole:env.OIDC_WRITE_ROLE??'mcp.write',
  port:env.PORT??1901
 });
 if(!parsed.success)throw new Error('SERVER_CONFIG_INVALID');
 // This server exposes an exact /mcp endpoint.
 if(new URL(parsed.data.resource).pathname!=='/mcp')throw new Error('SERVER_CONFIG_INVALID');
 return {mode,canDelete,...parsed.data};
}
export type AuthSettings=Pick<OidcServerConfig,'issuer'|'resource'|'roleClientId'|'readRole'|'writeRole'>;
