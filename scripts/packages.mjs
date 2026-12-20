import {build} from 'esbuild';
import {readFileSync,writeFileSync,mkdirSync,copyFileSync,readdirSync} from 'node:fs';
const pkg=JSON.parse(readFileSync('package.json'));
for(const name of ['react','r3f','dom','depth']){
  const dir='dist/packages/'+name;
  mkdirSync(dir,{recursive:true});
  const peers=name==='react'?['react']:name==='r3f'?Object.keys(pkg.peerDependencies):[];
  await build({entryPoints:['dist/'+name+'.js'],outfile:dir+'/index.js',bundle:true,
    format:'esm',external:peers,banner:{js:peers.length?"'use client';":''}});
  for(const file of readdirSync('dist'))if(file.endsWith('.d.ts'))copyFileSync('dist/'+file,dir+'/'+file);
  for(const file of ['LICENSE','THIRD_PARTY_NOTICES','INTEGRATIONS.md'])copyFileSync(file,dir+'/'+(file==='INTEGRATIONS.md'?'README.md':file));
  writeFileSync(dir+'/package.json',JSON.stringify({
    name:'@3d-anything/'+name,version:pkg.version,type:'module',license:'MIT',
    exports:{'.':{types:'./'+name+'.d.ts',default:'./index.js'}},
    peerDependencies:Object.fromEntries(peers.map(k=>[k,pkg.peerDependencies[k]]))
  },null,2));
}
