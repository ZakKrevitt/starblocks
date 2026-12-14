import { describe, expect, it } from 'vitest';
import { guideCents, guideRequest, isHappyWan, isVideoEdit, takesVideoInput } from '../src/openrouter/guide';
import { buildOpenRouterInput, priceOpenRouter, type OpenRouterModel } from '../src/openrouter/video';

const happywan: OpenRouterModel = {
  id: 'alibaba/happywan',
  name: 'Alibaba: HappyWan',
  supported_durations: [3, 5, 10],
  supported_resolutions: ['480p', '720p', '1080p'],
  supported_aspect_ratios: ['16:9', '9:16', '1:1'],
  generate_audio: true,
  seed: false,
  pricing_skus: {
    duration_seconds_480p: '0.07',
    duration_seconds_720p: '0.10',
    duration_seconds_1080p: '0.15',
    input_video_seconds_480p: '0.03',
    input_video_seconds_720p: '0.05',
    input_video_seconds_1080p: '0.08',
    reference_images: '0.02',
  },
};

describe('OpenRouter video guide and pricing', () => {
  it('recognizes HappyWan and video-edit models cleanly', () => {
    expect(isHappyWan(happywan)).toBe(true);
    expect(takesVideoInput(happywan)).toBe(true);
    expect(isVideoEdit(happywan)).toBe(false);
    const editModel: OpenRouterModel = {
      id: 'example/video-edit',
      name: 'Video Edit',
      pricing_skus: { cents_per_second_output: '12', minimum_cents_per_generation: '50' },
    };
    expect(isVideoEdit(editModel)).toBe(true);
    expect(takesVideoInput(editModel)).toBe(true);
    expect(guideCents(editModel, { seconds: 3, inputSeconds: 3, resolution: '720p', aspect: '16:9' })).toBe(50);
  });

  it('prices HappyWan guide and storyboard requests accurately', () => {
    expect(guideCents(happywan, { seconds: 5, inputSeconds: 5, resolution: '720p', aspect: '16:9' })).toBe(75);
    const built = buildOpenRouterInput(
      happywan,
      'A cinematic shot',
      { duration: 5, aspectRatio: '16:9', resolution: '720p', audio: false, seed: null },
      undefined,
      ['data:image/jpeg;base64,a', 'data:image/jpeg;base64,b', 'data:image/jpeg;base64,c'],
    );
    expect(built.input.input_references).toHaveLength(3);
    expect(priceOpenRouter(happywan, built.used, 'text', '16:9', 3).cents).toBe(56);
  });

  it('places video first and images after in guideRequest', () => {
    const req = guideRequest(happywan, {
      prompt: 'Follow the walk',
      seconds: 5,
      resolution: '720p',
      aspect: '16:9',
      audio: false,
      seed: null,
      video: 'data:video/mp4;base64,AAAA',
      images: ['data:image/jpeg;base64,BBBB'],
    });
    expect(req.input.input_references).toEqual([
      { type: 'video_url', video_url: { url: 'data:video/mp4;base64,AAAA' } },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBBB' } },
    ]);
  });
});
