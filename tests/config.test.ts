import test,{mock} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';
import {loadServerConfig,loadCredentials} from '../src/config.js';
test('deployment configuration accepts independent HTTPS hosts and rejects missing or unsafe URLs',()=>{
 const env={OIDC_ISSUER:'https://login.example.org/realms/team',MCP_RESOURCE:'https://tasks.example.net/mcp',OIDC_ROLE_CLIENT_ID:'custom-resource'};
 const oidc=loadServerConfig(env);assert.equal(oidc.mode,'oidc');assert.equal(oidc.mode==='oidc'&&oidc.roleClientId,'custom-resource');
 assert.throws(()=>loadServerConfig({}),/SERVER_CONFIG_INVALID/);
 assert.throws(()=>loadServerConfig({...env,OIDC_ISSUER:'http://login.example.org'}));
 assert.throws(()=>loadServerConfig({...env,MCP_RESOURCE:'https://tasks.example.net/wrong'}));
 assert.throws(()=>loadServerConfig({...env,MCP_RESOURCE:'https://user:pass@tasks.example.net/mcp'}));
 const dir=mkdtempSync(join(tmpdir(),'sp-config-')),path=join(dir,'credentials.json');
 // Windows chmod cannot express POSIX permissions. Simulate only this
 // fixture's stat mode; production permission validation stays unchanged.
 let fixtureMode=0o600;const originalStat=fs.statSync;
 const statMock=process.platform==='win32'?mock.method(fs,'statSync',((...args:any[])=>{
  const value=(originalStat as any)(...args);return args[0]===path?Object.assign(Object.create(Object.getPrototypeOf(value)),value,{mode:fixtureMode}):value;
 }) as typeof fs.statSync):undefined;
 syncBuiltinESMExports();
 try{
  writeFileSync(path,JSON.stringify({baseUrl:'https://other.example.org',accessToken:'fixture',encryptionPassword:'fixture'}),{mode:0o600});
  assert.equal(loadCredentials(path).baseUrl,'https://other.example.org');
  fixtureMode=0o644;chmodSync(path,0o644);assert.throws(()=>loadCredentials(path),/CREDENTIAL_FILE_PERMISSIONS/);
 }finally{statMock?.mock.restore();syncBuiltinESMExports();rmSync(dir,{recursive:true,force:true});}
});

test('bearer mode needs a long token and enables writes only when explicitly true',()=>{
 const token='x'.repeat(32);
 const read=loadServerConfig({MCP_AUTH_MODE:'bearer',MCP_BEARER_TOKEN:token});
 assert.deepEqual(read,{mode:'bearer',canDelete:false,token,canWrite:false,port:1901});
 assert.equal((loadServerConfig({MCP_AUTH_MODE:'bearer',MCP_BEARER_TOKEN:token,MCP_WRITE_ENABLED:'true'}) as any).canWrite,true);
 assert.throws(()=>loadServerConfig({MCP_AUTH_MODE:'bearer',MCP_BEARER_TOKEN:'short'}),/SERVER_CONFIG_INVALID/);
 assert.throws(()=>loadServerConfig({MCP_AUTH_MODE:'bearer'}),/SERVER_CONFIG_INVALID/);
 assert.throws(()=>loadServerConfig({MCP_AUTH_MODE:'bearer',MCP_BEARER_TOKEN:token,MCP_WRITE_ENABLED:'yes'}),/SERVER_CONFIG_INVALID/);
 assert.throws(()=>loadServerConfig({MCP_AUTH_MODE:'basic'}),/SERVER_CONFIG_INVALID/);
});
test('deletes are off unless MCP_DELETE_ENABLED is exactly true',()=>{
 const token='x'.repeat(32);
 assert.equal(loadServerConfig({MCP_AUTH_MODE:'bearer',MCP_BEARER_TOKEN:token,MCP_WRITE_ENABLED:'true'}).canDelete,false);
 assert.equal(loadServerConfig({MCP_AUTH_MODE:'bearer',MCP_BEARER_TOKEN:token,MCP_WRITE_ENABLED:'true',MCP_DELETE_ENABLED:'true'}).canDelete,true);
 assert.throws(()=>loadServerConfig({MCP_AUTH_MODE:'bearer',MCP_BEARER_TOKEN:token,MCP_DELETE_ENABLED:'1'}),/SERVER_CONFIG_INVALID/);
});
test('credentials can come from the environment; plain http needs an explicit opt-in',()=>{
 const env={SUPERSYNC_BASE_URL:'https://sync.example.org',SUPERSYNC_ACCESS_TOKEN:'t',SUPERSYNC_ENCRYPTION_PASSWORD:'p'};
 assert.deepEqual(loadCredentials('/nonexistent',env),{baseUrl:'https://sync.example.org',accessToken:'t',encryptionPassword:'p'});
 assert.throws(()=>loadCredentials('/nonexistent',{...env,SUPERSYNC_ACCESS_TOKEN:''}),/CREDENTIALS_NOT_CONFIGURED/);
 const internal={...env,SUPERSYNC_BASE_URL:'http://supersync:1900'};
 assert.throws(()=>loadCredentials('/nonexistent',internal),/CREDENTIALS_NOT_CONFIGURED/);
 assert.equal(loadCredentials('/nonexistent',{...internal,SUPERSYNC_ALLOW_HTTP:'true'}).baseUrl,'http://supersync:1900');
 assert.throws(()=>loadCredentials('/nonexistent',{...internal,SUPERSYNC_BASE_URL:'ftp://x',SUPERSYNC_ALLOW_HTTP:'true'}),/CREDENTIALS_NOT_CONFIGURED/);
});
