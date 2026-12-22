// Exercise the shipped HTML and script in Chrome with no camera activation.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const dir=mkdtempSync(join(tmpdir(),'demo-check-'));
try{
  copyFileSync('dist/3d-anything.js',join(dir,'3d-anything.js'));
  const check=`<script>
    const el=id=>document.getElementById(id);
    const check=ok=>{if(!ok)throw Error('check failed')};
    check(el('error').hidden);
    check(document.querySelector('canvas').getContext('webgl2'));
    for(let i=1;i<=7;i++){
      window.dispatchEvent(new KeyboardEvent('keydown',{key:String(i)}));
      check(el('number').textContent.startsWith('0'+i));
    }
    check(el('name').textContent==='Crimson Ronin');
    el('next').click();check(el('number').textContent.startsWith('01'));
    el('settings').click();check(!el('details').hidden);
    el('debug').click();check(!el('stats').hidden);
    el('reset').click();check(el('startLabel').textContent==='Start camera');
    document.body.dataset.test='passed';
  </script>`;
  const embed='<div data-depth="10"></div><script src="./3d-anything.js" data-auto></script><script>const v=ThreeDAnything.view;if(!v.controller.active && document.querySelector("div").style.translate){v.dispose();document.body.dataset.test="passed"}</script>';
  for(const [name,source] of [['offline',readFileSync('3D-Anything.html','utf8').replace('</body>',check+'</body>')],['embed',embed]]){
    const path=join(dir,name+'.html');
    writeFileSync(path,source);
    const result=execFileSync(process.env.CHROME_BIN||'google-chrome',[
      '--headless','--use-angle=swiftshader','--enable-unsafe-swiftshader',
      '--user-data-dir='+join(dir,name),'--dump-dom',pathToFileURL(path).href
    ],{encoding:'utf8',timeout:45000,maxBuffer:3000000});
    if(!/<body[^>]*data-test="passed"/.test(result))throw Error(name+' smoke test failed');
    console.log(name+' passed');
  }
}finally{rmSync(dir,{recursive:true,force:true})}
