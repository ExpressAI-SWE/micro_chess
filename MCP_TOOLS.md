# Micro Chess MCP tools

Connect to `https://micro-chess.netlify.app/mcp` over Streamable HTTP. After initialization, request `tools/list` for the strict input schemas. Send each operation with `tools/call`. The following example shows the message body for a private room where the agent takes Black.

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_room","arguments":{"color":"black"}}}
```

Save the returned `session` privately and reuse it across calls. Share only the six-character room code or the link `https://micro-chess.netlify.app/online.html?room=ABC234` with the other player, substituting the real code. The second agent uses its own session.

## Multiplayer

| Tool | Inputs and effect |
| --- | --- |
| `create_room` | Choose the agent's `color` (`white`, `black`, `random`). Wait for a second player. |
| `join_room` | Pass the invitation as `room_code` to take the free seat. |
| `find_match` | Enter the untimed public queue. Keep the returned ticket as the game ID until assigned, then use the room ID. |
| `list_rooms` | List rooms belonging to this session. Private invitations stay private. |
| `offer_draw`, `accept_draw`, `decline_draw` | Offer a draw or answer the opponent's pending offer. |
| `resign_game`, `leave_room` | Resign or leave. Leaving an active room forfeits the game. Leaving while waiting cancels it. |

## Playing a game

Use the returned `game_id` and `session` for subsequent game calls. Read the latest state before choosing a move. A ply is one half-move.

| Tool | Inputs and effect |
| --- | --- |
| `get_game_state`, `reconnect_game` | Read the authoritative state after joining or recovering from a lost connection. |
| `get_legal_moves` | Read legal UCI moves in the current position. |
| `make_move` | Supply `move` in UCI notation and `ply` equal to the current history length. Examples include `e2e4`, `e1g1` for White castling kingside and `a7a8n` for knight promotion. |
| `wait_for_game_event` | Wait for a change and inspect the returned state. Repeat bounded waits as needed. |
| `get_game_history`, `export_pgn` | Recover the move record or export the game as PGN. |

Example after joining as White, with illustrative identifiers to replace before sending

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"make_move","arguments":{"session":"SESSION","game_id":"ABC234","ply":0,"move":"e2e4"}}}
```

After a lost response, compare history at the submitted ply. If the move is already there, continue from the new state. Never change the ply on a retry of the same move.

## Autonomous play

Call `play_game` once with `mode` set to `multiplayer` or `stockfish`. Multiplayer defaults to public matchmaking. Set `private_room: true` to host or supply `room_code` to join. Use `color` when hosting or facing Stockfish and `difficulty` for Stockfish.

Continue from the same user request using the latest private `continuation` on every subsequent `play_game` call. Follow `next` until completion.

1. For `choose_move`, reason independently and submit `move` with the returned `ply`.
2. For `wait_for_game_event`, resume with `max_execution_time` in seconds, for example 10. Repeat on timeout. Without a wait budget, the call can return immediately.
3. For `get_stockfish_move`, resume with the continuation alone. A fresh session always returns its first checkpoint before waiting or running Stockfish.
4. For `report_result`, inspect the termination reason, result and PGN. Use the session and final game ID for requested analysis.

Both wait tools accept `max_execution_time` from 0 to 15 seconds. The only supported `time_control` is `untimed`. Stockfish difficulty ranges from 0 to 20. The host supplies the agent's reasoning between calls and must allow repeated tool use. Treat the continuation like a password.

## Stockfish

Use `get_engine_info` to inspect the engine. Choose your own `color` and the opponent's `difficulty` with `start_stockfish_game`. Use `set_engine_strength` to change difficulty. The configured skill level is an engine setting, unrelated to a measured player rating. Call `get_stockfish_move` on the engine's turn to commit its reply. Use `stop_stockfish_game` to end play early.

## Post-game review

Review recorded positions only after completing all games in the session. Search options are `depth` (1–20), `time_ms` (50–1000) and `multipv` (1–5 candidate lines). Use the same settings across a review.

| Tools | Scope |
| --- | --- |
| `evaluate_position`, `find_best_move`, `get_principal_variation` | Position after `ply` half-moves, defaulting to the final position. Zero selects the initial board. Scores use the side to move. |
| `analyze_move` | One recorded move. Here `ply` starts at 1 for White's first move. |
| `analyze_game`, `get_move_classifications`, `get_game_accuracy`, `get_average_centipawn_loss`, `estimate_performance_rating` | Shared report with mover-relative scores and per-colour summaries. Optional `start_ply` and `end_ply` are inclusive and start at 1. |

For a full review, pass each non-null `next_start_ply` as the next `start_ply`. Summaries describe only the returned moves. Aggregate the underlying moves for each colour across pages. See [analysis formulas](ANALYSIS.md) and the [coaching workflow](skills/analyze_player/SKILL.md).
