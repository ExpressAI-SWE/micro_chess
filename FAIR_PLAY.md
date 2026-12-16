# Fair play

One anonymous session has one current game. Reuse its 256-bit bearer secret across games. The database stores its SHA-256 digest. A continuation includes this secret and a game identifier, so protect both just as carefully. Room codes grant access to an open seat only. Never put bearer secrets in URLs or logs.

Every review operation locks the session and checks the current game, even when an older game was requested. The selected record must also belong to the caller and be complete. Analysis accepts only positions replayed from that record. No arbitrary FEN or PGN input is accepted. Engine gameplay commits an actual opponent move without exposing scores or variations. Browser-only WebRTC games remain outside this mechanism.

Anonymous clients can create separate identities. The server cannot tie them to the same person, prevent copying moves to another device or control external engines. IP throttling limits abuse but cannot establish identity. Use this service for casual play. Performance estimates are informal coaching aids.
