import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './mcp-helper.mjs';
import { replay } from '../mcp/chess.mjs';
import { handle } from '../netlify/server/index.mjs';

test('MCP discovery, input validation and complete Stockfish opponent game', async t => {
  const call = await setup(t);
  const {tools} = await call.rpc('tools/list',{});
  for (const name of ['play_game','find_match','analyze_game','get_engine_info']) {
    assert.ok(tools.some(tool => tool.name === name && tool.inputSchema.additionalProperties === false));
  }
  assert.equal((await call.rpc('prompts/list',{})).prompts.length,4);
  await assert.rejects(call('start_stockfish_game',{fen:'untrusted'}));
  const info = await call('get_engine_info');
  assert.match(info.name,/stockfish/i);
  let state = await call('play_game',{mode:'stockfish',color:'black',difficulty:20});
  const {session,continuation} = state;
  assert.equal(state.next,'get_stockfish_move');
  state = await call('play_game',{continuation});
  assert.equal(state.ply,1);
  await assert.rejects(call('get_stockfish_move',{session}));
  await assert.rejects(call('evaluate_position',{session,ply:0}));
  await assert.rejects(call('make_move',{session,ply:1,move:'a7a4'}));
  // Exercise the opponent through real MCP calls with a deliberately weak legal player.
  while (!state.completed && state.ply < 180) {
    assert.equal(state.turn,'black');
    const move = state.legal_moves[0];
    const request = {continuation,move,ply:state.ply};
    state = await call('play_game',request);
    if (request.ply === 1) assert.deepEqual((await call('play_game',request)).moves,state.moves);
  }
  assert.ok(state.completed);
  assert.ok(replay(state.moves).game_over());
  assert.ok(state.pgn.endsWith(state.result));
  const report = await call('analyze_move',{session,ply:1,depth:4});
  assert.equal(report.moves.length,1);
});

test('public queue assignment, concurrent turns and draw', async t => {
  const call = await setup(t);
  const first = await call('find_match');
  const second = await call('find_match');
  const assigned = await call('reconnect_game',{session:first.session});
  assert.equal(assigned.game_id,second.game_id);
  const [white,black] = assigned.color === 'white' ? [assigned,second] : [second,assigned];
  const results = await Promise.allSettled(['e2e4','d2d4'].map(move =>
    call('make_move',{session:white.session,move,ply:0})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  await call('offer_draw',{session:white.session});
  assert.equal((await call('accept_draw',{session:black.session})).result,'1/2-1/2');
  const fresh = await call('find_match',{session:first.session});
  assert.notEqual(fresh.continuation,first.continuation);
  assert.equal((await call('play_game',{continuation:first.continuation})).game_id,assigned.game_id);
});

test('replay supports castling, en passant and underpromotion',()=>{
  const board = s => replay(s.split(' '));
  assert.equal(board('e2e4 e7e5 g1f3 b8c6 f1e2 g8f6 e1g1').get('f1').type,'r');
  assert.equal(board('e2e4 a7a6 e4e5 d7d5 e5d6').get('d5'),null);
  assert.equal(board('a2a4 h7h5 a4a5 h5h4 a5a6 h4h3 a6b7 h3g2 b7a8n').get('a8').type,'n');
});

test('discovery works without storage and game calls fail closed',async()=>{
  const rpc = async (method,params) => {
    const request = new Request('https://example.com/mcp',{method:'POST',
      headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    const response = await handle(request,{ip:'offline'},async()=>{throw new Error('offline')});
    return (await response.json()).result;
  };
  assert.ok((await rpc('tools/list',{})).tools.length);
  const failed = await rpc('tools/call',{name:'create_room',arguments:{}});
  assert.equal(failed.isError,true);
  assert.match(failed.content[0].text,/storage unavailable/);
});

test('HTTP boundary rejects cross-origin and oversized requests',async()=>{
  for (const [headers,status] of [[{origin:'https://other.example'},403],[{'content-length':'20000'},413]]) {
    assert.equal((await handle(new Request('https://example.com/mcp',{method:'POST',headers}),{})).status,status);
  }
});
