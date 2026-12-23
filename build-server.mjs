// Bundles the MCP server into dist/server.mjs. The @sp/* packages are resolved
// through tsconfig paths into the checksum-pinned vendor-source and inlined;
// npm packages stay external and come from node_modules at runtime.
import {build} from 'esbuild';
await build({entryPoints:['src/server.ts'],outfile:'dist/server.mjs',bundle:true,platform:'node',format:'esm',target:'node24',
 packages:'external',tsconfig:'tsconfig.json',logLevel:'warning',
 plugins:[{name:'inline-sp',setup(b){
  // packages:'external' would also externalise @sp/*; resolve those via tsconfig paths instead.
  b.onResolve({filter:/^@sp\//},async args=>{
   const sub=args.path.slice('@sp/'.length);
   const map={'sync-core':'vendor-source/packages/sync-core/src/index.ts','shared-schema':'vendor-source/packages/shared-schema/src/index.ts','shared-schema/supersync-http-contract':'vendor-source/packages/shared-schema/src/supersync-http-contract.ts'};
   if(map[sub])return {path:new URL(map[sub],import.meta.url).pathname};
   if(sub.startsWith('sync-providers/'))return {path:new URL('vendor-source/packages/sync-providers/src/'+sub.slice('sync-providers/'.length)+'.ts',import.meta.url).pathname};
   return {errors:[{text:'Unmapped @sp import: '+args.path}]};
  });
 }}]});
