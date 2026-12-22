import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.PORT || 4173);
const origin = 'http://127.0.0.1:' + port;
const tracker = fileURLToPath(new URL('./native/.build/tracker', import.meta.url));
let active;
const server = createServer(async (req, res) => {
  const fail = code => res.writeHead(code).end();
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  if ('http://' + req.headers.host !== origin) return fail(403);
  const path = req.url;
  if (path === '/native') {
    if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['x-tracking'] !== 'start') return fail(403);
    if (!existsSync(tracker)) return fail(404);
    if (active) return fail(409);
    const child = active = spawn(tracker, [], {stdio:['ignore','pipe','inherit']});
    res.writeHead(200, {'Content-Type':'application/x-ndjson'});
    res.flushHeaders();
    child.stdout.pipe(res);
    child.once('error', () => res.end());
    child.once('close', () => {active = undefined; res.end()});
    res.once('close', () => child.kill());
    return;
  }
  if (req.method !== 'GET') return fail(405);
  const file = path === '/' ? 'public/index.html' : path === '/style.css' ? 'public/style.css'
    : /^\/thumb[0-5]\.jpg$/.test(path) ? 'public'+path
    : /^\/dist\/[a-z-]+\.js$/.test(path) ? path.slice(1) : null;
  if (!file) return fail(404);
  try {
    const data = await readFile(new URL(file,import.meta.url));
    res.setHeader('Content-Type',file.endsWith('.jpg')?'image/jpeg':file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css':'text/javascript');
    res.end(data);
  } catch { fail(404) }
});
for (const sig of ['SIGINT','SIGTERM']) process.on(sig,()=>{active?.kill();process.exit()});
server.listen(port,'127.0.0.1',()=>console.log(origin));
