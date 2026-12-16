import { replay } from './chess.mjs';
import { GameError } from './db.mjs';
import { withEngine } from './engine.mjs';
import { applyUci } from '../src/multiplayer/history.js';

const positionTools = ['evaluate_position', 'find_best_move', 'get_principal_variation'];
const phases = ['opening', 'middlegame', 'endgame'];
const score = line => line.cp ?? Math.sign(line.mate) * (10000 - Math.abs(line.mate));
const round = n => Math.round(n * 100) / 100;
const quality = loss => loss >= 200 ? 'blunder' : loss >= 100 ? 'mistake'
  : loss >= 50 ? 'inaccuracy' : loss <= 15 ? 'excellent' : 'good';

export function summarize(rows) {
  const count = rows.length;
  if (!count) return { count };
  const mean = key => round(rows.reduce((sum, row) => sum + row[key], 0) / count);
  const counts = {};
  for (const label of ['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder']) {
    counts[label] = rows.filter(row => row.classification === label).length;
  }
  const accuracy = mean('accuracy');
  return {
    count, accuracy, average_centipawn_loss: mean('centipawn_loss'), counts,
    missed_tactical_candidates: rows.filter(row => row.missed_tactic).length,
    estimated_performance_index: count >= 15 ? Math.round(400 + 20 * accuracy) : null
  };
}

function report(rows, color) {
  const own = rows.filter(row => row.color === color);
  return {
    ...summarize(own),
    phases: Object.fromEntries(phases.map(phase => [phase, summarize(own.filter(row => row.phase === phase))]))
  };
}

export async function analyze(tool, game, args = {}) {
  if (game.status !== 'completed') throw new GameError('Finish the game before analysis');
  const moves = game.moves;
  const position = positionTools.includes(tool);
  const single = tool === 'analyze_move';
  const start = position ? args.ply ?? moves.length : single ? args.ply : args.start_ply ?? 1;
  const end = position || single ? start : args.end_ply ?? moves.length;
  if (!Number.isInteger(start) || start < (position ? 0 : 1) || end > moves.length || start > end) {
    throw new GameError('Choose a recorded ply or valid move range');
  }
  const board = replay(moves.slice(0, position ? start : start - 1));
  const { depth, time_ms = 200, multipv } = args;
  return withEngine(async evaluate => {
    async function inspect(ply) {
      if (board.in_checkmate()) return { move: null, variations: [{ mate: 0, pv: [] }] };
      if (board.in_draw()) return { move: null, variations: [{ cp: 0, pv: [] }] };
      return evaluate(board.fen(), { depth, time_ms, multipv, moves: moves.slice(0, ply) });
    }
    if (position) return { ply: start, fen: board.fen(), perspective: 'side to move', ...await inspect(start) };
    const rows = [];
    const limit = Math.min(end, start + Math.floor(8000 / time_ms) - 2);
    const deadline = Date.now() + 8500;
    let before = await inspect(start - 1);
    for (let ply = start; ply <= limit; ply++) {
      const color = board.turn() === 'w' ? 'white' : 'black';
      const pieces = board.fen().split(' ')[0].match(/[qrbn]/gi)?.length || 0;
      const best = applyUci(board, before.move);
      board.undo();
      const played = applyUci(board, moves[ply - 1]);
      const after = await inspect(ply);
      const top = before.variations[0], reply = after.variations[0];
      const matched = moves[ply - 1] === before.move;
      const afterScore = board.in_checkmate() ? 10000 : -score(reply);
      const loss = matched ? 0 : Math.max(0, score(top) - afterScore);
      const missedMate = !matched && top.mate > 0 && !(reply.mate < 0 || board.in_checkmate());
      rows.push({
        ply, move_number: Math.ceil(ply / 2), color, played_move: played.san, best_move: best.san,
        phase: pieces <= 4 ? 'endgame' : ply <= 20 ? 'opening' : 'middlegame',
        evaluation_before: score(top), evaluation_after: afterScore, variations: before.variations,
        centipawn_loss: loss, accuracy: round(100 * Math.exp(-loss / 150)),
        classification: matched ? 'best' : quality(loss), missed_mate: missedMate,
        missed_tactic: missedMate || (loss >= 100 && /[x+#]/.test(best.san))
      });
      before = after;
      if (Date.now() >= deadline) break;
    }
    const last = rows.at(-1).ply;
    return {
      perspective: 'mover, centipawns', scope: 'returned plies only',
      moves: rows, white: report(rows, 'white'), black: report(rows, 'black'),
      next_start_ply: last < end ? last + 1 : null
    };
  });
}
