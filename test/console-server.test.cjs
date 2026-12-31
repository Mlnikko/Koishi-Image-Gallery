'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { App } = require('koishi');
const memMod = require('@koishijs/plugin-database-memory');
const MemoryDriver = memMod.default || memMod;
const srvMod = require('@koishijs/plugin-server');
const Server = srvMod.default || srvMod;
const { extendGalleryModels } = require('../src/db.cjs');
const { GalleryStorage } = require('../src/storage.cjs');
const { normalizeConfig } = require('../src/config.cjs');
const { compileTargets } = require('../src/sync/targets.cjs');
const { SyncEngine } = require('../src/sync/engine.cjs');
const { registerConsole, createMediaSigner } = require('../src/console.cjs');
const { makePng } = require('./helpers/image-fixtures.cjs');

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(err => (err ? reject(err) : resolve(addr.port)));
    });
  });
}

test('signed media route enforces HMAC and expiration, supports download, and Console RPC enforces authority', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-gallery-console-'));
  const port = await getFreePort();
  let now = Date.now();
  const app = new App();
  app.baseDir = dir;
  app.plugin(MemoryDriver);
  const serverFork = app.plugin(Server, { host: '127.0.0.1', port, maxPort: port + 20 });
  extendGalleryModels(app);

  const listeners = new Map();
  const entries = [];
  const broadcasts = [];
  const mockConsole = {
    listeners: {},
    addEntry: file => entries.push(file),
    addListener(name, callback, options) {
      this.listeners[name] = { callback, ...options };
      listeners.set(name, { callback, options });
    },
    broadcast: (event, body, options) => {
      broadcasts.push({ event, body, options });
      return Promise.resolve();
    },
  };
  app.provide('console', mockConsole);

  await app.start();
  for (let i = 0; i < 50 && !app.server.port; i++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.ok(app.server.port > 0, 'test HTTP server did not start listening');
  const secretKey = 'koishi_' + 'f'.repeat(64);
  const webhookSecret = 'Bearer super-secret-webhook-token';
  const config = normalizeConfig({
    dataDir: path.join(dir, 'gallery'),
    console: { authority: 4, tokenTtlSec: 120 },
    syncTargets: [
      {
        type: 'koishi-gallery',
        id: 'kg-secret',
        url: 'https://gallery.invalid/api/koishi/publish',
        groupId: 'group-1',
        key: secretKey,
      },
      {
        type: 'webhook',
        id: 'wh-secret',
        url: 'https://hook.invalid/upload',
        authHeader: 'Authorization',
        authValue: webhookSecret,
      },
    ],
  }, dir);
  const targets = compileTargets(config.syncTargets, dir);
  const storage = new GalleryStorage({ database: app.database, dataDir: config.dataDir, config, now: () => now });
  const engine = new SyncEngine({
    database: app.database,
    storage,
    targets,
    request: async () => new Response(JSON.stringify({ url: 'https://gallery.invalid/images/' + 'a'.repeat(64) }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    }),
    now: () => now,
  });
  const handle = registerConsole(app, {
    storage,
    syncEngine: engine,
    config,
    ensureReady: async () => {},
    packageRoot: path.resolve(__dirname, '..'),
    baseDir: dir,
    now: () => now,
  });

  t.after(async () => {
    const httpServer = app.server?._http;
    const wsServer = app.server?._ws;
    handle.dispose();
    engine.close();
    httpServer?.closeAllConnections?.();
    await serverFork.dispose();
    wsServer?.close();
    httpServer?.close?.();
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  assert.equal(entries.length, 1);
  assert.ok(entries[0].endsWith('client'));
  for (const [, meta] of listeners) {
    assert.equal(meta.options.authority, 4);
  }

  const png = makePng(64, 48, 3);
  const { image } = await storage.ingest({ buffer: png, provider: 'chatgpt', prompt: 'hello' });

  const list = await listeners.get('image-gallery/list').callback({});
  assert.equal(list.mediaMode, 'server');
  assert.equal(list.total, 1);
  assert.ok(list.items[0].mediaUrl.startsWith(`/image-gallery/media/${image.id}?exp=`));

  const baseUrl = `http://127.0.0.1:${app.server.port}`;
  const okRes = await fetch(baseUrl + list.items[0].mediaUrl);
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('content-type'), 'image/png');
  assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
  assert.match(okRes.headers.get('cache-control'), /immutable/);
  const etag = okRes.headers.get('etag');
  assert.ok(etag && etag.includes(image.sha256));
  assert.match(okRes.headers.get('content-disposition'), /^inline;/);
  assert.deepEqual(Buffer.from(await okRes.arrayBuffer()), png);

  // ETag conditional request -> 304 Not Modified
  const notModifiedRes = await fetch(baseUrl + list.items[0].mediaUrl, {
    headers: { 'If-None-Match': etag },
  });
  assert.equal(notModifiedRes.status, 304);

  // Bucketed URL stability within same window
  const resigned = await listeners.get('image-gallery/media-url').callback({ id: image.id });
  assert.equal(resigned.mediaUrl, list.items[0].mediaUrl);
  assert.equal(resigned.downloadUrl, list.items[0].downloadUrl);

  // Console upload & deduplicate & prune
  const upload1 = await listeners.get('image-gallery/upload').callback({
    base64: `data:image/png;base64,${makePng(24, 24, 88).toString('base64')}`,
    caption: 'uploaded from console',
    tags: ['manual'],
  });
  assert.equal(upload1.deduplicated, false);
  assert.equal(upload1.image.source, 'console-upload');
  assert.ok(upload1.mediaUrl.startsWith(`/image-gallery/media/${upload1.image.id}?exp=`));

  const uploadDup = await listeners.get('image-gallery/upload').callback({
    base64: makePng(24, 24, 88).toString('base64'),
  });
  assert.equal(uploadDup.deduplicated, true);
  assert.equal(uploadDup.image.id, upload1.image.id);

  const pruneRes = await listeners.get('image-gallery/prune').callback();
  assert.equal(pruneRes.deletedCount, 0);
  assert.equal(pruneRes.stats.totalImages, 2);

  await listeners.get('image-gallery/delete').callback({ ids: [upload1.image.id] });

  const dlRes = await fetch(baseUrl + list.items[0].downloadUrl);
  assert.equal(dlRes.status, 200);
  assert.match(dlRes.headers.get('content-disposition'), /^attachment;/);

  // Tampered signature -> 403
  const tamperedRes = await fetch(baseUrl + list.items[0].mediaUrl + 'x');
  assert.equal(tamperedRes.status, 403);

  // Expired signature -> 403 (fixed 600s TTL bucketed to 300s windows)
  now += 700 * 1000;
  const expiredRes = await fetch(baseUrl + list.items[0].mediaUrl);
  assert.equal(expiredRes.status, 403);

  // Valid signature for non-existent id -> 404
  const missingUrl = handle.signer.signMediaUrl('does-not-exist');
  const missingRes = await fetch(baseUrl + missingUrl);
  assert.equal(missingRes.status, 404);

  // RPC image-data fallback
  const data = await listeners.get('image-gallery/image-data').callback({ id: image.id });
  assert.deepEqual(Buffer.from(data.base64, 'base64'), png);

  // Secret redaction check on list/stats and sync-action verification
  const listJson = JSON.stringify(list);
  assert.equal(listJson.includes(secretKey), false);
  assert.equal(listJson.includes(webhookSecret), false);
  assert.equal(listJson.includes('super-secret-webhook-token'), false);

  const statsRes = await listeners.get('image-gallery/stats').callback();
  const statsJson = JSON.stringify(statsRes);
  assert.equal(statsRes.stats.totalImages, 1);
  assert.equal(statsRes.syncTargets.length, 2);
  assert.equal(statsJson.includes(secretKey), false);
  assert.equal(statsJson.includes(webhookSecret), false);

  const syncImagesRes = await listeners.get('image-gallery/sync-action').callback({
    action: 'sync-images',
    imageIds: [image.id],
    targetId: 'kg-secret',
  });
  assert.equal(syncImagesRes.count, 1);

  const flushRes = await listeners.get('image-gallery/sync-action').callback({ action: 'flush' });
  assert.equal(flushRes.ok, true);
  assert.equal(JSON.stringify(flushRes).includes(secretKey), false);

  // RPC update & delete
  const updated = await listeners.get('image-gallery/update').callback({ id: image.id, favorite: true, tags: ['good'] });
  assert.equal(updated.favorite, true);
  assert.deepEqual(updated.tags, ['good']);

  const deleted = await listeners.get('image-gallery/delete').callback({ ids: [image.id] });
  assert.equal(deleted.deletedCount, 1);

  // Media signer standalone check (bucketed stability + verification)
  const signer = createMediaSigner({ tokenTtlSec: 120, secret: Buffer.alloc(32, 7), now: () => 100000 });
  const firstSigned = signer.signMediaUrl('img1');
  const secondSigned = signer.signMediaUrl('img1');
  assert.equal(firstSigned, secondSigned);
  const signed = new URL('http://localhost' + firstSigned);
  assert.equal(signer.verify('img1', signed.searchParams.get('exp'), signed.searchParams.get('sig')), true);
  assert.equal(signer.verify('img2', signed.searchParams.get('exp'), signed.searchParams.get('sig')), false);
});
