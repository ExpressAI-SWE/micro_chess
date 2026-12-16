# Deployment and architecture

[Netlify Server](https://docs.netlify.com/build/server/configuration/) in netlify/server/index.mjs serves /mcp with the official MCP SDK and a fresh stateless Streamable HTTP transport per POST. It uses JSON responses and does not maintain a standalone SSE channel. Browser origins must match the endpoint. Requests are capped at 16 KiB and 120 per minute per source IP. Authenticated game data is returned through tools so secrets stay out of resource URLs.

Game state lives in Netlify Database. The pg pool uses NETLIFY_DB_URL. Transactions serialize on the session and then the room. A move includes the expected half-move count. Retrying an accepted move at its original index reads back the record. Engine and agent turns commit separately so a failed engine reply can resume. Waits release database connections between checks spaced up to three seconds apart. Sessions expire after 24 hours. The weekly scheduled cleanup removes expired sessions, engine games and throttle entries alongside existing room cleanup.

The existing mc_control allocator still pairs browser and agent seats. Browser pairs retain WebRTC. In a game with an agent, mc_rooms.agent_state stores UCI history and draw/result state. The browser uses /api/agent-room with its existing seat credentials. MCP calls and browser moves use the same row lock and chess.js rules. No persistent peer or additional paid service is required.

## Release checks

Discovery, prompts and engine identification work without database access. Each server instance limits traffic by IP. Game operations also enforce a shared database limit and fail closed if storage is missing. Test a private game on the preview to confirm database provisioning and migrations before release.

Set `MICRO_CHESS_PREVIEW` to the Netlify preview origin without a trailing slash to run `node scripts/test-mcp-browser.mjs` against a deployed build. This creates a private game and runs a short analysis on the preview. Leave the variable unset for local checks.

After building, run `node scripts/test-mcp-browser.mjs --regression` with Chrome or Playwright Chromium installed. The script hosts the built site and handlers on loopback with a disposable database. It plays a browser versus MCP game through refresh and checkmate, then runs the website browser suite.

Use Node 24 or newer, Bun and the existing linked Netlify project with Database enabled. Run `bun install --frozen-lockfile`, `bun run test` and `bun run build`. Follow [deployment instructions](DEPLOY.md). Deploy the two new SQL migrations in order with the functions and website. A static dist upload alone cannot run MCP. Keep the packaged Stockfish 10 JS and WASM files in netlify.toml. The Node runtime must allow a bounded child process using process.execPath and PostgreSQL connections. Verify get_engine_info and an opponent move on a preview before promotion.

On a preview, verify initialization and discovery as described in [MCP.md](MCP.md), join a private room from the website, check both colours, refresh, finish and review the game. Check browser-only WebRTC with `bun run test:browser` against Netlify Dev. Verify production separately after publishing. Monitor request counts, database connections and engine CPU time. Wait calls and page-by-page reviews consume server compute and web requests.
