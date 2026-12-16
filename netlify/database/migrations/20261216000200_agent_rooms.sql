ALTER TABLE mc_rooms ADD COLUMN agent_state jsonb;

-- Waiting rooms can expire before the player's anonymous session.
CREATE INDEX mcp_current_room ON mcp_sessions(game_id);
CREATE FUNCTION mc_release_agent_room() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE mcp_sessions SET game_id=NULL WHERE game_id=OLD.room_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER mc_release_agent_room AFTER DELETE ON mc_rooms
  FOR EACH ROW WHEN (OLD.agent_state IS NOT NULL) EXECUTE FUNCTION mc_release_agent_room();

-- Keep the existing seat allocator and queue locks. Agent credentials have
-- a namespace that browser SHA-256 hashes can never occupy.
ALTER FUNCTION mc_control(text,jsonb) RENAME TO mc_peer_control;
CREATE FUNCTION mc_control(action text, p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  response jsonb;
  snapshot jsonb;
  code text;
BEGIN
  IF action IN ('signal','signals','ready','finish','reconnect','reconnect/status') THEN
    IF EXISTS (SELECT 1 FROM mc_rooms WHERE room_id=p->>'roomId' AND agent_state IS NOT NULL) THEN
      RETURN '{"error":"Agent game uses server transport","code":409}';
    END IF;
  END IF;
  response := mc_peer_control(action,p);
  code := response->>'roomId';
  IF code IS NULL THEN RETURN response; END IF;
  SELECT agent_state INTO snapshot FROM mc_rooms WHERE room_id=code;
  IF snapshot IS NULL AND action IN ('room','join','matchmaking') AND EXISTS (
    SELECT 1 FROM mc_seats WHERE room_id=code AND token_hash LIKE 'agent:%'
  ) THEN
    snapshot := jsonb_build_object('moves','[]'::jsonb,'result','*',
      'swap',action='room' AND coalesce(p->>'agentColor'='black',false));
    UPDATE mc_rooms SET agent_state=snapshot WHERE room_id=code;
  END IF;
  IF snapshot IS NOT NULL THEN
    IF response->>'status'='connecting' THEN
      UPDATE mc_rooms SET status='active' WHERE room_id=code;
      -- Keep the queue-to-room mapping available after a long MCP interruption.
      UPDATE mc_queue SET expires_at=now()+interval '24 hours'
        WHERE room_id=code AND token_hash LIKE 'agent:%';
    END IF;
    IF (snapshot->>'swap')::boolean THEN
      response := response || jsonb_build_object('color',CASE WHEN response->>'color'='w' THEN 'b' ELSE 'w' END);
    END IF;
    response := response || '{"agent":true}'::jsonb;
  END IF;
  RETURN response;
END;
$$;
