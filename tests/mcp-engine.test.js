import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, summarize } from '../mcp/analysis.mjs';
import { search, engineInfo } from '../mcp/engine.mjs';
import { replay, applyMove } from '../mcp/chess.mjs';

const moves = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
const game = { status: 'completed', moves };

test('Stockfish UCI identifies itself and plays a legal response at low skill', async () => {
  assert.match((await engineInfo()).name, /Stockfish/);
  const board = replay(['e2e4']);
  const answer = await search(board.fen(), { difficulty: 0, depth: 4 });
  applyMove(board, answer.move);
});

test('finished game analysis scores both colors and recognizes mate', async () => {
  await assert.rejects(analyze('find_best_move', { ...game, status: 'playing' }), /Finish/);
  await assert.rejects(analyze('analyze_move', game, { ply: 0 }), /ply/);
  const report = await analyze('analyze_game', game, { depth: 4, multipv: 2, time_ms: 500 });
  assert.equal(report.white.count, 2);
  assert.equal(report.black.count, 2);
  assert.equal(report.moves[0].variations.length, 2);
  assert.equal(report.moves[3].classification, 'best');
  assert.equal(report.moves[3].accuracy, 100);
  assert.equal(report.moves[3].played_move, 'Qh4#');
  assert.equal(report.next_start_ply, null);
});

test('short samples suppress the performance index', () => {
  const sample = Array(15).fill({ classification: 'good', accuracy: 80, centipawn_loss: 33 });
  assert.equal(summarize(sample.slice(1)).estimated_performance_index, null);
  assert.equal(summarize(sample).estimated_performance_index, 2000);
  assert.equal(summarize(sample).average_centipawn_loss, 33);
});
