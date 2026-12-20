// Exercise the actual browser shader against the CPU reference on synthetic pixels.
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

function compare(){
  const canvas=()=>Object.assign(document.createElement('canvas'),{width:384,height:256});
  const image=canvas(),depth=canvas();
  for(const el of [image,depth]){
    const ctx=el.getContext('2d'),data=ctx.createImageData(384,256);
    for(let i=0;i<384*256;i++){
      const x=i%384,y=Math.floor(i/384);
      data.data.set(el===image?[x%233,y,(x+y)%127,255]:[i%256,0,0,255],4*i);
    }
    ctx.putImageData(data,0,0);
  }
  for(const invert of [true,false]){
    const outputs=[];
    for(const renderer of ['cpu','auto']){
      const dst=canvas();
      let paint;
      const controller={subscribe(fn){paint=fn;return ()=>{}}};
      const view=depthSDK.depthView(dst,{image,depth,controller,renderer,invert});
      paint({x:0,y:0});
      paint({x:.087,y:-.04});
      if(renderer==='auto'&&view.renderer!=='webgl2')throw Error('Missing WebGL2');
      outputs.push(dst.getContext('2d').getImageData(0,0,384,256).data);
      view.dispose();
    }
    for(let i=0;i<outputs[0].length;i++){
      const delta=Math.abs(outputs[0][i]-outputs[1][i]);
      if(delta>2)throw Error('Channel difference '+delta+' at '+i);
    }
  }
}

const dir=mkdtempSync(join(tmpdir(),'depth-'));
try{
  const result=await build({entryPoints:['dist/depth.js'],bundle:true,format:'iife',globalName:'depthSDK',write:false});
  const html=join(dir,'test.html');
  writeFileSync(join(dir,'depth.js'),result.outputFiles[0].contents);
  writeFileSync(html,`<body><script src="depth.js"></script><script>
    try{(${compare})();document.body.textContent='PASS'}
    catch(error){document.body.textContent=error.message}
  </script></body>`);
  const dom=execFileSync(process.env.CHROME_BIN||'google-chrome',[
    '--headless','--use-angle=swiftshader','--enable-unsafe-swiftshader',
    '--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(html).href
  ],{timeout:45000,encoding:'utf8'});
  if(!dom.includes('<body>PASS</body>'))throw Error(dom.slice(-300));
  console.log('Depth parity passed for normal and inverted maps');
}finally{rmSync(dir,{recursive:true,force:true})}
