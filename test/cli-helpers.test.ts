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
} from '../src/cli-helpers.js';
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

describe('failureMessage: "Invalid input" before the request, "Generation failed" after', () => {
  it('labels a local file failure as invalid input, not a generation failure', () => {
    expect(
      failureMessage('File does not appear to be a valid image (PNG, JPEG, WebP, or GIF): ./tone.wav', false)
    ).toBe('Invalid input: File does not appear to be a valid image (PNG, JPEG, WebP, or GIF): ./tone.wav');
  });

  it('labels a server-side failure as a generation failure', () => {
    expect(failureMessage('Content was moderated', true)).toBe('Generation failed: Content was moderated');
  });

  it('leaves a message that already says Invalid input alone, before or after submit', () => {
    expect(failureMessage('Invalid input: x', false)).toBe('Invalid input: x');
    expect(failureMessage('Invalid input: width and height must be set together', true)).toBe(
      'Invalid input: width and height must be set together'
    );
  });
});
