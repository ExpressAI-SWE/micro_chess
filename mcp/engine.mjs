import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// One isolated UCI process per request. Reuse it for adjacent positions only.
export async function withEngine(run) {
  const file = fileURLToPath(import.meta.resolve('stockfish/src/stockfish.js'));
  const child = spawn(process.execPath, [file], {
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, timeout: 15000,
    env: { SystemRoot: process.env.SystemRoot }
  });
  const output = createInterface({ input: child.stdout });
  const lines = output[Symbol.asyncIterator]();
  let failure;
  const fail = error => { failure = error; output.close(); };
  child.on('error', fail);
  child.stdin.on('error', fail);
  const send = command => child.stdin.write(command + '\n');
  async function until(marker, consume) {
    while (true) {
      const { value, done } = await lines.next();
      if (done) throw failure || new Error('Stockfish stopped or timed out');
      if (value.startsWith(marker)) return value;
      consume?.(value);
    }
  }
  try {
    send('uci');
    let name;
    await until('uciok', line => {
      if (line.startsWith('id name ')) name = line.slice(8);
    });
    send('setoption name Contempt value 0');
    send('isready');
    await until('readyok');
    async function evaluate(fen, { difficulty = 20, depth = 12, time_ms = 200, multipv = 1, moves } = {}) {
      const position = moves?.length ? 'startpos moves ' + moves.join(' ') : 'fen ' + fen;
      const commands = [
        'setoption name Skill Level value ' + difficulty,
        'setoption name MultiPV value ' + multipv,
        'position ' + position,
        'go depth ' + depth + ' movetime ' + time_ms
      ];
      if (commands.some(line => /[\r\n]/.test(line))) throw new Error('Invalid UCI input');
      commands.forEach(send);
      const variations = [];
      const best = await until('bestmove ', line => {
        const match = /^info depth (\d+) .*multipv (\d+) score (cp|mate) (-?\d+) .* pv (.+)/.exec(line);
        if (!match || /upperbound|lowerbound/.test(line)) return;
        const [, level, rank, unit, value, pv] = match;
        variations[Number(rank) - 1] = {
          depth: Number(level), [unit]: Number(value),
          pv: pv.split(' ').filter(move => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move))
        };
      });
      if (!variations[0]) throw new Error('No Stockfish score for this position');
      return { move: best.split(' ')[1], variations };
    }
    return await run(evaluate, name);
  } finally {
    output.close();
    child.kill();
  }
}

export const search = (fen, options) => withEngine(evaluate => evaluate(fen, options));
export const engineInfo = () => withEngine((_, name) => ({
  name, option: 'Skill Level', min: 0, max: 20, unit: 'Stockfish difficulty, not Elo'
}));
