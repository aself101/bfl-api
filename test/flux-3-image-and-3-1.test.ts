/**
 * Tests for the endpoints added after 2.0.2: FLUX 3 Image, FLUX 3 Image Klein,
 * FLUX 3.1 Image, FLUX 3.1 Video and the two FLUX.2 preview endpoints, plus the
 * 2026-12 spec changes to existing models (safety_tolerance 0-6, `user` on the
 * Ultra finetune). Every new schema is strict (`additionalProperties: false`), so
 * the API tests assert the exact key set sent.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { httpCalls, installHttpMock, resetHttpMock } from './helpers/http-mock.js';
import { BflAPI } from '../src/api.js';
import { validateModelParams, MODELS, MODEL_FIELDS } from '../src/config.js';
import { audioToReferenceSource, recordSafeEntry } from '../src/utils.js';

function lastPayload(): Record<string, unknown> {
  const calls = httpCalls.post.mock.calls;
  return calls[calls.length - 1][1] as Record<string, unknown>;
}

function lastUrl(): string {
  const calls = httpCalls.post.mock.calls;
  return calls[calls.length - 1][0] as string;
}

beforeEach(() => {
  installHttpMock();
  resetHttpMock();
});

describe('BflAPI FLUX 3 / 3.1 and preview endpoints', () => {
  let api: BflAPI;

  beforeAll(() => {
    api = new BflAPI({ apiKey: 'test_api_key_for_unit_tests', logLevel: 'NONE' });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    httpCalls.post.mockResolvedValue({ data: { id: 'task_123', polling_url: 'https://api.bfl.ai/v1/get_result?id=task_123' } });
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('FLUX.2 preview endpoints', () => {
    it('generateFlux2ProPreview posts the [pro] payload to the preview path', async () => {
      await api.generateFlux2ProPreview({ prompt: 'castle', disable_pup: true, input_image: 'img', seed: 3 });
      expect(lastUrl()).toMatch(/\/v1\/flux-2-pro-preview$/);
      expect(lastPayload()).toEqual({ prompt: 'castle', disable_pup: true, input_image: 'img', seed: 3 });
    });

    it('generateFlux2Klein9bPreview posts the [klein] payload to the preview path', async () => {
      await api.generateFlux2Klein9bPreview({ prompt: 'bike', input_image_4: 'img', width: 512, height: 512 });
      expect(lastUrl()).toMatch(/\/v1\/flux-2-klein-9b-preview$/);
      expect(lastPayload()).toEqual({ prompt: 'bike', input_image_4: 'img', width: 512, height: 512 });
    });

    it('shares the request field set with the fixed snapshot', () => {
      expect(MODEL_FIELDS['flux-2-pro-preview']).toEqual(MODEL_FIELDS['flux-2-pro']);
      expect(MODEL_FIELDS['flux-2-klein-9b-preview']).toEqual(MODEL_FIELDS['flux-2-klein-9b']);
    });
  });

  describe('generateFlux3Image', () => {
    it('posts to /v1/flux-3-image with only schema fields', async () => {
      await api.generateFlux3Image({
        prompt: 'make it winter',
        images: ['a', 'b'],
        aspect_ratio: '3:2',
        resolution: 'match_input',
        safety_tolerance: 1,
        grounding: false,
        version: 'latest',
        user: 'u1',
        // not on this schema: must not be sent
        ...({ seed: 4, output_format: 'png', webhook_url: 'https://example.com/h' } as object),
      });
      expect(lastUrl()).toMatch(/\/v1\/flux-3-image$/);
      expect(lastPayload()).toEqual({
        prompt: 'make it winter',
        images: ['a', 'b'],
        aspect_ratio: '3:2',
        resolution: 'match_input',
        safety_tolerance: 1,
        grounding: false,
        version: 'latest',
        user: 'u1',
      });
    });

    it('sends grounding: false, not drops it', async () => {
      await api.generateFlux3Image({ prompt: 'p', grounding: false });
      expect(lastPayload()).toHaveProperty('grounding', false);
    });

    it('requires a prompt', async () => {
      await expect(api.generateFlux3Image({ prompt: '' })).rejects.toThrow('prompt is required for FLUX 3 Image');
      expect(httpCalls.post).not.toHaveBeenCalled();
    });

    it('refuses width without height before any request', async () => {
      await expect(api.generateFlux3Image({ prompt: 'p', width: 1024 })).rejects.toThrow(
        'Invalid input: width and height must be set together for flux-3-image'
      );
      expect(httpCalls.post).not.toHaveBeenCalled();
    });
  });

  describe('generateFlux3ImageKlein', () => {
    it('forwards seed, steps and output_format and drops grounding/version', async () => {
      await api.generateFlux3ImageKlein({
        prompt: 'lighthouse',
        seed: 0,
        steps: 12,
        output_format: 'png',
        width: 1024,
        height: 768,
        ...({ grounding: true, version: 'latest' } as object),
      });
      expect(lastUrl()).toMatch(/\/v1\/flux-3-image-klein$/);
      expect(lastPayload()).toEqual({
        prompt: 'lighthouse',
        seed: 0,
        steps: 12,
        output_format: 'png',
        width: 1024,
        height: 768,
      });
    });

    it('refuses height without width', async () => {
      await expect(api.generateFlux3ImageKlein({ prompt: 'p', height: 512 })).rejects.toThrow(
        'width and height must be set together'
      );
    });
  });

  describe('generateFlux31Image', () => {
    it('posts to /v1/flux-3.1-image with mask, boxes, mode and webhook fields', async () => {
      const boxes = [{ desc: 'kite', bbox: [0.1, 0.4, 0.3, 0.6] }];
      await api.generateFlux31Image({
        prompt: 'storm sky',
        images: 'img1',
        mask: 'mask1',
        bounding_boxes: boxes,
        mode: 'fast',
        grounding: 'auto',
        resolution: '4MP',
        aspect_ratio: 'match_first_image',
        output_format: 'png',
        webhook_url: 'https://example.com/h',
        webhook_secret: 's',
      });
      expect(lastUrl()).toMatch(/\/v1\/flux-3\.1-image$/);
      expect(lastPayload()).toEqual({
        prompt: 'storm sky',
        images: 'img1',
        mask: 'mask1',
        bounding_boxes: boxes,
        mode: 'fast',
        grounding: 'auto',
        resolution: '4MP',
        aspect_ratio: 'match_first_image',
        output_format: 'png',
        webhook_url: 'https://example.com/h',
        webhook_secret: 's',
      });
    });

    it("refuses a mask with no images (the mask applies to image 1), including images: ''", async () => {
      for (const images of [undefined, [], '']) {
        await expect(api.generateFlux31Image({ prompt: 'p', mask: 'm', images })).rejects.toThrow(
          'mask needs at least one image'
        );
      }
      expect(httpCalls.post).not.toHaveBeenCalled();
    });

    it('enforces the image-count and pixel-area rules before submit, as the CLI does', async () => {
      await expect(
        api.generateFlux31Image({ prompt: 'p', images: Array(10).fill('a'), mask: 'm' })
      ).rejects.toThrow('Maximum 9 images');
      await expect(
        api.generateFlux3Image({ prompt: 'p', width: 4096, height: 4096, images: ['a'] })
      ).rejects.toThrow('at most 4194304 pixels');
      await expect(
        api.generateFlux3ImageKlein({ prompt: 'p', images: Array(11).fill('a') })
      ).rejects.toThrow('Maximum 10 images');
      expect(httpCalls.post).not.toHaveBeenCalled();
    });

    it('counts images as sent: an array entry, even empty, is an image the server receives', () => {
      expect(validateModelParams('flux-3-image', { width: 4096, height: 4096, images: [''] }).valid).toBe(false);
      expect(validateModelParams('flux-3-1-image', { mask: 'm', images: ['', ...Array(9).fill('a')] }).valid).toBe(false);
    });

    it("treats '' as unset (pick() drops it) and refuses dimensions that are not numbers", () => {
      expect(validateModelParams('flux-3-image', { width: '', height: 1024 } as never).errors).toContain(
        'width and height must be set together for flux-3-image'
      );
      expect(validateModelParams('flux-3-image', { width: 'x', height: 'y' } as never).errors).toContain(
        'width and height must be numbers for flux-3-image'
      );
    });

    it('treats a non-number width as set, so a lone one is still refused', () => {
      expect(validateModelParams('flux-3-image', { width: '1024' } as never).errors).toContain(
        'width and height must be set together for flux-3-image'
      );
    });

    it('lets exact width and height override the image-reading presets', async () => {
      expect(validateModelParams('flux-3-image', { resolution: 'match_input', width: 1024, height: 1024 }).valid).toBe(true);
      expect(
        validateModelParams('flux-3-1-image', { aspect_ratio: 'match_first_image', width: 1024, height: 768 }).valid
      ).toBe(true);
    });

    it('refuses presets that read the first image when there is none', async () => {
      await expect(api.generateFlux3Image({ prompt: 'p', resolution: 'match_input' })).rejects.toThrow(
        "resolution 'match_input' needs at least one image"
      );
      await expect(api.generateFlux31Image({ prompt: 'p', aspect_ratio: 'match_first_image' })).rejects.toThrow(
        "aspect_ratio 'match_first_image' needs at least one image"
      );
      expect(httpCalls.post).not.toHaveBeenCalled();
    });
  });

  describe('generateFlux31Video', () => {
    it('text-to-video sends only the fields given', async () => {
      await api.generateFlux31Video({ prompt: 'a fox', duration: 8, resolution: 'fhd', mode: 'fast' });
      expect(lastUrl()).toMatch(/\/v1\/flux-3\.1-video$/);
      expect(lastPayload()).toEqual({ prompt: 'a fox', duration: 8, resolution: 'fhd', mode: 'fast' });
    });

    it('does not forward FLUX 3 Video fields the 3.1 schema dropped', async () => {
      await api.generateFlux31Video({
        prompt: 'a fox',
        start_frame: 'frame',
        ...({ keyframes: ['k'], start_video: 'v', draft: true, generate_audio: false } as object),
      });
      expect(lastPayload()).toEqual({ prompt: 'a fox', start_frame: 'frame' });
    });

    it('sends references with only type and the source that is set', async () => {
      await api.generateFlux31Video({
        prompt: 'VIDEO_1 in snow',
        references: [
          { type: 'video', url: 'https://example.com/clip.mp4' },
          { type: 'audio', base64: 'data:audio/mpeg;base64,AAAA', ...({ label: 'x' } as object) },
        ],
      });
      expect(lastPayload().references).toEqual([
        { type: 'video', url: 'https://example.com/clip.mp4' },
        { type: 'audio', base64: 'data:audio/mpeg;base64,AAAA' },
      ]);
    });

    it('refuses start_frame together with references', async () => {
      await expect(
        api.generateFlux31Video({ prompt: 'p', start_frame: 'f', references: [{ type: 'image', base64: 'x' }] })
      ).rejects.toThrow('start_frame and references cannot be sent together');
      expect(httpCalls.post).not.toHaveBeenCalled();
    });

    it('refuses more than 8 references, an empty list, and a reference with both or neither source', async () => {
      const nine = Array.from({ length: 9 }, () => ({ type: 'image' as const, base64: 'x' }));
      await expect(api.generateFlux31Video({ prompt: 'p', references: nine })).rejects.toThrow('1 to 8 entries');
      await expect(api.generateFlux31Video({ prompt: 'p', references: [] })).rejects.toThrow('1 to 8 entries');
      await expect(
        api.generateFlux31Video({ prompt: 'p', references: [{ type: 'image', url: 'https://x/y.png', base64: 'x' }] })
      ).rejects.toThrow('exactly one of url or base64');
      await expect(api.generateFlux31Video({ prompt: 'p', references: [{ type: 'image' }] })).rejects.toThrow(
        'exactly one of url or base64'
      );
      expect(httpCalls.post).not.toHaveBeenCalled();
    });
  });

  describe('safety_tolerance_not_approved (live response, 2026-12-13 battery)', () => {
    const body = {
      detail: {
        code: 'safety_tolerance_not_approved',
        requested_safety_tolerance: 5,
        maximum_approved_safety_tolerance: 4,
        approved_category_levels: { sexual: 3, violence: 4, hate: 2, self_harm: 4 },
      },
    };

    it('says what was refused and what the account allows, instead of raw JSON', async () => {
      httpCalls.post.mockRejectedValue({ response: { status: 422, data: body }, message: 'Request failed' });
      const err = await api.generateFlux3ImageKlein({ prompt: 'p', safety_tolerance: 5 }).catch((e: Error) => e);
      expect((err as Error).message).toBe(
        "Invalid parameters: safety_tolerance 5 is above this account's approved maximum of 4 " +
          '(approved per category: sexual 3, violence 4, hate 2, self_harm 4). ' +
          'BFL allows more only for organizations with an approved moderation policy; lower safety_tolerance and retry.'
      );
      expect((err as Error).message).not.toContain('{');
      expect((err as { body?: unknown }).body).toEqual(body);
    });

    it('falls back to the raw detail when the numbers it needs are missing', async () => {
      httpCalls.post.mockRejectedValue({
        response: {
          status: 422,
          data: { detail: { code: 'safety_tolerance_not_approved', maximum_approved_safety_tolerance: '4' } },
        },
        message: 'Request failed',
      });
      await expect(api.generateFlux3ImageKlein({ prompt: 'p' })).rejects.toThrow(
        'Invalid parameters: {"code":"safety_tolerance_not_approved","maximum_approved_safety_tolerance":"4"}'
      );
    });

    it('the finetune utilities throw BflValidationError for a missing id', async () => {
      const { BflValidationError } = await import('../src/api.js');
      await expect(api.deleteFinetune('')).rejects.toBeInstanceOf(BflValidationError);
      await expect(api.getFinetuneDetails('')).rejects.toBeInstanceOf(BflValidationError);
    });

    it('pre-request checks throw BflValidationError (nothing sent), with the 2.0 message', async () => {
      const { BflValidationError } = await import('../src/api.js');
      const err = await api.generateFlux3Video({ mode: 'i2v', prompt: 'p' } as never).catch((e: Error) => e);
      expect(err).toBeInstanceOf(BflValidationError);
      expect((err as Error).message).toBe('keyframes is required for FLUX 3 Video (i2v)');
      expect(httpCalls.post).not.toHaveBeenCalled();
    });

    it('still shows any other structured 422 detail as JSON', async () => {
      httpCalls.post.mockRejectedValue({
        response: { status: 422, data: { detail: { code: 'something_else', field: 'x' } } },
        message: 'Request failed',
      });
      await expect(api.generateFlux3ImageKlein({ prompt: 'p' })).rejects.toThrow(
        'Invalid parameters: {"code":"something_else","field":"x"}'
      );
    });
  });

  describe('2026-12 spec changes to existing models', () => {
    it('forwards user on the Ultra finetune (absent from its schema until the 2026-12 spec)', async () => {
      await api.generateFluxProUltraFinetuned({ finetune_id: 'ft', prompt: 'p', user: 'u1' });
      expect(lastPayload()).toMatchObject({ user: 'u1' });
    });

    it('still submits the retired Fill finetune (deprecated, not removed)', async () => {
      await api.generateFluxProFillFinetuned({ finetune_id: 'ft', image: 'i', prompt: 'p' });
      expect(lastUrl()).toMatch(/\/v1\/flux-pro-1\.0-fill-finetuned$/);
    });

  });
});

describe('MODELS registry for the new endpoints', () => {
  it('maps each key to the path BFL publishes', () => {
    expect(MODELS['flux-3-image'].path).toBe('/v1/flux-3-image');
    expect(MODELS['flux-3-image-klein'].path).toBe('/v1/flux-3-image-klein');
    expect(MODELS['flux-3-1-image'].path).toBe('/v1/flux-3.1-image');
    expect(MODELS['flux-3-1-video'].path).toBe('/v1/flux-3.1-video');
    expect(MODELS['flux-3-1-video'].media).toBe('video');
    expect(MODELS['flux-2-pro-preview'].path).toBe('/v1/flux-2-pro-preview');
    expect(MODELS['flux-2-klein-9b-preview'].path).toBe('/v1/flux-2-klein-9b-preview');
  });
});

describe('validateModelParams — FLUX 3 / 3.1', () => {
  const errorsOf = (model: string, params: Record<string, unknown>) => validateModelParams(model, params).errors;

  describe('every model accepts 0-6 and rejects 7', () => {
    for (const model of ['flux-3-image', 'flux-3-image-klein', 'flux-3-1-image', 'flux-3-1-video', 'flux-2-pro-preview', 'flux-2-klein-9b-preview']) {
      it(model, () => {
        expect(validateModelParams(model, { safety_tolerance: 6 }).valid).toBe(true);
        expect(validateModelParams(model, { safety_tolerance: 7 }).valid).toBe(false);
      });
    }
  });

  describe('flux-3-image', () => {
    it('validates resolution and aspect_ratio enums', () => {
      expect(validateModelParams('flux-3-image', { resolution: 'match_input', aspect_ratio: '7:5', images: ['a'] }).valid).toBe(true);
      expect(errorsOf('flux-3-image', { resolution: '8k' }).join()).toMatch(/resolution must be one of/);
      expect(errorsOf('flux-3-image', { aspect_ratio: '5:3' }).join()).toMatch(/Invalid aspect_ratio "5:3"/);
    });

    it('requires width and height together', () => {
      expect(errorsOf('flux-3-image', { width: 1024 })).toContain('width and height must be set together for flux-3-image');
    });

    it('caps pixels at 16,822,272, and at 4,194,304 with reference images', () => {
      expect(validateModelParams('flux-3-image', { width: 4096, height: 4096 }).valid).toBe(true);
      expect(errorsOf('flux-3-image', { width: 4096, height: 4112 }).join()).toMatch(/at most 16822272 pixels/);
      expect(errorsOf('flux-3-image', { width: 4096, height: 4096, images: ['a'] }).join()).toMatch(
        /at most 4194304 pixels for flux-3-image with reference images/
      );
      expect(validateModelParams('flux-3-image', { width: 2048, height: 2048, images: ['a'] }).valid).toBe(true);
    });

    it('rejects a side outside [256, 6256]', () => {
      expect(errorsOf('flux-3-image', { width: 255, height: 512 }).join()).toMatch(/Width must be between 256 and 6256/);
    });

    it('allows at most 10 images', () => {
      expect(validateModelParams('flux-3-image', { images: Array(10).fill('a') }).valid).toBe(true);
      expect(errorsOf('flux-3-image', { images: Array(11).fill('a') }).join()).toMatch(/Maximum 10 images/);
    });
  });

  describe('flux-3-image-klein', () => {
    it('validates steps 1-16, seed range and jpeg/png only', () => {
      expect(validateModelParams('flux-3-image-klein', { steps: 16, seed: 4294967295, output_format: 'png' }).valid).toBe(true);
      expect(errorsOf('flux-3-image-klein', { steps: 17 }).join()).toMatch(/Steps must be between 1 and 16/);
      expect(errorsOf('flux-3-image-klein', { seed: 4294967296 }).join()).toMatch(/seed must be between 0 and 4294967295/);
      expect(errorsOf('flux-3-image-klein', { output_format: 'webp' }).join()).toMatch(/Invalid output_format "webp"/);
    });

    it('has no match_input tier', () => {
      expect(validateModelParams('flux-3-image-klein', { resolution: '4k' }).valid).toBe(true);
      expect(errorsOf('flux-3-image-klein', { resolution: 'match_input' }).join()).toMatch(
        /resolution must be one of: 768sq, 1k, 1.5k, 2k, 4k for flux-3-image-klein/
      );
    });

    it('allows sides down to 64', () => {
      expect(validateModelParams('flux-3-image-klein', { width: 64, height: 64 }).valid).toBe(true);
      expect(validateModelParams('flux-3-image-klein', { width: 63, height: 64 }).valid).toBe(false);
    });
  });

  describe('flux-3-1-image', () => {
    it('allows 9 images with a mask, not 10', () => {
      expect(validateModelParams('flux-3-1-image', { images: Array(9).fill('a'), mask: 'm' }).valid).toBe(true);
      expect(errorsOf('flux-3-1-image', { images: Array(10).fill('a'), mask: 'm' }).join()).toMatch(
        /Maximum 9 images allowed for flux-3-1-image with a mask/
      );
      expect(validateModelParams('flux-3-1-image', { images: Array(10).fill('a') }).valid).toBe(true);
    });

    it('requires 250,000 to 16,822,272 pixels within 8:1', () => {
      expect(validateModelParams('flux-3-1-image', { width: 500, height: 500 }).valid).toBe(true);
      expect(errorsOf('flux-3-1-image', { width: 499, height: 500 }).join()).toMatch(/at least 250000 pixels/);
      expect(validateModelParams('flux-3-1-image', { width: 4000, height: 500 }).valid).toBe(true);
      expect(errorsOf('flux-3-1-image', { width: 4001, height: 500 }).join()).toMatch(/within 8:1/);
    });

    it('validates grounding, mode and resolution enums', () => {
      expect(validateModelParams('flux-3-1-image', { grounding: 'force', mode: 'quality', resolution: 'uhd' }).valid).toBe(true);
      expect(validateModelParams('flux-3-1-image', { grounding: true }).valid).toBe(false);
      expect(validateModelParams('flux-3-1-image', { mode: 'turbo' }).valid).toBe(false);
      expect(validateModelParams('flux-3-1-image', { resolution: '1.5k' }).valid).toBe(false);
    });

    it('allows at most 32 bounding boxes', () => {
      expect(validateModelParams('flux-3-1-image', { bounding_boxes: Array(32).fill({}) }).valid).toBe(true);
      expect(errorsOf('flux-3-1-image', { bounding_boxes: Array(33).fill({}) }).join()).toMatch(/Maximum 32 bounding_boxes/);
    });
  });

  describe('flux-3-1-video', () => {
    it('validates duration 5-20 or auto, resolution and aspect_ratio', () => {
      expect(validateModelParams('flux-3-1-video', { duration: 20, resolution: 'uhd', aspect_ratio: '9:21' }).valid).toBe(true);
      expect(validateModelParams('flux-3-1-video', { duration: 'auto' }).valid).toBe(true);
      expect(validateModelParams('flux-3-1-video', { duration: 21 }).valid).toBe(false);
      expect(validateModelParams('flux-3-1-video', { duration: 4 }).valid).toBe(false);
      expect(validateModelParams('flux-3-1-video', { aspect_ratio: '3:2' }).valid).toBe(false);
    });

    it('rejects start_frame with references', () => {
      expect(
        errorsOf('flux-3-1-video', { start_frame: 'f', references: [{ type: 'image', base64: 'x' }] }).join()
      ).toMatch(/cannot be sent together/);
    });
  });
});

describe('audioToReferenceSource', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bfl-audio-'));
  });

  it('turns a local file into a data URI with the extension’s mime type', async () => {
    const file = path.join(dir, 'theme.mp3');
    await fs.writeFile(file, Buffer.from([1, 2, 3]));
    expect(await audioToReferenceSource(file)).toEqual({ base64: 'data:audio/mpeg;base64,AQID' });
  });

  it('refuses an unknown extension, a missing file and an empty file', async () => {
    const txt = path.join(dir, 'notes.txt');
    await fs.writeFile(txt, 'x');
    await expect(audioToReferenceSource(txt)).rejects.toThrow("Unsupported audio file type '.txt'");
    await expect(audioToReferenceSource(path.join(dir, 'missing.wav'))).rejects.toThrow('Audio file not found');
    const empty = path.join(dir, 'empty.wav');
    await fs.writeFile(empty, '');
    await expect(audioToReferenceSource(empty)).rejects.toThrow('Audio file is empty');
  });

  it('refuses a file over 20 MB', async () => {
    const big = path.join(dir, 'big.wav');
    const handle = await fs.open(big, 'w');
    await handle.truncate(20 * 1024 * 1024 + 1);
    await handle.close();
    await expect(audioToReferenceSource(big)).rejects.toThrow('at most 20MB');
  });
});

describe('recordSafeEntry for FLUX 3.1 inputs', () => {
  it('keeps a long bounding-box description whole, not elided as base64', () => {
    const desc = 'a red kite with a long ribbon tail '.repeat(6);
    expect(desc.length).toBeGreaterThan(120);
    expect(recordSafeEntry('bounding_boxes', [{ desc, bbox: [0, 0, 1, 1] }])).toEqual([{ desc, bbox: [0, 0, 1, 1] }]);
  });

  it('redacts a reference URL query and elides a long base64 reference', () => {
    const b64 = 'A'.repeat(200);
    expect(
      recordSafeEntry('references', [
        { type: 'video', url: 'https://example.com/clip.mp4?sig=secret' },
        { type: 'image', base64: b64 },
      ])
    ).toEqual([
      { type: 'video', url: 'https://example.com/clip.mp4?[redacted]' },
      { type: 'image', base64: '<base64 200 chars>' },
    ]);
  });
});
