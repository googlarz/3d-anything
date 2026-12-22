import {build} from 'esbuild';
import {readFileSync,writeFileSync} from 'node:fs';
import ts from 'typescript';
const read=p=>readFileSync(p,'utf8');
function link(ids,main){
  const modules=ids.map(id=>{
    const code=ts.transpileModule(read('dist/'+id+'.js'),{compilerOptions:{
      module:ts.ModuleKind.Node16,target:ts.ScriptTarget.ES2022
    },fileName:id+'.cts'}).outputText;
    return JSON.stringify('./'+id+'.js')+':function(exports,require){\n'+code+'\n}';
  });
  const js='(()=>{const modules={'+modules.join(',')+'};const cache={};function load(id){if(!cache[id]){cache[id]={};modules[id](cache[id],load)}return cache[id]}'+main+'})();';
  new Function(js);
  return js;
}
const worker=link(['faces','cascade','denoise'],`
  const {TiltAwareFaces}=load('./faces.js');
  const detector=new TiltAwareFaces();
  const {denoise,liftShadows}=load('./denoise.js');
  let gray=new Uint8Array(256*144),clean=new Uint8Array(gray.length);
  self.onmessage=({data:{pixels,time,w,h,region}})=>{
    if(gray.length!==w*h){gray=new Uint8Array(w*h);clean=new Uint8Array(w*h)}
    for(let i=0;i<gray.length;i++)gray[i]=(pixels[4*i]+2*pixels[4*i+1]+pixels[4*i+2])/4;
    self.postMessage({faces:detector.detect(liftShadows(denoise(gray,w,h,clean)),w,h,region),time});
  };`);
writeFileSync('dist/worker-data.js','export const detectorCode='+JSON.stringify(worker)+';\n');
const shared=['viewers','render','scenes','index','core','ownership','motion','tracking','browser','sdk','local','glb','element','fusion','worker-data','denoise'];
// Keep Three.js local to the demo. The SDK and adapters retain their existing entry points.
const license=read('node_modules/three/LICENSE');
await build({entryPoints:['dist/app.js'],bundle:true,format:'iife',target:'es2022',
  alias:{three:'three/src/Three.Core.js'},minify:true,outfile:'dist/gallery.js',banner:{js:'/*! Three.js\n'+license+'*/'}});
const js=read('dist/gallery.js');
writeFileSync('dist/3d-anything.min.js',link(shared,'load("./element.js").defineThreeDAnything()'));
writeFileSync('3D-Anything.html',read('public/index.html')
  .replace(/src="\/(thumb[0-6]\.jpg)"/g,(_,name)=>'src="data:image/jpeg;base64,'+readFileSync('public/'+name).toString('base64')+'"')
  .replace('<link rel="stylesheet" href="/style.css">',()=>'<style>'+read('public/style.css')+'</style>')
  .replace('<script type="module" src="/dist/gallery.js"></script>',()=>'<script>'+js.replaceAll('</script','<\\/script')+'</script>'));

// A classic script with no imports, automatic camera start or remote assets.
writeFileSync('dist/3d-anything.js',link([...shared,'dom'],'const api=load("./dom.js");window.ThreeDAnything=api;if(document.currentScript?.hasAttribute("data-auto")){const mount=()=>api.view=api.enable();if(document.body)mount();else document.addEventListener("DOMContentLoaded",mount,{once:true})}'));
