import type { Context } from 'koishi';
import type {
  Config,
  GalleryImageRecord,
  GalleryListResult,
  SyncTargetSummary,
} from 'koishi-plugin-image-gallery';

export const inject = ['imageGallery'];

export function buildConfig(): Config {
  return {
    authority: 4,
    savePrompt: true,
    advanced: {
      dataDir: 'data/image-gallery',
      subscribeBridge: true,
      captureProviders: [],
    },
    syncTargets: [
      { type: 'koishi-gallery', advanced: { legacyDataDir: 'data/chatgpt-bridge' } },
      { type: 'webhook', url: 'https://example.com/upload', bodyFormat: 'multipart', advanced: { method: 'POST' } },
      { type: 'local-dir', dir: 'exports', layout: 'date-channel', writeMetadata: true },
    ],
  };
}

export async function useGallery(ctx: Context, buffer: Buffer) {
  const { image, deduplicated } = await ctx.imageGallery.ingest({
    buffer,
    provider: 'chatgpt',
    source: 'chat',
    platform: 'qq',
    channelId: 'group-1',
    isDirect: false,
    prompt: 'a cute cat',
    tags: ['cat'],
  });
  const list: GalleryListResult = await ctx.imageGallery.list({ favorite: false, sort: 'newest' });
  const fetched: GalleryImageRecord | undefined = await ctx.imageGallery.get(image.id);
  const targets: SyncTargetSummary[] = await ctx.imageGallery.syncNow();
  return { deduplicated, total: list.total, fetched, targets };
}
