# Micro Chess analysis

Netlify Server runs Stockfish.js 10.0.2 in an isolated subprocess. This matches the major version of the browser's local engine. Package the JS and WASM files together. The browser CDN, user credentials and external analysis services are unnecessary. The UCI Skill Level ranges from 0 to 20 and applies only to opponent moves. Analysis uses 20 and zero contempt.

Only recorded positions in completed games qualify. Position tools use the board after the specified ply (zero for the starting position, default final board). Move analysis numbers half-moves from one. Game reports accept inclusive start_ply and end_ply. Each page has about eight seconds of search time. Follow next_start_ply until null, retaining the same end and settings. Combine the move rows before computing full-game figures. Each returned summary covers only that page. Weight means by move count per color and phase. Never average page performance indices.

Search defaults to depth 12, 200 ms per position and one principal variation. Limits are depth 1–20, time_ms 50–1000 and multipv 1–5. The first search limit reached stops the search. Variations show the actual depth, UCI moves and either cp or mate for the side to move. Different depths, available CPU time and hash reuse can change results.

## Interpreting a report

* Before and after scores use the mover's perspective in centipawns. Mate in N maps to signed (10000 − N), checkmate delivered to 10000 and a rules draw to zero. These mate conventions exaggerate average losses. A resignation or agreement does not change the board evaluation.
* Loss is max(0, before − after), or zero for Stockfish's selected best move to avoid penalizing depth fluctuations. Accuracy is 100 × exp(−loss / 150), rounded to two decimals. Accuracy and average centipawn loss are arithmetic means for each player.
* Best means an exact match. Other moves are excellent through 15 cp, good below 50, inaccuracies from 50, mistakes from 100 and blunders from 200.
* A missed tactical candidate means a lost forced mate or at least 100 cp lost with a checking or capturing alternative. Confirm motifs from the position and variation before coaching. The engine does not label forks or pins.
* Four or fewer non-pawn, non-king pieces means endgame. Otherwise the first 20 plies are opening and the remainder middlegame.
* With at least 15 moves for a player, the estimated performance index is round(400 + 20 × mean accuracy). This arbitrary scale lacks calibration against humans. It measures agreement in the selected sample, has no FIDE Elo interpretation and cannot establish a player's long-term strength.
