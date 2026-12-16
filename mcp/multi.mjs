import { randomInt, randomUUID } from 'node:crypto';
import { replay } from './chess.mjs';
import { GameError } from './db.mjs';

const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const starts = new Map([['create_room','room'],['join_room','join'],['find_match','matchmaking']]);
const waiting = { status:'waiting', moves:[], result:'*', color:null };

export async function multi(db, tool, args, playerHash) {
  const token = 'agent:' + playerHash;
  if (tool === 'list_rooms') {
    const { rows } = await db.query(`SELECT room_id AS game_id, status FROM mc_rooms JOIN mc_seats USING(room_id)
      WHERE token_hash=$1 AND expires_at>now() ORDER BY created_at DESC LIMIT 50`, [token]);
    return { rooms: rows };
  }
  let code = args.game_id;
  if (starts.has(tool)) {
    const p = {
      playerId:randomUUID(), instanceId:randomUUID(), tokenHash:token, rateKey:token,
      newRoomId:Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join(''),
      newGameId:randomUUID(), roomId:args.room_code,
      agentColor:args.color==='random' ? (randomInt(2)?'white':'black') : args.color
    };
    const {rows:[{response}]} = await db.query('SELECT mc_control($1,$2::jsonb) AS response',[starts.get(tool),JSON.stringify(p)]);
    if (response.error) throw new GameError(response.error);
    if (!response.roomId) return {...waiting,game_id:'queue-'+p.playerId};
    code = response.roomId;
  } else if (code.startsWith('queue-')) {
    await db.query('SELECT pg_advisory_xact_lock(72644201)');
    const {rows:[q]} = await db.query(`SELECT player_id,room_id,expires_at>now() AS valid FROM mc_queue
      WHERE token_hash=$1 AND player_id=$2 FOR UPDATE`,[token,code.slice(6)]);
    if (!q || !q.room_id) {
      if (q?.valid && tool!=='leave_room') return {...waiting,game_id:code};
      if (q) await db.query('DELETE FROM mc_queue WHERE player_id=$1',[q.player_id]);
      return {...waiting,game_id:code,status:'completed',reason:q?.valid?'cancelled':'expired'};
    }
    code=q.room_id;
  }
  return roomAction(db,tool,args,token,code);
}

export async function roomAction(db,tool,args,token,code,browser=null) {
  const {rows:[room]} = await db.query(`SELECT r.status,r.agent_state,s.color,
    s.player_id,s.instance_id,r.game_id,r.expires_at<=now() OR
    (r.status='waiting' AND r.created_at<=now()-interval '10 minutes') AS expired
    FROM mc_rooms r JOIN mc_seats s USING(room_id)
    WHERE room_id=$1 AND token_hash=$2 FOR UPDATE OF r`,[code,token]);
  if (!room?.agent_state || (browser && (room.player_id!==browser.playerId ||
      room.instance_id!==browser.instanceId || room.game_id!==browser.gameId))) {
    throw new GameError('Room unavailable or access denied');
  }
  const state=room.agent_state;
  const white=(room.color==='w')!==state.swap;
  const color=white?'white':'black';
  const opponent=white?'black':'white';
  const {moves}=state;
  const view=()=>({
    game_id:code,room_code:code,color,moves,result:state.result,reason:state.reason,
    draw_offer:state.draw_offer || null,
    status:state.reason?'completed':room.status==='waiting'?'waiting':'playing'
  });
  if (room.expired) return {...view(),status:'completed',reason:'expired'};
  if (tool==='make_move' && moves[args.ply]===args.move && args.move &&
      (args.ply%2===0)===white) return view();
  if (!['make_move','resign_game','leave_room','offer_draw','accept_draw','decline_draw'].includes(tool)) return view();
  if (state.reason) throw new GameError('Game has ended');
  if (room.status==='waiting') {
    if (tool!=='leave_room') throw new GameError('Waiting for opponent');
    state.reason='cancelled';
  } else if (tool==='make_move') {
    if (args.ply!==moves.length || (moves.length%2===0)!==white) throw new GameError('Stale ply or wrong turn');
    const game=replay(moves);
    const uci=args.move;
    if (moves.length>=4096 || typeof uci!=='string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci) ||
        !game.moves({verbose:true}).some(m=>m.from+m.to+(m.promotion||'')===uci)) throw new GameError('Illegal move');
    game.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]});
    moves.push(uci);
    if (state.draw_offer===opponent) delete state.draw_offer;
    if (game.in_checkmate()) {
      state.reason='checkmate';
      state.result=white?'1-0':'0-1';
    } else if (game.in_draw()) {
      state.reason=game.in_stalemate()?'stalemate':game.insufficient_material()?'insufficient material':
        game.in_threefold_repetition()?'threefold repetition':'fifty moves';
      state.result='1/2-1/2';
    }
  } else if (tool==='offer_draw') {
    if (state.draw_offer===opponent) throw new GameError('Opponent has already offered a draw');
    state.draw_offer=color;
  } else if (tool==='accept_draw' || tool==='decline_draw') {
    if (state.draw_offer!==opponent) throw new GameError('No opposing draw offer');
    delete state.draw_offer;
    if (tool==='accept_draw') {
      state.reason='agreed draw';
      state.result='1/2-1/2';
    }
  } else {
    state.reason='resignation';
    state.result=white?'0-1':'1-0';
  }
  if (state.reason) delete state.draw_offer;
  await db.query('UPDATE mc_rooms SET agent_state=$2,status=$3 WHERE room_id=$1',
    [code,JSON.stringify(state),state.reason?'finished':'active']);
  return view();
}
