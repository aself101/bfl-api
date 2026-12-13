/**
 * Pure helpers behind the CLI, split out of cli.ts so they can be tested:
 * cli.ts runs `main()` on import and cannot be imported by a test.
 *
 * Nothing here reads options from the process or logs; cli.ts does both.
 */

import { readFileSync } from 'fs';
import path from 'path';
import { MODEL_FIELDS, MODEL_CONSTRAINTS, FLUX3_VIDEO_MODE_FIELDS, FLUX31_BOUNDING_BOX_FIELDS } from './config.js';
import { BflValidationError, BflTaskError, BflPollingUrlRefusedError } from './api.js';
import { BflHttpError, BflNetworkError } from './http.js';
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

/** Where a generation was when it failed. */
export type GenerationPhase = 'prepare' | 'submit' | 'wait' | 'save';

/** The task a failure belongs to, once BFL has accepted one. */
export interface FailedTask {
  id?: string;
  pollingUrl?: string;
}

/** The text of whatever was thrown, without assuming it is an Error. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  return String(error ?? 'unknown error');
}

/** Quote a string for a POSIX shell command line. */
function shellQuote(v: string): string {
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

/**
 * How to look the task up again. The polling URL comes from BFL's submit response,
 * so it is shell-quoted.
 */
export function getResultCommand(task: FailedTask & { id: string }): string {
  const url = task.pollingUrl ? ` --polling-url ${shellQuote(task.pollingUrl)}` : '';
  return `bfl --get-result ${shellQuote(task.id)}${url}`;
}

function recoverHint(task: FailedTask | undefined): string {
  return task?.id ? ` Check it with: ${getResultCommand({ ...task, id: task.id })}` : '';
}

/** `msg` as the first sentence of a longer message, without doubling its period. */
export function sentence(msg: string): string {
  return /[.!?]$/.test(msg) ? msg : `${msg}.`;
}

/**
 * BFL reported a task Ready but its result carried no media URL. Thrown by the
 * CLI so the failure is labelled as what it is: a finished (likely billed) task
 * with nothing to download, not an expiring URL to recover.
 */
export class NoMediaUrlError extends Error {
  constructor() {
    super('BFL reported the task Ready but returned no media URL');
    this.name = 'NoMediaUrlError';
  }
}

/**
 * Network error codes that mean no connection was made, so the request never
 * left the machine: DNS failure, refused or unreachable host, connect timeout.
 */
const NEVER_CONNECTED: ReadonlySet<string> = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/** Labels that mean "nothing reached BFL". */
const INVALID = 'Invalid input: ';

/**
 * A failed generation's message, labelled by what it means for the user: was
 * anything sent, did BFL refuse it, did the task fail, or did it succeed (and get
 * billed) without being saved. The label follows the phase and the error's type.
 *
 * - A validation error (BflValidationError, or the CLI's own checks, whose
 *   messages already begin "Invalid input"): `Invalid input:`, once, in any phase.
 * - prepare, anything else (reading or downloading an input): `Not sent:`.
 * - submit, BflHttpError 4xx other than 408: `Rejected by BFL:`. A network error
 *   from a connection never made (DNS, refused, unreachable): `Not sent:`. A 408,
 *   a 5xx, or any other network error or timeout: BFL may have created (and may
 *   bill) the task.
 * - wait, BflTaskError: `Generation failed:`, unless BFL lost the task ("Task not
 *   found"), which may still exist; that prints the --get-result command.
 * - wait, BflPollingUrlRefusedError: `Stopped waiting:`, pointing at the dashboard
 *   (no command can poll a URL the SDK refuses).
 * - wait, anything else (poll timeout, polling errors): `Stopped waiting:`, the
 *   task may still finish and be billed.
 * - save, NoMediaUrlError: `Generation returned nothing to save:`.
 * - save, anything else: `Generated but not saved:`; the media was not downloaded
 *   or written.
 */
export function failureMessage(error: unknown, phase: GenerationPhase, task?: FailedTask): string {
  const msg = messageOf(error);
  if (error instanceof BflValidationError || (phase === 'prepare' && msg.startsWith('Invalid input'))) {
    return msg.startsWith('Invalid input') ? msg : `${INVALID}${msg}`;
  }
  switch (phase) {
    case 'prepare':
      return `Not sent: ${msg}`;
    case 'submit':
      // A connection that was never made sent nothing.
      if (error instanceof BflNetworkError && error.code && NEVER_CONNECTED.has(error.code)) return `Not sent: ${msg}`;
      // 408 is a timeout: like a 5xx, the request may have arrived and created a task.
      if (error instanceof BflHttpError && error.status >= 400 && error.status < 500 && error.status !== 408) {
        return `Rejected by BFL: ${msg}`;
      }
      return `Submit failed (BFL may or may not have received it, and may bill it; check your BFL usage before retrying): ${msg}`;
    case 'wait': {
      if (error instanceof BflTaskError) {
        if (error.taskStatus === 'Task not found') {
          return `Lost track of the task: ${sentence(msg)} It may still exist and be billed.${recoverHint(task)}`;
        }
        return msg.startsWith('Generation failed') ? msg : `Generation failed: ${msg}`;
      }
      if (error instanceof BflPollingUrlRefusedError) {
        // No command can help: --get-result with this URL is refused the same way,
        // and without it the request goes to baseUrl, which answers 404 for a task
        // served elsewhere and points back at the refused URL. (An id-only fallback
        // was tried in review round 4 and removed in round 5 for that loop.)
        return `Stopped waiting: ${sentence(msg)} The task${task?.id ? ` ${task.id}` : ''} may still finish and be billed; check it in the BFL dashboard.`;
      }
      return `Stopped waiting: ${sentence(msg)} The task may still finish and be billed.${recoverHint(task)}`;
    }
    case 'save':
      if (error instanceof NoMediaUrlError) {
        return `Generation returned nothing to save: ${sentence(msg)} The task finished and was likely billed. See what BFL returned before re-running.${recoverHint(task)}`;
      }
      return `Generated but not saved: ${sentence(msg)} BFL finished the task; its result URL lasts about an hour.${recoverHint(task)}`;
  }
}
