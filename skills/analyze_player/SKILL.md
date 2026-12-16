---
name: analyze_player
description: Play a complete Micro Chess game against a human using independent reasoning, then use Stockfish to assess the human's play and give concrete coaching.
---

# Play and coach

Use the Micro Chess MCP tools. Keep working from the original request through the report without asking for permission each turn. The host must allow repeated tool calls and waits. If interrupted, preserve the checkpoint in private host state. Never paste session or continuation credentials into chat, links, or the report.

## Invite the player

Explain that you will play independently and analyse the game after it ends. Honour a colour already chosen. Ask which side the human wants if needed. Call `create_room` with the **opposite** colour for yourself. Give the user the six-character code and a link to `https://micro-chess.netlify.app/online.html?room=CODE`, replacing CODE with the actual code. Confirm both colours from the joined game.

## Play independently

1. Keep the session and game ID from creation. Read `get_game_state`. While waiting for a player or the opponent's move, use `wait_for_game_event` with a bounded wait. Repeat on timeout. A timeout does not end a game.
2. On your turn, inspect FEN, move history and legal moves. Check immediate threats to both kings and loose pieces. Compare candidate moves for material, tactical replies, development, piece activity, pawn structure and longer-term plans. Choose the move yourself. Never use engine analysis, another game, external advice or Stockfish to decide a move. Save coaching advice for after the game.
3. Call `make_move` with the UCI move and the current number of half-moves as `ply`. Include a promotion piece when needed. Return to step 1. After a conflict or lost reply use `reconnect_game` with the original credentials. Check the recorded move at that ply before acting again. Never start a replacement game or resubmit a confirmed move.
4. Stop playing only on authoritative completion. If access expires or the host stops, report the interruption honestly and resume the same game when possible. Never invent an ending.

## Verify and analyse

Retrieve `get_game_history` and `export_pgn`. Check game ID, colours, move count, final FEN, result and termination reason against the final state. Check that the PGN matches the recorded moves and result. Resolve mismatches before analysing. Include the PGN and result in the response.

Only after completion, run `analyze_game` across the whole record. Continue through all pages using consistent settings. Check for gaps and duplicate plies. Use `analyze_move` for unclear turning points. Respect any analysis lock. Report incomplete coverage or engine errors explicitly. Separate forced moves from difficult decisions. Attribute moves and metrics to the correct side. Aggregate per-move values across the full game, weighting by the number of moves, never by the number of pages.

## Write the human's report

- Give the result, human colour, ending, accuracy, average centipawn loss and classification counts. Include search settings. Only give a performance estimate when supported by enough moves. Explain the uncertainty of a single game and distinguish the heuristic from official Elo.
- Review opening, middlegame and endgame separately where played. Cite positions showing development, king safety, pawn structure, activity and space.
- Check missed mates, forks, pins, skewers and hanging pieces against concrete legal variations. A large evaluation swing alone does not establish a tactic.
- For every significant mistake, show move number, played move, best alternative, before and after evaluations from one clearly labelled perspective, and the tactical or positional consequence. Give a practical way to spot the better move.
- Identify the strongest and weakest habits supported by the game. End with three prioritised improvement areas, exercises based on actual positions, and a next practice step. Keep feedback proportionate to the evidence, especially for short games.
