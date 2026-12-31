'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { App } = require('koishi');
const memMod = require('@koishijs/plugin-database-memory');
const MemoryDriver = memMod.default || memMod;
const { extendGalleryModels } = require('../src/db.cjs');
const { GalleryStorage } = require('../src/storage.cjs');
const { normalizeConfig } = require('../src/config.cjs');
const { makePng, makeJpeg } = require('./helpers/image-fixtures.cjs');

async function createStorageFixture(t, rawConfig = {}, now = Date.now) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-gallery-storage-'));
  const app = new App();
  app.baseDir = dir;
  app.plugin(MemoryDriver);
  extendGalleryModels(app);
  await app.start();
  t.after(async () => {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const config = normalizeConfig({ dataDir: path.join(dir, 'gallery'), ...rawConfig }, dir);
  const storage = new GalleryStorage({ database: app.database, dataDir: config.dataDir, config, now });
  return { dir, app, config, storage };
}

test('ingest saves from file and buffer, deduplicates by sha256, and repairs missing disk files', async t => {
  const { dir, storage } = await createStorageFixture(t);
  const pngA = makePng(100, 80, 11);
  const fileA = path.join(dir, 'source-a.png');
  fs.writeFileSync(fileA, pngA);

  const first = await storage.ingest({
    file: fileA,
    provider: 'chatgpt',
    source: 'coser',
    platform: 'qq',
    channelId: 'group-1',
    prompt: 'portrait prompt',
    caption: 'caption A',
    tags: ['anime', ' anime ', 'portrait'],
  });
  assert.equal(first.deduplicated, false);
  assert.equal(first.image.width, 100);
  assert.deepEqual(first.image.tags, ['anime', 'portrait']);
  assert.equal(storage.fileExists(first.image.relPath), true);

  // Deduplicate same content
  const dup = await storage.ingest({ buffer: pngA, provider: 'gemini', prompt: 'other' });
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.image.id, first.image.id);

  // Repair missing file on disk
  storage.deleteFile(first.image.relPath);
  assert.equal(storage.fileExists(first.image.relPath), false);
  const repaired = await storage.ingest({ buffer: pngA });
  assert.equal(repaired.deduplicated, true);
  assert.equal(storage.fileExists(first.image.relPath), true);

  // Distinct image saved from buffer
  const second = await storage.ingest({ buffer: makeJpeg(200, 150, 22), provider: 'gemini', isDirect: true });
  assert.equal(second.deduplicated, false);
  assert.equal(second.image.ext, 'jpg');

  // Path traversal rejected
  assert.throws(() => storage.resolveImagePath('../secret.txt'), /越界/);
  assert.throws(() => storage.resolveImagePath('/etc/passwd'), /无效/);
});

test('list filters, sorts, updates metadata, respects savePrompt:false, and removes files', async t => {
  const { storage } = await createStorageFixture(t, { capture: { savePrompt: false } });
  const a = await storage.ingest({
    buffer: makePng(64, 64, 1),
    provider: 'chatgpt',
    source: 'chat',
    platform: 'qq',
    channelId: 'g1',
    isDirect: false,
    prompt: 'secret prompt',
    caption: 'secret caption',
    createdAt: 1000,
  });
  assert.equal(a.image.prompt, '');
  assert.equal(a.image.caption, '');

  const b = await storage.ingest({
    buffer: makeJpeg(128, 128, 2),
    provider: 'gemini',
    source: 'coser',
    platform: 'qq',
    channelId: 'g2',
    isDirect: true,
    tags: ['cos'],
    createdAt: 2000,
  });

  const updated = await storage.update(b.image.id, { favorite: true, caption: 'updated caption', tags: ['cos', 'star'] });
  assert.equal(updated.favorite, true);
  assert.equal(updated.caption, 'updated caption');
  assert.deepEqual(updated.tags, ['cos', 'star']);

  const favList = await storage.list({ favorite: true });
  assert.equal(favList.total, 1);
  assert.equal(favList.items[0].id, b.image.id);
  assert.deepEqual(favList.facets.providers, ['chatgpt', 'gemini']);
  assert.equal(favList.stats.totalImages, 2);
  assert.equal(favList.stats.favoriteCount, 1);

  const searchRes = await storage.list({ search: 'updated caption' });
  assert.equal(searchRes.total, 1);
  assert.equal(searchRes.items[0].id, b.image.id);

  const oldest = await storage.list({ sort: 'oldest' });
  assert.equal(oldest.items[0].id, a.image.id);

  const removed = await storage.remove([a.image.id]);
  assert.equal(removed.deletedCount, 1);
  assert.equal(storage.fileExists(a.image.relPath), false);
  assert.equal((await storage.stats()).totalImages, 1);
});

test('prune cleans expired and over-quota images while protecting favorites', async t => {
  let clock = 100 * 86400 * 1000;
  const { storage } = await createStorageFixture(t, {
    retentionDays: 10,
    maxStorageMb: 0.00005,
    protectFavorites: true,
  }, () => clock);

  const oldFav = await storage.ingest({ buffer: makePng(10, 10, 1), favorite: true, createdAt: clock - 30 * 86400 * 1000 });
  const oldNormal = await storage.ingest({ buffer: makePng(10, 10, 2), favorite: false, createdAt: clock - 30 * 86400 * 1000 });
  const freshNormal = await storage.ingest({ buffer: makePng(10, 10, 3), favorite: false, createdAt: clock - 1 * 86400 * 1000 });

  const pruned = await storage.prune();
  assert.equal(pruned.deletedCount, 2);
  assert.ok(await storage.get(oldFav.image.id), 'favorite should be protected');
  assert.equal(await storage.get(oldNormal.image.id), undefined);
  assert.equal(await storage.get(freshNormal.image.id), undefined);
});

test('concurrent ingest deduplicates cleanly, removes empty month dir, filters by tag/since, and clamps page', async t => {
  const { storage } = await createStorageFixture(t);
  const shared = makePng(30, 30, 44);
  const results = await Promise.all([
    storage.ingest({ buffer: shared, tags: ['shared', 'alpha'], createdAt: Date.UTC(2025, 0, 15) }),
    storage.ingest({ buffer: shared, tags: ['shared', 'alpha'], createdAt: Date.UTC(2025, 0, 15) }),
    storage.ingest({ buffer: shared, tags: ['shared', 'alpha'], createdAt: Date.UTC(2025, 0, 15) }),
  ]);
  const freshCount = results.filter(r => !r.deduplicated).length;
  assert.equal(freshCount, 1);
  assert.equal(new Set(results.map(r => r.image.id)).size, 1);
  const oldMonthDir = path.dirname(storage.resolveImagePath(results[0].image.relPath));
  assert.equal(fs.existsSync(oldMonthDir), true);

  const recent = await storage.ingest({
    buffer: makeJpeg(40, 40, 55),
    tags: ['shared', 'beta'],
    createdAt: Date.UTC(2026, 11, 20),
  });

  // Tag facets sorted by frequency desc then name
  const all = await storage.list({ page: 99, pageSize: 1 });
  assert.equal(all.page, 2, 'out-of-range page should clamp to last page');
  assert.deepEqual(all.facets.tags, ['shared', 'alpha', 'beta']);

  const byTag = await storage.list({ tag: 'beta' });
  assert.equal(byTag.total, 1);
  assert.equal(byTag.items[0].id, recent.image.id);

  const bySince = await storage.list({ since: Date.UTC(2026, 0, 1) });
  assert.equal(bySince.total, 1);
  assert.equal(bySince.items[0].id, recent.image.id);

  // Removing the only image in 2025-01 cleans up its empty month dir
  await storage.remove([results[0].image.id]);
  assert.equal(fs.existsSync(oldMonthDir), false);
});
