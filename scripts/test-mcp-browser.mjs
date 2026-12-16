import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { NetlifyDB } from '@netlify/database-dev';
import { getDatabase } from '@netlify/database';
import { closePool } from '../mcp/db.mjs';
import { handle as multiplayer } from '../netlify/edge-functions/multiplayer.js';
import agent from '../netlify/functions/agent-room.mjs';
import mcp from '../netlify/server/index.mjs';

const preview = process.env.MICRO_CHESS_PREVIEW;
if (preview && !/^https:\/\/[a-z0-9-]+--micro-chess\.netlify\.app$/.test(preview)) {
  throw new Error('Expected a Micro Chess Netlify preview origin');
}
const db = preview ? null : new NetlifyDB({logger:()=>{}});
let edgeDatabase;
const context = {ip:'127.0.0.1'};
const server = createServer(async (req,res)=>{
  try {
    const url = new URL(req.url,base);
    const path = url.pathname;
    if (path === '/mcp' || path.startsWith('/api/')) {
      const options = {headers:req.headers,method:req.method};
      if (req.method === 'POST') Object.assign(options,{body:req,duplex:'half'});
      const request = new Request(url,options);
      const handler = path === '/mcp' ? mcp : path === '/api/agent-room' ? agent : multiplayer;
      const response = handler === multiplayer ? await handler(request,context,()=>edgeDatabase)
        : await handler(request,context);
      if (!response.ok) console.error(path,response.status);
      res.writeHead(response.status,Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    if (!/^\/(public\/|pieces\/|icons\/)?[\w-]+\.(html|js|css|svg|png|json)$/.test(path)) {
      res.writeHead(404).end();
      return;
    }
    const types = {html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',json:'application/json'};
    res.setHeader('Content-Type',types[path.split('.').pop()]);
    res.end(await readFile('dist'+path));
  } catch (error) {
    console.error(error.message);
    res.writeHead(500).end();
  }
});
let browser, base = preview;
try {
  if (db) {
    process.env.NETLIFY_DB_URL = await db.start();
    edgeDatabase = getDatabase({connectionString:process.env.NETLIFY_DB_URL});
    await db.applyMigrations('netlify/database/migrations');
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    base = 'http://127.0.0.1:'+server.address().port;
  }
  const channel = process.env.MICRO_CHESS_BROWSER_CHANNEL || (existsSync(chromium.executablePath()) ? undefined : 'chrome');
  browser = await chromium.launch({headless:true,channel});
  const page = await browser.newPage({serviceWorkers:'block'});
  page.on('pageerror',error=>console.error(error.message));
  page.on('response',r=>{if(r.status()>=400) console.error(r.status(),r.url())});
  let id = 0;
  async function call(name,args) {
    const response = await fetch(base+'/mcp',{method:'POST',
      headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}})});
    assert.equal(response.status,200);
    const body = await response.json();
    assert.ok(!body.result.isError,body.result.content[0].text);
    return body.result.structuredContent;
  }
  const {session,room_code} = await call('create_room',{color:'black'});
  await page.goto(base+'/online.html?room='+room_code);
  const wait = (state,n)=>page.waitForFunction(([state,n])=>{
    if (!window.render_game_to_text) return false;
    const view = JSON.parse(window.render_game_to_text());
    return view.state===state && view.sequence===n;
  },[state,n]);
  await wait('active',0);
  for (const [from,to,ply,move] of [['f2','f3',1,'e7e5'],['g2','g4',3,'d8h4']]) {
    for (const square of [from,to]) await page.locator('[data-square="'+square+'"]').click();
    await wait('active',ply);
    await call('make_move',{session,ply,move});
    if (ply===1) {
      await page.reload();
      await wait('active',2);
    }
  }
  await wait('finished',4);
  const report = await call('analyze_game',{session,depth:4});
  assert.equal(report.moves.at(-1).played_move,'Qh4#');
  console.log('PASS browser invitation, moves, refresh, mate and MCP analysis');
  await browser.close();
  if (process.argv.includes('--regression')) {
    process.env.MICRO_CHESS_TEST_URL=base;
    await import('./test-browser.mjs');
  }
} finally {
  await browser?.close();
  if (db) {
    await new Promise(resolve=>server.close(resolve));
    await Promise.all([closePool(),edgeDatabase?.pool.end()]);
    await db.stop();
  }
}
