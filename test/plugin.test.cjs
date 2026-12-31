'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { App, Bot } = require('koishi');
const memMod = require('@koishijs/plugin-database-memory');
const MemoryDriver = memMod.default || memMod;
const galleryPlugin = require('../index.cjs');
const { makePng, makeJpeg } = require('./helpers/image-fixtures.cjs');

async function waitFor(fn, message) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  throw new Error(message);
}

test('plugin captures ChatGPT and Gemini images from group and direct chats, respects capture filters and Koishi scope', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-gallery-plugin-'));
  const app = new App();
  app.baseDir = dir;
  app.plugin(MemoryDriver);

  class MockBot extends Bot {
    async start() { this.online(); }
    async stop() {}
  }
  let bot;
  app.plugin(ctx => {
    bot = new MockBot(ctx, {}, 'qq');
    bot.user = { id: 'mock-bot' };
  });

  const exportDir = path.join(dir, 'exported');
  const fork = app.user('alice').plugin(galleryPlugin, {
    dataDir: 'gallery-data',
    capture: {
      subscribeBridge: true,
      
      savePrompt: true,
    },
    syncTargets: [
      {
        type: 'local-dir',
        id: 'group-export',
        dir: exportDir,
        layout: 'flat',
        scope: 'group',
        channels: ['group-a'],
      },
    ],
  });

  await app.start();
  t.after(async () => {
    await fork.dispose();
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const file1 = path.join(dir, 'chatgpt-group.png');
  const file2 = path.join(dir, 'gemini-dm.jpg');
  fs.writeFileSync(file1, makePng(48, 32, 1));
  fs.writeFileSync(file2, makeJpeg(64, 48, 2));

  const sessionFor = (userId, channelId, isDirect) => {
    const s = bot.session({
      type: 'message',
      user: { id: userId },
      channel: { id: channelId, type: isDirect ? 1 : 0 },
      ...(isDirect ? {} : { guild: { id: channelId } }),
      message: { id: `m-${userId}-${channelId}` },
    });
    s.isDirect = isDirect;
    return s;
  };

  // Filtered out by Koishi user('alice')
  app.emit(sessionFor('bob', 'group-a', false), 'chatgpt-bridge/generated-images', {
    jobId: '000000000001',
    provider: 'chatgpt',
    conversation: 'qq:group-a',
    platform: 'qq',
    channelId: 'group-a',
    isDirect: false,
    files: [file1],
    source: 'chat',
    prompt: 'should be ignored',
  });

  // Accepted: ChatGPT group image
  app.emit(sessionFor('alice', 'group-a', false), 'chatgpt-bridge/generated-images', {
    jobId: '000000000002',
    provider: 'chatgpt',
    conversation: 'qq:group-a',
    platform: 'qq',
    channelId: 'group-a',
    isDirect: false,
    files: [file1],
    source: 'coser',
    userId: 'alice',
    prompt: 'coser prompt',
    caption: 'role caption',
  });

  // Accepted: Gemini direct image
  app.emit(sessionFor('alice', 'dm-alice', true), 'chatgpt-bridge/generated-images', {
    jobId: '000000000003',
    provider: 'gemini',
    conversation: 'qq:dm-alice',
    platform: 'qq',
    channelId: 'dm-alice',
    isDirect: true,
    files: [file2],
    source: 'chat',
    userId: 'alice',
    prompt: 'gemini prompt',
  });

  await waitFor(async () => (await app.imageGallery.stats()).totalImages === 2, 'images were not ingested');
  const listed = await app.imageGallery.list({});
  assert.equal(listed.total, 2);
  const gptItem = listed.items.find(i => i.provider === 'chatgpt');
  const gemItem = listed.items.find(i => i.provider === 'gemini');
  assert.equal(gptItem.source, 'coser');
  assert.equal(gptItem.prompt, 'coser prompt');
  assert.equal(gptItem.caption, 'role caption');
  assert.equal(gemItem.isDirect, true);
  assert.equal(gemItem.prompt, 'gemini prompt');

  // Target filter exported only group-a image, NOT direct Gemini image
  await waitFor(() => fs.existsSync(path.join(exportDir, `${gptItem.id}.png`)), 'group image was not exported');
  assert.equal(fs.existsSync(path.join(exportDir, `${gemItem.id}.jpg`)), false);

  // Direct service ingestion
  const manual = await app.imageGallery.ingest({
    buffer: makePng(20, 20, 9),
    source: 'manual-test',
    provider: 'custom',
    tags: ['test'],
  });
  assert.equal(manual.deduplicated, false);
  assert.equal((await app.imageGallery.stats()).totalImages, 3);
  const fetched = await app.imageGallery.get(manual.image.id);
  assert.equal(fetched.source, 'manual-test');
});
