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
  const serverFork = app.plugin(Server, { host: '127.0.0.1', port, maxPort: Math.min(65535, port + 20) });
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

function parseStoreZip(buf) {
  const entries = [];
  let offset = 0;
  while (offset + 4 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const crc = buf.readUInt32LE(offset + 14);
    const compSize = buf.readUInt32LE(offset + 18);
    const uncompSize = buf.readUInt32LE(offset + 22);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = buf.subarray(dataStart, dataStart + compSize);
    entries.push({ name, method, crc, compSize, uncompSize, data });
    offset = dataStart + compSize;
  }
  const cdStart = offset;
  let cdCount = 0;
  while (offset + 4 <= buf.length && buf.readUInt32LE(offset) === 0x02014b50) {
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    cdCount += 1;
    offset += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(buf.readUInt32LE(offset), 0x06054b50);
  assert.equal(buf.readUInt16LE(offset + 10), cdCount);
  assert.equal(buf.readUInt32LE(offset + 16), cdStart);
  return entries;
}

test('export module builds valid STORE ZIPs, safely resolves export roots, and console export RPCs work with server and RPC fallback', async t => {
  const { crc32, buildStoreZip, resolveExportRoot, exportImagesToLocal } = require('../src/export.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-gallery-export-'));
  const fakeHome = path.join(dir, 'home');
  fs.mkdirSync(path.join(fakeHome, 'Downloads'), { recursive: true });
  const dataDir = path.join(dir, 'gallery');

  const sampleA = makePng(20, 12, 11);
  const sampleB = makePng(24, 16, 22);
  const zipBuf = buildStoreZip([
    { name: '../../evil/a.png', data: sampleA },
    { name: 'a.png', data: sampleB },
  ], { now: () => Date.UTC(2026, 11, 31, 12, 0, 0) });
  const parsed = parseStoreZip(zipBuf);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, 'a.png');
  assert.equal(parsed[1].name, 'a-2.png');
  assert.equal(parsed[0].method, 0);
  assert.equal(parsed[0].crc, crc32(sampleA));
  assert.deepEqual(parsed[0].data, sampleA);
  assert.deepEqual(parsed[1].data, sampleB);

  // resolveExportRoot supports custom exportDir (including ~) and otherwise only allows downloads or data dir
  assert.deepEqual(resolveExportRoot({ dataDir, exportDir: '~/CustomGallery', destination: 'downloads', homeDir: fakeHome }), {
    root: path.join(fakeHome, 'CustomGallery'),
    mode: 'custom',
  });
  assert.deepEqual(resolveExportRoot({ dataDir, destination: 'downloads', homeDir: fakeHome }), {
    root: path.join(fakeHome, 'Downloads', 'koishi-image-gallery'),
    mode: 'downloads',
  });
  assert.deepEqual(resolveExportRoot({ dataDir, destination: '/etc/passwd', homeDir: fakeHome }), {
    root: path.join(dataDir, 'exports'),
    mode: 'data',
  });

  // Server + Console RPC integration
  const port = await getFreePort();
  const app = new App();
  app.baseDir = dir;
  app.plugin(MemoryDriver);
  const serverFork = app.plugin(Server, { host: '127.0.0.1', port, maxPort: Math.min(65535, port + 20) });
  extendGalleryModels(app);

  const listeners = new Map();
  app.provide('console', {
    listeners: {},
    addEntry: () => {},
    addListener(name, callback, options) {
      this.listeners[name] = { callback, ...options };
      listeners.set(name, { callback, options });
    },
    broadcast: () => Promise.resolve(),
  });
  await app.start();
  for (let i = 0; i < 50 && !app.server.port; i++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const config = normalizeConfig({ dataDir }, dir);
  const storage = new GalleryStorage({ database: app.database, dataDir: config.dataDir, config });
  const engine = new SyncEngine({ database: app.database, storage, targets: [] });
  const handle = registerConsole(app, {
    storage,
    syncEngine: engine,
    config,
    ensureReady: async () => {},
    packageRoot: path.resolve(__dirname, '..'),
    baseDir: dir,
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

  const img1 = (await storage.ingest({ buffer: sampleA, provider: 'chatgpt', tags: ['pick'] })).image;
  const img2 = (await storage.ingest({ buffer: sampleB, provider: 'gemini', tags: ['skip'] })).image;

  // exportImagesToLocal single & batch into fakeHome Downloads
  const singleRes = exportImagesToLocal({ images: [img1], storage, dataDir, destination: 'downloads', single: true, homeDir: fakeHome });
  assert.equal(singleRes.exportedCount, 1);
  assert.equal(singleRes.destinationMode, 'downloads');
  assert.ok(fs.existsSync(singleRes.filePath));
  assert.deepEqual(fs.readFileSync(singleRes.filePath), sampleA);

  const batchRes = exportImagesToLocal({ images: [img1, img2], storage, dataDir, destination: 'downloads', homeDir: fakeHome });
  assert.equal(batchRes.exportedCount, 2);
  assert.equal(batchRes.filePath, '');
  assert.equal(fs.readdirSync(batchRes.exportDir).length, 2);

  // RPC export-local by filter (uses destination: 'data' so host Downloads stays clean)
  const rpcLocal = await listeners.get('image-gallery/export-local').callback({
    filter: { tag: 'pick' },
    destination: 'data',
  });
  assert.equal(rpcLocal.exportedCount, 1);
  assert.equal(rpcLocal.destinationMode, 'data');
  assert.ok(rpcLocal.exportDir.startsWith(path.join(dataDir, 'exports') + path.sep));

  // RPC export-local single by id
  const rpcSingle = await listeners.get('image-gallery/export-local').callback({
    ids: [img2.id],
    destination: 'data',
    single: true,
  });
  assert.equal(rpcSingle.exportedCount, 1);
  assert.ok(rpcSingle.filePath && fs.existsSync(rpcSingle.filePath));

  // RPC export-local respects configured advanced.exportDir (and ignores client destination when custom path is set)
  const customDir = path.join(dir, 'custom-exports');
  const prevExportDir = config.exportDir;
  config.exportDir = customDir;
  try {
    const rpcCustom = await listeners.get('image-gallery/export-local').callback({
      ids: [img1.id],
      destination: 'downloads',
      single: true,
    });
    assert.equal(rpcCustom.destinationMode, 'custom');
    assert.equal(rpcCustom.exportDir, customDir);
    assert.ok(rpcCustom.filePath.startsWith(customDir + path.sep));
    assert.deepEqual(fs.readFileSync(rpcCustom.filePath), sampleA);
  } finally {
    config.exportDir = prevExportDir;
  }

  // RPC export-zip (server URL ticket mode)
  const zipMeta = await listeners.get('image-gallery/export-zip').callback({ ids: [img1.id, img2.id] });
  assert.equal(zipMeta.mode, 'url');
  assert.equal(zipMeta.count, 2);
  const baseUrl = `http://127.0.0.1:${app.server.port}`;
  const zipRes = await fetch(baseUrl + zipMeta.downloadUrl);
  assert.equal(zipRes.status, 200);
  assert.equal(zipRes.headers.get('content-type'), 'application/zip');
  assert.match(zipRes.headers.get('content-disposition'), /^attachment;/);
  const downloadedEntries = parseStoreZip(Buffer.from(await zipRes.arrayBuffer()));
  assert.equal(downloadedEntries.length, 2);

  // Invalid ZIP ticket -> 403
  const badTicketRes = await fetch(`${baseUrl}/image-gallery/export/invalid-token`);
  assert.equal(badTicketRes.status, 403);

  // RPC export-zip fallback (no server injected -> base64 mode)
  const noSrvApp = new App();
  noSrvApp.baseDir = dir;
  const noSrvListeners = new Map();
  noSrvApp.provide('console', {
    listeners: {},
    addEntry: () => {},
    addListener(name, callback, options) {
      this.listeners[name] = { callback, ...options };
      noSrvListeners.set(name, { callback, options });
    },
    broadcast: () => Promise.resolve(),
  });
  const noSrvHandle = registerConsole(noSrvApp, {
    storage,
    syncEngine: engine,
    config,
    ensureReady: async () => {},
    packageRoot: path.resolve(__dirname, '..'),
    baseDir: dir,
  });
  t.after(() => noSrvHandle.dispose());
  const base64Zip = await noSrvListeners.get('image-gallery/export-zip').callback({ filter: { provider: 'chatgpt' } });
  assert.equal(base64Zip.mode, 'base64');
  assert.equal(base64Zip.count, 1);
  const base64Entries = parseStoreZip(Buffer.from(base64Zip.base64, 'base64'));
  assert.equal(base64Entries.length, 1);
  assert.deepEqual(base64Entries[0].data, sampleA);
});
