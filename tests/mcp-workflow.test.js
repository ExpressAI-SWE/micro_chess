import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './mcp-helper.mjs';

test('two MCP players complete a private game, recover history and unlock coaching', async t => {
  const call = await setup(t);
  const room = await call('create_room', { color: 'black' });
  assert.equal(room.status, 'waiting');
  const guest = await call('join_room', { room_code: room.game_id });
  assert.equal(guest.color, 'white');
  const black = { session: room.session, game_id: room.game_id };
  const white = { session: guest.session, game_id: room.game_id };
  const play = (side, move, ply) => call('make_move', { ...side, move, ply });

  await assert.rejects(call('analyze_game', black));
  await assert.rejects(play(black, 'e7e5', 0));
  await assert.rejects(play(white, 'f2f5', 0));
  await play(white, 'f2f3', 0);
  await play(black, 'e7e5', 1);
  const retry = await play(white, 'f2f3', 0);
  assert.deepEqual(retry.moves, ['f2f3', 'e7e5']);
  const recovered = await call('reconnect_game', white);
  assert.deepEqual(recovered.moves, ['f2f3', 'e7e5']);
  await play(white, 'g2g4', 2);
  const end = await play(black, 'd8h4', 3);
  assert.equal(end.status, 'completed');
  assert.equal(end.result, '0-1');
  const record = await call('get_game_history', white);
  assert.deepEqual(record.moves, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  assert.equal(record.fen, end.fen);
  const exported = await call('export_pgn', black);
  assert.match(exported.pgn, /Qh4#\s+0-1/);
  const report = await call('analyze_game', { ...black, depth: 4 });
  assert.deepEqual(report.moves.map(row => row.played_move), ['f3', 'e5', 'g4', 'Qh4#']);
  assert.equal(report.next_start_ply, null);
  for (const row of report.moves) {
    assert.ok(row.accuracy >= 0 && row.accuracy <= 100);
    assert.ok(row.centipawn_loss >= 0);
  }
  const next = await call('play_game', { session: black.session, mode: 'multiplayer', private_room: true, color: 'white' });
  await assert.rejects(call('analyze_game', black), /active game/i);
  await assert.rejects(call('get_game_state', { session: white.session, game_id: next.game_id }));
  const other = await call('play_game', { mode: 'multiplayer', room_code: next.game_id });
  const resume = { continuation: next.continuation };
  const state = await call('play_game', resume);
  assert.equal(state.game_id, next.game_id);
  assert.equal(state.next, 'choose_move');
  await call('play_game', { ...resume, move: 'e2e4', ply: 0 });
  const reply = await call('play_game', { continuation: other.continuation });
  assert.deepEqual(reply.moves, ['e2e4']);
  await call('offer_draw', { session: other.session, game_id: other.game_id });
  await call('accept_draw', { session: next.session, game_id: next.game_id });
  assert.equal((await call('play_game', resume)).result, '1/2-1/2');
});
