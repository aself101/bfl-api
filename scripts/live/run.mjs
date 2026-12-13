// One live battery run: node run.mjs <name> <cli args...>
// Runs dist/cli.js with --output-dir out/<name>, logs to logs/<name>.log, and appends a
// JSON line to results.jsonl: name, exit code, wall seconds, task id, polling host,
// settled cost, output path and file signature, warnings/errors. The API key is never logged
// by the CLI; this script reads only the metadata file and the log.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import path from 'node:path';

// The repo is two levels up from this script; outputs go to $BFL_LIVE_DIR (default: ./live-out).
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const L = path.resolve(process.env.BFL_LIVE_DIR ?? 'live-out');
const [name, ...args] = process.argv.slice(2);
const outDir = path.join(L, 'out', name);
mkdirSync(outDir, { recursive: true });
mkdirSync(path.join(L, 'logs'), { recursive: true });

const t0 = Date.now();
const r = spawnSync('node', [path.join(REPO, 'dist/cli.js'), ...args, '--output-dir', outDir, '--log-level', 'INFO'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
const wall = (Date.now() - t0) / 1000;
const log = `${r.stdout}${r.stderr}`;
writeFileSync(path.join(L, 'logs', `${name}.log`), log);

function findMeta(dir) {
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) {
      const m = findMeta(p);
      if (m) return m;
    } else if (e.endsWith('_metadata.json')) return p;
  }
  return null;
}
const metaPath = findMeta(outDir);
const meta = metaPath ? JSON.parse(readFileSync(metaPath, 'utf8')) : null;

function signature(p) {
  try {
    const fd = openSync(p, 'r');
    const b = Buffer.alloc(12);
    readSync(fd, b, 0, 12, 0);
    closeSync(fd);
    if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
    if (b.slice(1, 4).toString() === 'PNG') return 'png';
    if (b.slice(8, 12).toString() === 'WEBP') return 'webp';
    if (b.slice(4, 8).toString() === 'ftyp') return 'mp4';
    return b.toString('hex');
  } catch {
    return null;
  }
}

const out = meta?.result?.output_path ?? null;
const row = {
  name,
  exit: r.status,
  wall_s: wall,
  task_id: meta?.task_id ?? (/Task submitted: (\S+)/.exec(log)?.[1] ?? null),
  polling_host: meta?.polling_url ? new URL(meta.polling_url).host : null,
  submit_cost: /Estimated cost: ([\d.]+)/.exec(log)?.[1] ?? null,
  settled_cost: meta?.result?.cost ?? null,
  output: out,
  output_ext: out ? path.extname(out) : null,
  output_sig: out ? signature(out) : null,
  media_url_path: meta?.result?.media_url ? new URL(meta.result.media_url).pathname : null,
  sent: meta?.parameters ? Object.keys(meta.parameters) : null,
  notes: log
    .split('\n')
    .filter((l) => / - (WARN|ERROR) - /.test(l) && !/={10}/.test(l))
    .map((l) => l.replace(/^\S+ - /, ''))
    .slice(0, 8),
};
appendFileSync(path.join(L, 'results.jsonl'), JSON.stringify(row) + '\n');
console.log(JSON.stringify(row, null, 1));
