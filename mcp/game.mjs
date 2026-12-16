import { randomBytes, createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { GameError } from './db.mjs';
import { multi } from './multi.mjs';
import { newGame, stockfish } from './stockfish.mjs';
import { describe } from './chess.mjs';
import { analyze } from './analysis.mjs';
import { engineInfo } from './engine.mjs';

export const hash = value => createHash('sha256').update(value).digest('hex');
const starts = ['start_stockfish_game','find_match','create_room','join_room'];
const reads = ['get_game_state','get_legal_moves','get_game_history','reconnect_game','wait_for_game_event','export_pgn'];
export const analysisTools = ['analyze_game','analyze_move','evaluate_position','find_best_move',
  'get_principal_variation','get_move_classifications','get_game_accuracy',
  'get_average_centipawn_loss','estimate_performance_rating'];

async function step(db, owner, session, tool, args) {
  const {rows:[account]} = await db.query(
    'SELECT game_id FROM mcp_sessions WHERE id=$1 AND expires_at>now() FOR UPDATE',[owner]);
  if (!account) throw new GameError('Invalid or expired session');
  if (tool === 'list_rooms') return multi(db,tool,args,owner);

  async function load(id, action) {
    if (!id) throw new GameError('No game in this session');
    if (id.length === 36) {
      const {rows:[row]} = await db.query('SELECT state FROM mcp_games WHERE owner_id=$1 AND game_id=$2',[owner,id]);
      if (!row) throw new GameError('Game unavailable');
      return stockfish(row.state, action, args);
    }
    if (['get_stockfish_move','set_engine_strength','stop_stockfish_game'].includes(action)) {
      throw new GameError('This is a multiplayer game');
    }
    return multi(db,action,{...args,game_id:id},owner);
  }

  const analysis = analysisTools.includes(tool);
  const start = starts.includes(tool);
  const current = account.game_id;
  const id = args.game_id || current;
  if (current && (start || analysis || id !== current && !reads.includes(tool))) {
    const active = await load(current,'get_game_state');
    if (active.status !== 'completed') throw new GameError('Finish your active game first');
  }
  let game;
  if (start) {
    game = tool === 'start_stockfish_game' ? newGame(args) : await multi(db,tool,args,owner);
  } else {
    game = await load(id, analysis || reads.includes(tool) ? 'get_game_state' : tool);
  }
  if (analysis || tool === 'export_pgn') {
    if (game.status !== 'completed') throw new GameError('Only completed games can be analyzed or exported');
    if (analysis) return analyze(tool,game,args);
  }
  if (game.opponent === 'Stockfish' && !reads.includes(tool)) {
    await db.query('INSERT INTO mcp_games(owner_id,game_id,state) VALUES($1,$2,$3) ON CONFLICT(owner_id,game_id) DO UPDATE SET state=excluded.state',
      [owner,game.game_id,JSON.stringify(game)]);
  }
  if (start || current?.startsWith('queue-') && id === current && game.game_id !== current) {
    await db.query('UPDATE mcp_sessions SET game_id=$2 WHERE id=$1',[owner,game.game_id]);
  }
  const state = describe(game);
  return {...state, session, continuation:session+'.'+game.game_id,
    next:state.completed ? 'report_result' : state.turn === state.color && state.status === 'playing'
      ? 'choose_move' : game.opponent === 'Stockfish' ? 'get_stockfish_move' : 'wait_for_game_event'};
}

export async function invoke(name, input, transaction, signal) {
  if (name === 'get_engine_info') return engineInfo();
  const args = {...input};
  let tool = name;
  if (name === 'play_game') {
    if (args.continuation) {
      const [session, game_id] = args.continuation.split('.');
      if (args.session && args.session !== session) throw new GameError('Session mismatch');
      Object.assign(args,{session,game_id});
      tool = args.move ? 'make_move' : 'get_game_state';
    } else {
      if (!args.mode || args.move) throw new GameError('Start with mode or resume with continuation');
      tool = args.mode === 'stockfish' ? 'start_stockfish_game' : args.room_code ? 'join_room'
        : args.private_room ? 'create_room' : 'find_match';
    }
  }
  if (args.move && args.ply === undefined) throw new GameError('Supply the current ply');
  const session = args.session || randomBytes(32).toString('hex');
  const owner = hash(session);
  const run = action => transaction(db => step(db,owner,session,action,args));
  let state = await transaction(async db => {
    if (!args.session) await db.query('INSERT INTO mcp_sessions(id) VALUES($1)',[owner]);
    return step(db,owner,session,tool,args);
  });
  // Deliver the first private checkpoint before attempting a fallible wait or engine turn.
  if (!args.session || (name !== 'play_game' && name !== 'wait_for_game_event')) return state;
  args.game_id = state.game_id;
  if (name === 'play_game' && state.next === 'get_stockfish_move') return run('get_stockfish_move');
  const deadline = Date.now() + 1000 * (args.max_execution_time ?? (name === 'play_game' ? 0 : 10));
  const initial = JSON.stringify(state);
  while (state.next === 'wait_for_game_event' && Date.now() < deadline && !signal?.aborted) {
    await sleep(Math.min(3000,deadline-Date.now()),undefined,{signal});
    state = await run('get_game_state');
    if (JSON.stringify(state) !== initial) break;
  }
  return state;
}
