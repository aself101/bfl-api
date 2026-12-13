// Dry-run every model with the flags it maps; report any "not a … parameter" warning or error.
// Usage: node sweep.mjs <bfl-api dir> <media dir>
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const [repo, media] = process.argv.slice(2);
const I = path.join(media, 'a.png');
const V = path.join(media, 'c.mp4');
const C = ['--seed', '1', '--safety-tolerance', '2', '--output-format', 'png', '--user', 'u',
  '--webhook-url', 'https://example.com/h', '--webhook-secret', 's'];
const cases = [
  ['--flux-dev', '--prompt', 'x', '--width', '512', '--height', '512', '--steps', '20', '--guidance', '3', '--prompt-upsampling', '--image-prompt', I, ...C],
  ['--flux-pro', '--prompt', 'x', '--width', '512', '--height', '512', '--prompt-upsampling', '--image-prompt', I, ...C],
  ['--flux-ultra', '--prompt', 'x', '--aspect-ratio', '16:9', '--raw', '--image-prompt', I, '--image-prompt-strength', '0.5', '--prompt-upsampling', ...C],
  ['--flux-ultra-finetuned', '--prompt', 'x', '--finetune-id', 'f', '--finetune-strength', '1', '--aspect-ratio', '1:1', '--image-prompt', I, '--image-prompt-strength', '0.2', '--prompt-upsampling', ...C],
  ['--flux-fill', '--prompt', 'x', '--image', I, '--mask', I, '--steps', '20', '--guidance', '3', '--prompt-upsampling', ...C],
  ['--flux-fill-finetuned', '--prompt', 'x', '--image', I, '--mask', I, '--finetune-id', 'f', '--finetune-strength', '1', '--steps', '20', '--guidance', '3', ...C],
  ['--flux-expand', '--prompt', 'x', '--image', I, '--top', '10', '--bottom', '10', '--left', '10', '--right', '10', '--steps', '20', '--guidance', '3', ...C],
  ['--kontext-pro', '--prompt', 'x', '--input-image', I, '--input-image-2', I, '--aspect-ratio', '1:1', '--prompt-upsampling', ...C],
  ['--kontext-max', '--prompt', 'x', '--input-image', I, ...C],
  ['--flux-2-pro', '--prompt', 'x', '--width', '512', '--height', '512', '--disable-pup', '--input-image-8', I, ...C],
  ['--flux-2-max', '--prompt', 'x', '--disable-pup', ...C],
  ['--flux-2-flex', '--prompt', 'x', '--guidance', '3', '--steps', '20', '--prompt-upsampling', '--input-image', I, ...C],
  ['--flux-2-klein-4b', '--prompt', 'x', '--width', '512', '--height', '512', '--input-image-4', I, ...C],
  ['--flux-2-klein-9b', '--prompt', 'x', ...C],
  ['--flux-2-pro-preview', '--prompt', 'x', '--disable-pup', ...C],
  ['--flux-2-klein-9b-preview', '--prompt', 'x', ...C],
  ['--flux-deblur', '--image', I, ...C],
  ['--flux-erase', '--image', I, '--mask', I, '--dilate-pixels', '5', ...C],
  ['--flux-outpaint', '--input-image', I, '--width', '1024', '--height', '1024', '--auto-crop', '--reference-offset-x', '1', '--reference-offset-y', '1', '--outpaint-mode', 'fast', '--disable-pup', '--prompt', 'x', '--safety-tolerance', '2', '--output-format', 'png', '--user', 'u'],
  ['--flux-vto', '--prompt', 'x', '--person', I, '--garment', I, ...C],
  ['--flux-3-video', '--video-mode', 't2v', '--prompt', 'x', '--aspect-ratio', '16:9', '--duration', '6', '--resolution', 'hd', '--no-audio', '--draft', '--safety-tolerance', '2', '--user', 'u'],
  ['--flux-3-video', '--video-mode', 'i2v', '--prompt', 'x', '--keyframe', I, '--safety-tolerance', '2'],
  ['--flux-3-video', '--video-mode', 'v2v', '--prompt', 'x', '--start-video', V],
  ['--flux-video-edit', '--video', V, '--prompt', 'x', '--safety-tolerance', '2', '--user', 'u'],
  ['--flux-video-upscale', '--input-video', V, '--creativity', '0', '--upscale-factor', '2', '--prompt', 'x', ...C],
  ['--flux-3-image', '--prompt', 'x', '--images', I, '--aspect-ratio', '3:2', '--resolution', '2k', '--grounding', 'on', '--safety-tolerance', '2', '--user', 'u'],
  ['--flux-3-image-klein', '--prompt', 'x', '--images', I, '--aspect-ratio', '3:2', '--resolution', '2k', '--width', '512', '--height', '512', '--steps', '8', '--seed', '1', '--output-format', 'png', '--safety-tolerance', '2', '--user', 'u'],
  ['--flux-3-1-image', '--prompt', 'x', '--images', I, '--mask', I, '--aspect-ratio', 'match_first_image', '--resolution', '4MP', '--grounding', 'auto', '--fast', '--bounding-boxes', '[]', ...C],
  ['--flux-3-1-video', '--prompt', 'x', '--start-frame', I, '--aspect-ratio', '16:9', '--duration', '6', '--resolution', 'fhd', '--fast', '--safety-tolerance', '2', '--user', 'u', '--webhook-url', 'https://example.com/h', '--webhook-secret', 's'],
];

const seen = new Set();
let bad = 0;
for (const args of cases) {
  seen.add(args[0]);
  const r = spawnSync('node', [path.join(repo, 'dist/cli.js'), '--dry-run', ...args], {
    encoding: 'utf8',
    env: { ...process.env, BFL_API_KEY: 'dummy_key_for_dry_run' },
  });
  const out = `${r.stdout}${r.stderr}`;
  const hits = out.split('\n').filter((l) => /not a .* parameter|ERROR - (?!=)|Failed: [1-9]/.test(l));
  if (hits.length || !/Successful: 1|DRY RUN/.test(out)) {
    bad++;
    console.log(`${args[0]} ${args[1] ?? ''}:\n  ${hits.join('\n  ') || out.slice(-400)}`);
  }
}
console.log(`${cases.length} runs over ${seen.size} model flags; ${bad} with drops or errors`);
process.exit(bad ? 1 : 0);
