# scripts/live

Tools behind `docs/LIVE-BATTERY-2026-12-13.md`. None of them is part of the package
(`files` ships `dist` only), CI or `npm run verify`.

| script | what it does | cost |
|---|---|---|
| `run.mjs <name> <cli args…>` | one live run through `dist/cli.js`; output in `$BFL_LIVE_DIR/out/<name>`, log in `logs/`, one JSON line per run in `results.jsonl` (task id, polling host, submit and settled cost, file extension and magic-byte signature, fields sent) | **spends credits** (needs `BFL_API_KEY`) |
| `sweep.mjs <repo> <media dir>` | dry-runs every model with every flag it maps and reports any "not a … parameter" drop or error; exit 1 on any. The media dir needs `a.png` and `c.mp4` (an MP4 header suffices) | free (dry run) |
| `mp4probe.py <file…>` | duration, frame size and track kinds from MP4 headers, no ffmpeg | free |

Run `npm run build` first; both runners use `dist/cli.js`. Video renders were run one at a time
with a pause between them (see the 402 throttling note in `docs/LIVE-BATTERY-2026-09-21.md`).

What these do NOT show: whether an audio reference shaped a soundtrack, or visual quality
beyond spot checks; the battery record says which outputs were looked at.

The 2026-12-13 sweep reports two drops, both correct: `seed`/`output_format` on Video Upscale and
`seed` on FLUX 3.1 Image, which those schemas do not have. Its case list passes the common flags
to every model on purpose.
