/**
 * Pure helpers behind the CLI, split out of cli.ts so they can be tested:
 * cli.ts runs `main()` on import and cannot be imported by a test.
 *
 * Nothing here reads options from the process or logs; cli.ts does both.
 */

import { readFileSync } from 'fs';
import path from 'path';
import { MODEL_FIELDS, MODEL_CONSTRAINTS, FLUX3_VIDEO_MODE_FIELDS, FLUX31_BOUNDING_BOX_FIELDS } from './config.js';
import type { ModelEndpointKey, OutputFormat } from './types/index.js';

/**
 * The request fields a model sends for these params. FLUX 3 Video sends only
 * its mode's fields (`generateFlux3Video` picks `FLUX3_VIDEO_MODE_FIELDS[mode]`),
 * so its allowed set depends on `params.mode`; every other model's is its
 * `MODEL_FIELDS` entry.
 */
export function sentFields(model: ModelEndpointKey, params: Record<string, unknown>): ReadonlySet<string> {
  if (model === 'flux-3-video') {
    const mode = params.mode as keyof typeof FLUX3_VIDEO_MODE_FIELDS | undefined;
    if (typeof mode === 'string' && Object.hasOwn(FLUX3_VIDEO_MODE_FIELDS, mode)) {
      return new Set(FLUX3_VIDEO_MODE_FIELDS[mode]);
    }
  }
  return new Set(MODEL_FIELDS[model]);
}

/** Keys of `params` the model will not send, in insertion order. */
export function unsupportedParamKeys(model: ModelEndpointKey, params: Record<string, unknown>): string[] {
  const allowed = sentFields(model, params);
  return Object.keys(params).filter((k) => !allowed.has(k));
}

/** A single-file media option: CLI option key → API parameter, with a log label. */
export interface MediaInput {
  option: string;
  param: string;
  label: string;
}

/** Image inputs: converted to base64 before submit. */
export const IMAGE_INPUTS: readonly MediaInput[] = [
  { option: 'imagePrompt', param: 'image_prompt', label: 'image prompt' },
  { option: 'image', param: 'image', label: 'image' },
  { option: 'mask', param: 'mask', label: 'mask' },
  { option: 'inputImage', param: 'input_image', label: 'input image' },
  { option: 'inputImage2', param: 'input_image_2', label: 'input image 2' },
  { option: 'inputImage3', param: 'input_image_3', label: 'input image 3' },
  { option: 'inputImage4', param: 'input_image_4', label: 'input image 4' },
  { option: 'inputImage5', param: 'input_image_5', label: 'input image 5' },
  { option: 'inputImage6', param: 'input_image_6', label: 'input image 6' },
  { option: 'inputImage7', param: 'input_image_7', label: 'input image 7' },
  { option: 'inputImage8', param: 'input_image_8', label: 'input image 8' },
  { option: 'person', param: 'person', label: 'person image' },
  { option: 'garment', param: 'garment', label: 'garment image' },
  { option: 'startFrame', param: 'start_frame', label: 'start frame' },
];

/** Video inputs: local files become base64; URLs pass through. */
export const VIDEO_INPUTS: readonly MediaInput[] = [
  { option: 'video', param: 'video', label: 'video' },
  { option: 'inputVideo', param: 'input_video', label: 'input video' },
  { option: 'startVideo', param: 'start_video', label: 'start video' },
];

/**
 * Every media option (the ones that read files or URLs) and the request field it
 * fills: the two tables above plus the list-valued and special-cased inputs.
 * Checked before any conversion, so a flag the model ignores costs no I/O and a
 * bad path on it cannot abort the run. Derived, so a new entry in either table
 * is pruned too.
 */
export const MEDIA_OPTION_PARAMS: Readonly<Record<string, string>> = {
  ...Object.fromEntries([...IMAGE_INPUTS, ...VIDEO_INPUTS].map((m) => [m.option, m.param])),
  keyframe: 'keyframes',
  draftCache: 'draft_cache',
  images: 'images',
  reference: 'references',
};

/**
 * Media options that are set but fill a field the model will not send.
 * `mode` is the request's mode (FLUX 3 Video's `--video-mode`), when there is one.
 */
export function unsupportedMediaOptions(
  model: ModelEndpointKey,
  options: Record<string, unknown>,
  mode?: string
): Array<{ option: string; param: string }> {
  const allowed = sentFields(model, mode === undefined ? {} : { mode });
  const out: Array<{ option: string; param: string }> = [];
  for (const [option, param] of Object.entries(MEDIA_OPTION_PARAMS)) {
    const value = options[option];
    const set = Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== '';
    if (set && !allowed.has(param)) out.push({ option, param });
  }
  return out;
}

/** Models whose `mode` is the fast/quality trade-off `--fast` sets (read from MODEL_CONSTRAINTS). */
export function takesFastMode(model: ModelEndpointKey): boolean {
  const modes = MODEL_CONSTRAINTS[model].fields?.mode?.enum ?? [];
  return modes.includes('fast') && modes.includes('quality');
}

/** Models with a `grounding` field. */
export function takesGrounding(model: ModelEndpointKey): boolean {
  return MODEL_FIELDS[model].includes('grounding');
}

/**
 * FLUX 3 Image's `grounding` is a boolean; the CLI shares `--grounding <mode>`
 * with FLUX 3.1 (auto / force / off), so map on/off here and refuse the rest.
 */
export function groundingFlag(value: string | boolean): boolean {
  if (value === false || value === 'off') return false;
  if (value === true || value === 'on') return true;
  throw new Error(`Invalid input: --grounding for FLUX 3 Image is on or off (got "${String(value)}")`);
}

const BOX_KEYS: ReadonlySet<string> = new Set(FLUX31_BOUNDING_BOX_FIELDS);

/** A plain object whose keys are all box fields (and at least one). */
function isBox(v: unknown): boolean {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const keys = Object.keys(v);
  return keys.length > 0 && keys.every((k) => BOX_KEYS.has(k));
}

/**
 * `--bounding-boxes` takes a JSON array of boxes (or a single box object),
 * inline or as a path to a .json file. A lone object is accepted only when it
 * looks like a box, so a wrapper such as `{"bounding_boxes": [...]}` is refused
 * instead of being sent as one malformed box.
 */
export function parseBoundingBoxes(value: string, readFile: (p: string) => string = (p) => readFileSync(p, 'utf8')): unknown[] {
  let text = value;
  if (!/^\s*[[{]/.test(value)) {
    try {
      text = readFile(value);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? (error as Error).message;
      throw new Error(`Invalid input: --bounding-boxes is neither inline JSON nor a readable file (${code})`);
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid input: --bounding-boxes is not valid JSON (${(error as Error).message})`);
  }
  const describe = (v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v) ? `keys ${JSON.stringify(Object.keys(v))}` : JSON.stringify(v);
  if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    if (isBox(parsed)) return [parsed];
    throw new Error(
      `Invalid input: --bounding-boxes object has ${describe(parsed)}; a box takes ${FLUX31_BOUNDING_BOX_FIELDS.join(', ')} (pass a list of boxes as a JSON array)`
    );
  }
  if (!Array.isArray(parsed)) {
    throw new Error('Invalid input: --bounding-boxes must be a JSON array of boxes (or one box)');
  }
  const bad = parsed.findIndex((b) => !isBox(b));
  if (bad >= 0) {
    throw new Error(
      `Invalid input: --bounding-boxes entry ${bad} has ${describe(parsed[bad])}; a box takes ${FLUX31_BOUNDING_BOX_FIELDS.join(', ')}`
    );
  }
  return parsed;
}

/**
 * Image format named by a result URL's path extension, or undefined. Only the
 * path is read; the signed query string is not.
 */
export function formatFromUrl(url: unknown): OutputFormat | undefined {
  if (typeof url !== 'string') return undefined;
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    if (ext === '.jpg' || ext === '.jpeg') return 'jpeg';
    if (ext === '.png') return 'png';
    if (ext === '.webp') return 'webp';
  } catch {
    // not a URL: fall through to the default
  }
  return undefined;
}

/**
 * The prefix for a failed generation's message. A failure before the request was
 * submitted (a bad flag, an unreadable or invalid input file) never reached the
 * API, so it is "Invalid input"; calling it a generation failure points the user
 * at the wrong thing. After submit, it is "Generation failed", unless the message
 * already says "Invalid input" (the API methods check some rules before sending).
 */
export function failureMessage(message: string, submitted: boolean): string {
  // The API methods' own pre-request checks run inside submit and already say so.
  if (message.startsWith('Invalid input')) return message;
  return submitted ? `Generation failed: ${message}` : `Invalid input: ${message}`;
}
