# Live battery — FLUX 3 / 3.1 and the FLUX.2 previews (2026-12-13)

The endpoints added after 2.0.2, run through the built CLI (`dist/cli.js`) against the
production API on 2026-12-13, from `main` at `834a3c5` (unpublished; intended as 2.1.0).
Later runs consumed earlier outputs: the run-1 lighthouse fed runs 2, 5 and 14; the run-6
harbour fed the mask edit (8) and image-to-video (13); the run-12 fox clip fed the video
edit (15). The runner, the dry-run sweep and the MP4 probe are in `scripts/live/`
(committed after the release); logs and media were not kept.

Both BFL launch promotions were running: FLUX 3.1 Image 50% off (2026-12-03 to 12-17) and
FLUX 3.1 Video 50% off (12-09 to 12-23). The costs below are the promotional ones.

Credits: 382.05 before → 222.6 after, read three times until it stopped moving (252.6 eleven
seconds after the last run, 222.6 at +2.5 min and at +7 min). The balance lags the runs by
minutes. The account was charged **159.45**, while the costs the API reported add up to
**171.95**: see finding 3.

| # | run | model | result | cost | wall s | served from | file | fields sent |
|---|---|---|---|---|---|---|---|---|
| 1 | text-to-image 1k | flux-3-image | OK | 4.8 | 14.1 | us10 | `.png` (PNG) | prompt, resolution |
| 2 | edit of #1, `match_input` | flux-3-image | OK | 4.8 | 22.5 | us10 | `.png` (PNG) | prompt, images, resolution |
| 3 | exact 1536×640 | flux-3-image | OK | 4.8 | 15.6 | us7 | `.png` (PNG) | prompt, width, height |
| 4 | text-to-image, seed 42, 12 steps, png | flux-3-image-klein | OK | 0.9 | 6.2 | us7 | `.png` (PNG) | prompt, seed, output_format, steps |
| 5 | edit of #1 | flux-3-image-klein | OK | 0.9 | 8.8 | us7 | `.jpg` (JPEG) | prompt, images |
| 6 | quality, 1MP | flux-3-1-image | OK | 1.5 | 6.4 | us10 | `.jpg` (JPEG) | prompt, resolution |
| 7 | fast, 1MP 16:9, two bounding boxes | flux-3-1-image | OK | 0.75 | 3.9 | us10 | `.jpg` (JPEG) | prompt, aspect_ratio, resolution, mode, bounding_boxes |
| 8 | mask edit of #6 (top 45% white) | flux-3-1-image | OK | **14** | 8.4 | isr | `.jpg` (JPEG) | prompt, mask, images |
| 9 | 1024×1024 | flux-2-pro-preview | OK | 3 | 8.4 | us7 | `.jpg` (JPEG) | prompt, width, height |
| 10 | 768×768 | flux-2-klein-9b-preview | OK | 1.5 | 3.5 | us7 | `.jpg` (JPEG) | prompt, width, height |
| 11 | `safety_tolerance: 5`, 768sq | flux-3-image-klein | **refused** (422) | 0 | 0.7 | — | — | — |
| 12 | text-to-video, fast, hd, 5 s | flux-3-1-video | OK | 25 | 10.9 | us10 | `.mp4` | prompt, resolution, mode, duration |
| 13 | image-to-video from #6 | flux-3-1-video | OK | 25 | 13.8 | isr | `.mp4` | prompt, start_frame, mode, duration |
| 14 | references: #1 image + generated wav | flux-3-1-video | OK | 27.5 | 20.3 | isr | `.mp4` | prompt, references, mode, duration |
| 15 | edit #12 as a `video` reference | flux-3-1-video | OK | 27.5 | 21.3 | isr | `.mp4` | prompt, references, mode, duration |
| 16 | text-to-video, quality (default), hd, 5 s | flux-3-1-video | OK | 30 | 18.0 | us10 | `.mp4` | prompt, resolution, duration |

Cost is the submit response's `cost`; every run's settled cost on the result equalled it.
Every clip is 5.04 s, 1280×704, with a video and a sound track (read from the MP4 headers).

Before any request, four local refusals were checked: `--start-frame` with `--reference`,
`--width 100 --height 100` on 3.1 (under 250,000 px), `--resolution match_input` with no
image, and `--duration 25`. Each failed with `Invalid input` and nothing was sent.

Checked by eye: the mask edit (8) changed only the masked band (the original sky shows below
the mask line; boats and town unchanged); the boxes (7) put the kite and the umbrella where
the boxes said; the video edit (15) kept the fox's pose and framing and changed autumn to
snow; the reference clip (14) is the run-1 lighthouse with a sweeping beam. Whether the
audio reference shaped the soundtrack was not judged.

## Findings

1. **FLUX 3 Image returns PNG** (`…/sample.png`), and the CLI named all three files `.png`
   from the result URL. This settles the `[VERIFY]` in DECISIONS #20. The fallback the CLI
   uses when a URL has no extension is `.jpg`, which would have been wrong for this model.
   Klein and 3.1 return `sample.jpeg` by default and honour `output_format: png` (run 4).
2. **The account-level safety cap is real and is enforced before charging.** Run 11 got
   `422 {"code":"safety_tolerance_not_approved","requested_safety_tolerance":5,
   "maximum_approved_safety_tolerance":4,"approved_category_levels":{"sexual":3,
   "violence":4,"hate":2,"self_harm":4}}` in 0.7 s, at no cost. This confirms DECISIONS #19:
   the schema allows 6, this account allows 4, and the server tells the two apart. The CLI
   prints the body as raw JSON under `Invalid parameters:`. *Fixed after the battery:* the
   message now names the requested value, the approved maximum and the per-category levels,
   re-checked live at no cost.
3. **A masked edit cost 14 credits, against 1.5 for generating the same 1333×750 image.**
   The output size was unchanged, and the price came back on submit, so it is the API's
   price for this request, not something the wrapper sent. BFL's published 3.1 price table
   is per output megapixel and does not mention masks or input images. **But the balance fell
   12.5 credits less than the reported costs add up to, and 14 − 1.5 = 12.5.** That fits the
   mask edit being *billed* as an ordinary 1MP quality image while the submit response and
   the settled result both said 14. It is an inference from one balance difference, not
   confirmed; BFL's usage page or a second masked edit read against the balance would settle
   it. Either way, the `cost` the API reports for a masked edit cannot be trusted as the
   charge. No other run can explain 12.5 alone.
4. **FLUX 3.1 Video always has a sound track.** The schema dropped FLUX 3 Video's
   `generate_audio`, and every clip, text-to-video included, came back with audio. There is
   no way to ask for a silent clip.
5. **Pricing matched the promotional tables exactly:** 3.1 Video at 5 credits/s for fast
   text- and image-to-video, 5.5/s for fast reference and edit, 6/s for quality; 3.1 Image
   at 1.5 (quality 1MP) and 0.75 (fast 1MP); FLUX 3 Image 4.8 per 1k-or-smaller image
   (run 3, 0.98 MP custom, billed as 1k); Klein 0.9.
6. **Pre-existing, seen in passing:** a local file that fails image validation is reported
   as `Generation failed:` although no request was made. Only errors whose message starts
   with `Invalid input` get the "never reached the API" label. *Fixed after the battery:* the
   CLI now labels anything that fails before submit as `Invalid input:`.
7. Tasks were again regional (`us7`, `us10`, `isr`), and every poll used the submit
   response's `polling_url`. Fast 3.1 video renders finished in 11–21 s wall time.

## Verdaccio rehearsal of 2.1.0 — 2026-12-13

`npm publish` of `aa194c2` to the local Verdaccio, then `npm install -g bfl-api@2.1.0
--prefix <scratch> --registry http://localhost:4873/`, and every check below run through that
installed `bfl` / `import 'bfl-api'`, not the working tree. Tarball: 32 files, 130.6 kB.

| check | result |
|---|---|
| `bfl --version` | 2.1.0 |
| `--help` lists the 6 new model flags and the 7 new input/parameter flags | all present |
| `--examples` has the FLUX 3 / 3.1 image, 3.1 video and preview sections | present |
| `bfl-api` exports `BflValidationError`, `BflPollingUrlRefusedError`; `bfl-api/utils` `audioToReferenceSource`; `bfl-api/config` `validateFlux3Family`, 27 `MODELS` | present |
| the six new `BflAPI` methods | present |
| dry runs: FLUX 3 Image `match_input` edit, 3.1 mask + `--fast`, 3.1 video with video + audio references, FLUX.2 [pro] preview | all built a payload |
| live: `--safety-tolerance 5` on Klein | `Rejected by BFL: … approved maximum of 4 …`, no charge |
| live: Klein 768sq | saved JPEG + metadata; quoted 0.8 credits |

Publish hygiene: the lockfile has no `localhost:4873` entry (the jq scan fires on a poisoned
copy), no `.npmrc` in the repo, `git status` clean after the publish. npmjs `latest` was 2.0.2
and 2.1.0 absent at the time of the rehearsal.
