/**
 * Tests for src/cli-helpers.ts: the pure parts of the CLI. cli.ts itself runs
 * main() on import, so what it decides is tested through these.
 */

import { describe, it, expect } from 'vitest';
import {
  MEDIA_OPTION_PARAMS,
  IMAGE_INPUTS,
  VIDEO_INPUTS,
  sentFields,
  unsupportedParamKeys,
  unsupportedMediaOptions,
  takesFastMode,
  takesGrounding,
  groundingFlag,
  parseBoundingBoxes,
  formatFromUrl,
  failureMessage,
  getResultCommand,
  NoMediaUrlError,
} from '../src/cli-helpers.js';
import { BflValidationError, BflTaskError, BflHttpError, BflNetworkError, BflPollingUrlRefusedError } from '../src/api.js';
import { MODEL_KEYS } from '../src/config.js';

describe('unsupportedParamKeys: what the CLI drops before recording or sending', () => {
  it('drops seed, output_format and webhooks on FLUX 3 Image, whose schema has none', () => {
    expect(
      unsupportedParamKeys('flux-3-image', {
        prompt: 'p',
        seed: 7,
        output_format: 'png',
        webhook_url: 'https://x',
        webhook_secret: 's',
        grounding: false,
      })
    ).toEqual(['seed', 'output_format', 'webhook_url', 'webhook_secret']);
  });

  it('follows the FLUX 3 Video mode, as generateFlux3Video does', () => {
    // t2v sends no keyframes; draft_enhance sends no prompt / aspect_ratio / duration
    expect(unsupportedParamKeys('flux-3-video', { mode: 't2v', prompt: 'p', keyframes: ['k'] })).toEqual(['keyframes']);
    expect(unsupportedParamKeys('flux-3-video', { mode: 'i2v', prompt: 'p', keyframes: ['k'] })).toEqual([]);
    expect(
      unsupportedParamKeys('flux-3-video', {
        mode: 'draft_enhance',
        draft_cache: 'd',
        prompt: 'p',
        aspect_ratio: '16:9',
        duration: 8,
      })
    ).toEqual(['prompt', 'aspect_ratio', 'duration']);
  });

  it('drops nothing that a model declares', () => {
    expect(
      unsupportedParamKeys('flux-2-pro', {
        prompt: 'p',
        disable_pup: true,
        input_image_8: 'i',
        seed: 1,
        safety_tolerance: 2,
        output_format: 'png',
        user: 'u',
        webhook_url: 'https://x',
        webhook_secret: 's',
      })
    ).toEqual([]);
  });

  it('gives every model a non-empty field set', () => {
    for (const model of MODEL_KEYS) expect(sentFields(model, {}).size).toBeGreaterThan(0);
  });
});

describe('unsupportedMediaOptions: media flags pruned before any file is read', () => {
  it('flags --images on a FLUX.2 model and --reference on FLUX 3 Image', () => {
    expect(unsupportedMediaOptions('flux-2-pro', { images: ['a.png'] })).toEqual([{ option: 'images', param: 'images' }]);
    expect(unsupportedMediaOptions('flux-3-image', { reference: ['image:a.png'], images: ['a.png'] })).toEqual([
      { option: 'reference', param: 'references' },
    ]);
  });

  it('follows the FLUX 3 Video mode for --keyframe', () => {
    expect(unsupportedMediaOptions('flux-3-video', { keyframe: ['a.png'] }, 't2v')).toEqual([
      { option: 'keyframe', param: 'keyframes' },
    ]);
    expect(unsupportedMediaOptions('flux-3-video', { keyframe: ['a.png'] }, 'i2v')).toEqual([]);
  });

  it('ignores unset, empty and empty-list options', () => {
    expect(unsupportedMediaOptions('flux-2-pro', { images: [], mask: '', startFrame: undefined })).toEqual([]);
  });

  it('accepts the 3.1 inputs on their own models', () => {
    expect(unsupportedMediaOptions('flux-3-1-image', { images: ['a'], mask: 'm' })).toEqual([]);
    expect(unsupportedMediaOptions('flux-3-1-video', { startFrame: 'f', reference: ['image:a'] })).toEqual([]);
  });
});

describe('takesFastMode / takesGrounding', () => {
  it('--fast applies to the fast/quality models, not to outpaint (high/fast) or FLUX 3 Video (task modes)', () => {
    expect(MODEL_KEYS.filter(takesFastMode).sort()).toEqual(['flux-3-1-image', 'flux-3-1-video']);
  });

  it('--grounding applies where the schema has grounding', () => {
    expect(MODEL_KEYS.filter(takesGrounding).sort()).toEqual(['flux-3-1-image', 'flux-3-image']);
  });
});

describe('groundingFlag (FLUX 3 Image takes a boolean)', () => {
  it('maps on/off and --no-grounding, refuses the 3.1 modes', () => {
    expect(groundingFlag('on')).toBe(true);
    expect(groundingFlag('off')).toBe(false);
    expect(groundingFlag(false)).toBe(false);
    expect(() => groundingFlag('auto')).toThrow('is on or off');
  });
});

describe('parseBoundingBoxes', () => {
  const box = { desc: 'kite', bbox: [0.1, 0.4, 0.3, 0.6] };

  it('reads an inline array, and wraps a single inline box', () => {
    expect(parseBoundingBoxes(JSON.stringify([box]))).toEqual([box]);
    expect(parseBoundingBoxes(JSON.stringify(box))).toEqual([box]);
  });

  it('refuses an object that is not a box (a wrapper, say) rather than sending it as one', () => {
    expect(() => parseBoundingBoxes(JSON.stringify({ bounding_boxes: [box] }))).toThrow(
      /Invalid input: --bounding-boxes object has keys \["bounding_boxes"\]/
    );
    expect(() => parseBoundingBoxes('{}')).toThrow(/object has keys \[\]/);
  });

  it('reads a file when the value is not inline JSON', () => {
    expect(parseBoundingBoxes('boxes.json', () => JSON.stringify([box]))).toEqual([box]);
  });

  it('reports an unreadable file as invalid input, not as a raw ENOENT', () => {
    const enoent = () => {
      throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
    };
    expect(() => parseBoundingBoxes('missing.json', enoent)).toThrow(
      'Invalid input: --bounding-boxes is neither inline JSON nor a readable file (ENOENT)'
    );
  });

  it('refuses bad JSON and a non-list scalar', () => {
    expect(() => parseBoundingBoxes('[{')).toThrow('Invalid input: --bounding-boxes is not valid JSON');
    expect(() => parseBoundingBoxes('x', () => '42')).toThrow('must be a JSON array of boxes');
  });
});

describe('formatFromUrl', () => {
  it('reads the path extension and ignores the signed query', () => {
    expect(formatFromUrl('https://delivery.bfl.ai/r/sample.png?sig=abc.jpg')).toBe('png');
    expect(formatFromUrl('https://delivery.bfl.ai/r/sample.jpeg')).toBe('jpeg');
    expect(formatFromUrl('https://delivery.bfl.ai/r/sample')).toBeUndefined();
    expect(formatFromUrl('not a url')).toBeUndefined();
    expect(formatFromUrl(undefined)).toBeUndefined();
  });
});

describe('round-3 review fixes', () => {
  it('a FLUX 3 Video mode named like an Object.prototype key falls back instead of throwing', () => {
    for (const mode of ['constructor', '__proto__', 'toString']) {
      expect(() => sentFields('flux-3-video', { mode })).not.toThrow();
    }
  });

  it('refuses an array entry that is not a box', () => {
    expect(() => parseBoundingBoxes(JSON.stringify([{ bounding_boxes: [] }]))).toThrow(
      /entry 0 has keys \["bounding_boxes"\]/
    );
    expect(() => parseBoundingBoxes('[{"desc":"a"}, 3]')).toThrow(/entry 1 has 3/);
  });

  it('prunes every single-file media option the CLI converts', () => {
    for (const { option, param } of [...IMAGE_INPUTS, ...VIDEO_INPUTS]) {
      expect(MEDIA_OPTION_PARAMS[option]).toBe(param);
    }
  });
});

describe('failureMessage: what a failure means for the user, by phase and error type', () => {
  const task = { id: 'task-1', pollingUrl: 'https://api.us10.bfl.ai/v1/get_result?id=task-1' };
  const hint = "Check it with: bfl --get-result 'task-1' --polling-url 'https://api.us10.bfl.ai/v1/get_result?id=task-1'";

  it('validation errors read "Invalid input:" once, from any layer, in any phase', () => {
    expect(failureMessage(new BflValidationError('keyframes is required for FLUX 3 Video (i2v)'), 'submit')).toBe(
      'Invalid input: keyframes is required for FLUX 3 Video (i2v)'
    );
    expect(failureMessage(new BflValidationError('Invalid input: width and height must be set together'), 'submit')).toBe(
      'Invalid input: width and height must be set together'
    );
    expect(failureMessage(new Error('Invalid input:\n  - steps must be between 1 and 16'), 'prepare')).toBe(
      'Invalid input:\n  - steps must be between 1 and 16'
    );
  });

  it('prepare, other failures (reading or downloading an input): nothing was sent', () => {
    expect(failureMessage(new Error('File does not appear to be a valid image (PNG, JPEG, WebP, or GIF): ./tone.wav'), 'prepare')).toBe(
      'Not sent: File does not appear to be a valid image (PNG, JPEG, WebP, or GIF): ./tone.wav'
    );
  });

  it('submit: a 4xx is a refusal; a 5xx, network error or timeout may have created a billed task', () => {
    expect(failureMessage(new BflHttpError('Invalid parameters: x', 422), 'submit')).toBe('Rejected by BFL: Invalid parameters: x');
    for (const e of [new BflHttpError('Gateway timeout', 504), new BflNetworkError('socket hang up', 'ECONNRESET'), 'plain string']) {
      expect(failureMessage(e, 'submit')).toMatch(/^Submit failed \(BFL may or may not have received it, and may bill it; check your BFL usage before retrying\): /);
    }
  });

  it('wait: a task error is a generation failure, labelled once', () => {
    expect(failureMessage(new BflTaskError('Generation failed: boom', 'Error', 'task-1'), 'wait', task)).toBe('Generation failed: boom');
    expect(failureMessage(new BflTaskError('Content was moderated: …', 'Content Moderated', 'task-1'), 'wait', task)).toBe(
      'Generation failed: Content was moderated: …'
    );
  });

  it('wait: "Task not found" says the task may still exist, with the command', () => {
    expect(failureMessage(new BflTaskError('Task not found: task-1', 'Task not found', 'task-1'), 'wait', task)).toBe(
      `Lost track of the task: Task not found: task-1. It may still exist and be billed. ${hint}`
    );
  });

  it('save: a Ready result with no media URL says so, with no URL to recover and no "do not re-run"', () => {
    const m = failureMessage(new NoMediaUrlError(), 'save', task);
    expect(m).toBe(
      `Generation returned nothing to save: BFL reported the task Ready but returned no media URL. The task finished and was likely billed. See what BFL returned before re-running. ${hint}`
    );
    expect(m).not.toContain('lasts about an hour');
  });

  it('getResultCommand quotes the id and polling URL, and omits a missing URL', () => {
    expect(getResultCommand({ id: 'a b', pollingUrl: 'https://api.us10.bfl.ai/v1/get_result?id=a' })).toBe(
      "bfl --get-result 'a b' --polling-url 'https://api.us10.bfl.ai/v1/get_result?id=a'"
    );
    expect(getResultCommand({ id: 't' })).toBe("bfl --get-result 't'");
  });

  it('submit: a connection never made sent nothing; a reset after connecting may have', () => {
    expect(failureMessage(new BflNetworkError('getaddrinfo ENOTFOUND api.bfl.ai', 'ENOTFOUND'), 'submit')).toBe(
      'Not sent: getaddrinfo ENOTFOUND api.bfl.ai'
    );
    expect(failureMessage(new BflNetworkError('connect ECONNREFUSED', 'ECONNREFUSED'), 'submit')).toMatch(/^Not sent: /);
    expect(failureMessage(new BflNetworkError('socket hang up', 'ECONNRESET'), 'submit')).toMatch(/^Submit failed \(BFL may or may not/);
  });

  it('cli.ts throws NoMediaUrlError for a Ready result without media (the function is not importable: cli.ts runs main)', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../src/cli.ts', import.meta.url), 'utf8');
    const at = source.indexOf('if (!result.result?.sample)');
    expect(at).toBeGreaterThan(0);
    expect(source.slice(at, at + 120)).toContain('throw new NoMediaUrlError()');
  });

  it('submit: a 408 may have arrived, like a 5xx', () => {
    expect(failureMessage(new BflHttpError('Request Timeout', 408), 'submit')).toMatch(/^Submit failed \(BFL may or may not/);
  });

  it('wait: a poll timeout says the task may still finish, without doubling a period', () => {
    expect(failureMessage(new Error('Timeout after 300 seconds'), 'wait', task)).toBe(
      `Stopped waiting: Timeout after 300 seconds. The task may still finish and be billed. ${hint}`
    );
    expect(failureMessage(new Error('Authentication failed. Please check your API key.'), 'wait', task)).toContain(
      'Please check your API key. The task'
    );
  });

  it('wait: a refused polling URL (typed) points at the dashboard, offering no command that cannot work', () => {
    const m = failureMessage(
      new BflPollingUrlRefusedError('Refusing to send the API key to polling URL https://evil.example/x: it must be https on bfl.ai'),
      'wait',
      task
    );
    expect(m).toBe(
      'Stopped waiting: Refusing to send the API key to polling URL https://evil.example/x: it must be https on bfl.ai. The task task-1 may still finish and be billed; check it in the BFL dashboard.'
    );
    expect(m).not.toContain('--get-result');
  });

  it('waitForResult passes the typed refusal through, so the CLI can label it', async () => {
    const { BflAPI } = await import('../src/api.js');
    const api = new BflAPI({ apiKey: 'test_api_key_for_unit_tests', logLevel: 'NONE' });
    await expect(
      api.waitForResult('t', { pollingUrl: 'https://evil.example/v1/get_result?id=t', timeout: 5, pollInterval: 1, showSpinner: false })
    ).rejects.toBeInstanceOf(BflPollingUrlRefusedError);
  });

  it('getResult refuses an untrusted polling URL with the typed error', async () => {
    const { BflAPI } = await import('../src/api.js');
    const api = new BflAPI({ apiKey: 'test_api_key_for_unit_tests', logLevel: 'NONE' });
    await expect(api.getResult('t', 'https://evil.example/v1/get_result?id=t')).rejects.toBeInstanceOf(BflPollingUrlRefusedError);
  });

  it('save: the task finished; only saving failed, not "Generation failed", which invites a paid re-run', () => {
    expect(failureMessage(new Error('ENOSPC: no space left on device'), 'save', task)).toBe(
      `Generated but not saved: ENOSPC: no space left on device. BFL finished the task; its result URL lasts about an hour. ${hint}`
    );
  });

  it('shell-quotes the polling URL: a POSIX shell reads the argument back unchanged', async () => {
    const { spawnSync } = await import('node:child_process');
    // If quoting broke, the payload only prints a marker: the check fails without side effects.
    const hostile = "https://a/b?id=x'; printf INJECTED ;'";
    const m = failureMessage(new Error('x'), 'save', { id: 't', pollingUrl: hostile });
    const arg = m.slice(m.indexOf('--polling-url ') + '--polling-url '.length);
    const r = spawnSync('sh', ['-c', `printf %s ${arg}`], { encoding: 'utf8' });
    expect(r.stdout).toBe(hostile);
  });

  it('survives a thrown non-Error', () => {
    expect(failureMessage(undefined, 'prepare')).toBe('Not sent: unknown error');
    expect(failureMessage({ message: 'shaped' }, 'prepare')).toBe('Not sent: shaped');
  });
});

describe('the CLI wires the prepare phase (runs src/cli.ts)', () => {
  it('reports an invalid local input file as Not sent, with no request', async () => {
    const { spawnSync } = await import('node:child_process');
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
    const dir = mkdtempSync(path.join(os.tmpdir(), 'bfl-cli-'));
    try {
      const notImage = path.join(dir, 'tone.wav');
      writeFileSync(notImage, 'RIFF0000WAVE');
      // The key is a dummy: if prepare-phase validation ever regressed, the request this
      // would send cannot authenticate, so the test cannot bill anything.
      const r = spawnSync(
        process.execPath,
        ['--import', 'tsx', path.join(repo, 'src/cli.ts'), '--flux-3-1-video', '--prompt', 'x', '--start-frame', notImage, '--output-dir', dir],
        { encoding: 'utf8', env: { ...process.env, BFL_API_KEY: 'dummy_key_for_cli_test' }, cwd: repo, timeout: 60000 }
      );
      const out = `${r.stdout}${r.stderr}`;
      expect(out).toContain('Not sent: File does not appear to be a valid image');
      expect(out).not.toContain('Generation failed');
      expect(out).not.toContain('Submitting generation request');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});
