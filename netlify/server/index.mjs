import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { transaction, GameError } from '../../mcp/db.mjs';
import { invoke, hash, analysisTools } from '../../mcp/game.mjs';

export const config = { path: '/mcp' };
const session = z.string().regex(/^[a-f0-9]{64}$/).describe('Private session returned by the first call');
const room_code = z.string().regex(/^[A-Z2-9]{6}$/);
const game_id = z.union([room_code,z.uuid(),z.templateLiteral(['queue-',z.uuid()])]).optional();
const game = {session,game_id};
const start = {session:session.optional()};
const color = z.enum(['white','black','random']).optional();
const difficulty = z.int().min(0).max(20);
const move = z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/).describe('Legal UCI move, including promotion suffix');
const ply = z.int().min(0).max(4096);
const max_execution_time = z.int().min(0).max(15).optional().describe('Maximum wait in seconds');
const loop = 'Continue play_game with the latest private continuation until completed. On choose_move independently select a legal move and include move and current ply. Otherwise wait with max_execution_time=12. Never share credentials. Report final result and PGN.';
const prompts = {
  multiplayer:'Use play_game in multiplayer mode for public matchmaking.',
  stockfish:'Use play_game in stockfish mode against the engine.',
  analyze_game:'Verify finished history and PGN. Use analyze_game across all pages and explain mistakes with variations.',
  analyze_player:'Ask for the human color, create a private room as the opposite color and share only the room code and online.html link. Play independently. After completion verify history, analyze all pages and coach the human with concrete examples and three practice goals.'
};

function serverFor(run, client) {
  const server = new McpServer({name:'Micro Chess MCP',version:'1.0.0'},{instructions:loop});
  function tool(name,description,shape=game) {
    server.registerTool(name,{description,inputSchema:z.strictObject(shape)},async (args,extra)=>{
      try {
        if (name !== 'get_engine_info') await checkGameLimit(run,client);
        const data = await invoke(name,args,run,extra.signal);
        return {content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data};
      } catch (error) {
        if (!(error instanceof GameError)) console.error('MCP operation failed',name,error.name,error.code);
        return {isError:true,content:[{type:'text',text:error instanceof GameError ? error.message : 'Operation failed. Reconnect to check state before retrying.'}]};
      }
    });
  }
  tool('play_game',loop,{...start,mode:z.enum(['multiplayer','stockfish']).optional(),
    continuation:z.templateLiteral([session,'.',game_id.unwrap()]).optional(),
    room_code:room_code.optional(),private_room:z.boolean().optional(),color,difficulty:difficulty.optional(),
    time_control:z.literal('untimed').optional(),move:move.optional(),ply:ply.optional(),max_execution_time});
  tool('create_room','Create a private untimed website room. Share only room_code.',{...start,color});
  tool('join_room','Take the vacant seat in a private room.',{...start,room_code});
  tool('find_match','Enter public website matchmaking.',start);
  tool('list_rooms','List only your own rooms.',{session});
  tool('make_move','Submit your move at the current ply. Retry with identical ply and move.',{...game,move,ply});
  tool('wait_for_game_event','Wait for a peer update or return current state.',{...game,max_execution_time});
  tool('start_stockfish_game','Start against Stockfish 10.',{...start,color,difficulty:difficulty.optional()});
  tool('set_engine_strength','Change Stockfish Skill Level (0–20).',{...game,difficulty});
  tool('get_engine_info','Inspect supported UCI settings.',{});
  for (const [name,description] of Object.entries({
    get_game_state:'Read board, turn, history and status.',get_game_history:'Return UCI history, PGN and final position.',
    get_legal_moves:'List legal UCI moves.',reconnect_game:'Recover the saved game without starting another.',
    offer_draw:'Offer your opponent a draw.',accept_draw:'Accept an opposing draw offer.',decline_draw:'Decline an opposing draw offer.',
    resign_game:'Resign this game.',leave_room:'Cancel waiting or forfeit an active game.',
    get_stockfish_move:'Play the actual engine opponent turn.',stop_stockfish_game:'End the engine game by resigning.',
    export_pgn:'Return the completed PGN.'
  })) tool(name,description);
  for (const name of analysisTools) {
    const scope = name === 'analyze_move' ? {ply:ply.min(1)} :
      ['evaluate_position','find_best_move','get_principal_variation'].includes(name) ? {ply:ply.optional()} :
      {start_ply:ply.min(1).optional(),end_ply:ply.min(1).optional()};
    tool(name,name.replaceAll('_',' ')+' with Stockfish on a completed game only. Follow next_start_ply for more.',{
      ...game,...scope,depth:z.int().min(1).max(20).optional(),time_ms:z.int().min(50).max(1000).optional(),
      multipv:z.int().min(1).max(5).optional()
    });
  }
  for (const [name,text] of Object.entries(prompts)) {
    const instruction = name === 'analyze_game' ? text : text+' '+loop;
    server.registerPrompt(name,{description:text},()=>({messages:[{role:'user',content:{type:'text',text:instruction}}]}));
  }
  return server;
}

// Discovery and UCI identification remain available while PostgreSQL is waking up.
// Keep the per-instance window bounded even with many distinct source addresses.
const requests = new Map();
let windowMinute;
function allowRequest(client) {
  const minute = Math.floor(Date.now()/60000);
  if (minute !== windowMinute) {
    requests.clear();
    windowMinute = minute;
  }
  const hits = requests.get(client) || 0;
  if (hits >= 120 || (!hits && requests.size >= 10000)) return false;
  requests.set(client,hits+1);
  return true;
}

async function checkGameLimit(run,client) {
  let allowed;
  try {
    allowed = await run(async db => {
      const {rows:[row]} = await db.query(`INSERT INTO mcp_requests AS r VALUES($1,date_trunc('minute',now()),1)
        ON CONFLICT(client) DO UPDATE SET minute=excluded.minute,
        hits=CASE WHEN r.minute=excluded.minute THEN r.hits+1 ELSE 1 END RETURNING hits`,[client]);
      return row.hits <= 120;
    });
  } catch (error) {
    const code = !process.env.NETLIFY_DB_URL ? 'DATABASE_UNCONFIGURED'
      : error.code === '42P01' ? 'MIGRATIONS_PENDING' : 'DATABASE_UNAVAILABLE';
    console.error('MCP database error',code,error.code);
    throw new GameError('Game storage unavailable: '+code);
  }
  if (!allowed) throw new GameError('Too many requests. Retry in one minute.');
}

export async function handle(request, context, run=transaction) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return new Response(null,{status:403});
  if (request.method !== 'POST') return new Response(null,{status:405,headers:{Allow:'POST'}});
  const limit = 16384;
  if (Number(request.headers.get('content-length')) > limit) return new Response(null,{status:413});
  const client = hash(context.ip || 'unknown');
  if (!allowRequest(client)) return new Response(null,{status:429,headers:{'Retry-After':'60'}});
  const server = serverFor(run,client);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator:undefined, enableJsonResponse:true, maxRequestBodySize:limit
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
export default (request,context) => handle(request,context);
