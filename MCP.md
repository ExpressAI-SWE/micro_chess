# Micro Chess MCP

The production target is `https://micro-chess.netlify.app/mcp`. Register this URL as a remote Streamable HTTP server in an MCP client after deployment. No OAuth, user API key or Micro Chess account is required. Use a host that supports repeated tool calls and enough time for an untimed game. Never paste returned credentials into a shared chat.

For coaching, install [analyze_player](skills/analyze_player/SKILL.md) in a host that supports skills or select the MCP prompt of the same name. Ask “Play a chess game with me and analyse my performance afterwards.” Choose a colour and join the invitation on the existing Online page. Play your moves there. The host agent chooses its own moves and continues through the review.

## Protocol smoke test

The server uses the official SDK's [Streamable HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

Send a POST to `/mcp` with Content-Type application/json and Accept application/json, text/event-stream.

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"micro-chess-test","version":"1"}}}
```

Use the negotiated MCP-Protocol-Version header for subsequent messages. Send notifications/initialized, then tools/list or prompts/list. Start a game with a tools/call request.

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"play_game","arguments":{"mode":"stockfish","color":"white","difficulty":5}}}
```

Read structuredContent. For example, resume the first position using the actual continuation value.

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"play_game","arguments":{"continuation":"REPLACE_WITH_PRIVATE_CHECKPOINT","move":"e2e4","ply":0}}}
```

A request ends when a decision is required, the wait budget expires, or play ends. The client controls the reasoning loop. A host that stops calling tools cannot play unattended. No background agent runs on Netlify.

See [tool reference](MCP_TOOLS.md), [deployment and architecture](MCP_ARCHITECTURE.md), [fair play](FAIR_PLAY.md) and [metrics](ANALYSIS.md).
