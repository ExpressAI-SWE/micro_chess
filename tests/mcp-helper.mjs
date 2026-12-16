import assert from 'node:assert/strict';
import { NetlifyDB } from '@netlify/database-dev';
import { handle } from '../netlify/server/index.mjs';

export async function setup(t) {
  const db = new NetlifyDB({logger:()=>{}});
  await db.start();
  t.after(()=>db.stop());
  await db.applyMigrations('netlify/database/migrations');
  let id = 0;
  const rpc = async (method, params) => {
    const request = new Request('https://micro-chess.netlify.app/mcp',{
      method:'POST', headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})
    });
    const response = await handle(request,{ip:'test'},fn=>db.transaction(fn));
    assert.equal(response.status,200);
    const body = await response.json();
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  const init = await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}});
  assert.equal(init.serverInfo.name,'Micro Chess MCP');
  const call = async (name,args={}) => {
    const result = await rpc('tools/call',{name,arguments:args});
    if (result.isError) throw new Error(result.content[0].text);
    return result.structuredContent;
  };
  return Object.assign(call,{rpc,db});
}
