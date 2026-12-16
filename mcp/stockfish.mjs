import { randomInt, randomUUID } from 'node:crypto';
import { GameError } from './db.mjs';
import { replay, applyMove } from './chess.mjs';
import { search } from './engine.mjs';

export function newGame({color, difficulty = 10}) {
  return {
    game_id: randomUUID(), opponent: 'Stockfish', status: 'playing',
    color: !color || color === 'random' ? ['white','black'][randomInt(2)] : color,
    moves: [], difficulty, result: '*'
  };
}

export async function stockfish(game, tool, args) {
  const {moves, color} = game;
  if (tool === 'get_game_state') return game;
  if (tool === 'make_move' && (args.ply % 2 === 0) === (color === 'white') &&
      moves[args.ply] === args.move) return game;
  if (game.status !== 'playing') throw new GameError('Game already finished');
  if (tool === 'set_engine_strength') return {...game, difficulty:args.difficulty};
  if (['resign_game','stop_stockfish_game','leave_room'].includes(tool)) {
    return {...game, status:'completed', result:color === 'white' ? '0-1' : '1-0', reason:'resignation'};
  }
  const board = replay(moves);
  const myTurn = board.turn() === color[0];
  let move;
  if (tool === 'get_stockfish_move') {
    if (myTurn) throw new GameError('It is your turn');
    ({move} = await search(board.fen(), {difficulty:game.difficulty, moves}));
  } else if (tool === 'make_move') {
    if (!myTurn || args.ply !== moves.length) throw new GameError('Wrong turn or stale ply');
    move = args.move;
  } else throw new GameError('Unsupported in a Stockfish game');
  applyMove(board, move);
  moves.push(move);
  if (board.game_over()) {
    game.status = 'completed';
    game.result = board.in_checkmate() ? (board.turn() === 'b' ? '1-0' : '0-1') : '1/2-1/2';
    game.reason = board.in_checkmate() ? 'checkmate' : board.in_stalemate() ? 'stalemate'
      : board.insufficient_material() ? 'insufficient material'
      : board.in_threefold_repetition() ? 'threefold repetition' : '50-move rule';
  }
  return game;
}
