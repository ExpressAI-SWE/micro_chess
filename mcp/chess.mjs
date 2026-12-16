import { Chess } from 'chess.js';
import { GameError } from './db.mjs';

export function applyMove(board, move) {
  const played = board.move({from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4]});
  if (!played || played.promotion !== move[4]) {
    throw new GameError('Illegal move');
  }
}

export function replay(moves) {
  const board = new Chess();
  for (const move of moves) applyMove(board, move);
  return board;
}

export function describe(game) {
  const board = replay(game.moves);
  const turn = board.turn() === 'w' ? 'white' : 'black';
  const legal_moves = game.status === 'playing'
    ? board.moves({verbose:true}).map(m => m.from + m.to + (m.promotion || '')) : [];
  board.header('White', game.color === 'white' ? 'Agent' : game.opponent || 'Opponent',
    'Black', game.color === 'black' ? 'Agent' : game.opponent || 'Opponent',
    'Result', game.result || '*');
  return {...game, turn, legal_moves, check:board.in_check(), ply:game.moves.length,
    fen:board.fen(), pgn:board.pgn(), completed:game.status === 'completed'};
}
