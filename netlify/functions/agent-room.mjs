import { createHash } from 'node:crypto';
import { transaction, GameError } from '../../mcp/db.mjs';
import { roomAction } from '../../mcp/multi.mjs';

export const config = { path:'/api/agent-room' };

export default async function handler(request,context) {
  if (request.method!=='POST' || request.headers.get('origin')!==new URL(request.url).origin)
    return new Response(null,{status:403});
  const length=Number(request.headers.get('content-length'));
  if (!length || length>2048) return new Response(null,{status:413});
  const body=await request.json().catch(()=>null);
  if (!body || typeof body.sessionToken!=='string' || !/^[a-f0-9]{64}$/.test(body.sessionToken) ||
      typeof body.roomId!=='string' || !/^[A-Z2-9]{6}$/.test(body.roomId) ||
      !['get_game_state','make_move','offer_draw','accept_draw','decline_draw','resign_game'].includes(body.tool))
    return Response.json({error:'Invalid request'},{status:400});
  const hash=value=>createHash('sha256').update(value).digest('hex');
  try {
    const result=await transaction(async db=>{
      const {rows:[{count}]}=await db.query(`INSERT INTO mc_limits VALUES($1,1,now()+interval '1 minute')
        ON CONFLICT(key) DO UPDATE SET count=mc_limits.count+1 RETURNING count`,
        [hash('agent-room:'+context.ip+':'+Math.floor(Date.now()/60000))]);
      if (count>240) return {error:'Too many requests',code:429};
      try {
        return await roomAction(db,body.tool,body,hash(body.sessionToken),body.roomId,body);
      } catch(error) {
        if (!(error instanceof GameError)) throw error;
        return {error:error.message,code:409};
      }
    });
    return Response.json(result,{status:result.code || 200,headers:{'Cache-Control':'no-store'}});
  } catch {
    return Response.json({error:'Room service unavailable'},{status:503});
  }
}
