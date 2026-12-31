'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { App } = require('koishi');
const memMod = require('@koishijs/plugin-database-memory');
const MemoryDriver = memMod.default || memMod;
const { extendGalleryModels, SYNC_TABLE } = require('../src/db.cjs');
const { GalleryStorage } = require('../src/storage.cjs');
const { normalizeConfig } = require('../src/config.cjs');
const { compileTargets, sanitizeSegment, extractJsonPath, createHttpRequester } = require('../src/sync/targets.cjs');
const { importLegacyOutboxes } = require('../src/sync/legacy-outbox.cjs');
const { SyncEngine } = require('../src/sync/engine.cjs');
const { makePng, makeJpeg } = require('./helpers/image-fixtures.cjs');

async function setupEnv(t, syncTargets, { request, now = Date.now } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-gallery-sync-'));
  const app = new App();
  app.baseDir = dir;
  app.plugin(MemoryDriver);
  extendGalleryModels(app);
  await app.start();
  t.after(async () => {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const warnings = [];
  const logger = { info: () => {}, warn: msg => warnings.push(msg) };
  const config = normalizeConfig({ dataDir: path.join(dir, 'gallery'), syncTargets }, dir);
  const targets = compileTargets(config.syncTargets, dir, logger);
  const storage = new GalleryStorage({ database: app.database, dataDir: config.dataDir, config, logger, now });
  const engine = new SyncEngine({ database: app.database, storage, targets, logger, request, now });
  t.after(() => engine.close());
  return { dir, app, targets, storage, engine, warnings, logger };
}

test('koishi-gallery supports legacy config + outbox import with anti-leak default scope and persistent 4xx failure', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-gallery-legacy-'));
  const legacyDir = path.join(dir, 'legacy');
  const url = 'https://gallery.invalid/api/koishi/publish';
  const groupId = 'group-42';
  const key = 'koishi_' + 'a'.repeat(64);
  const scopeHash = createHash('sha256').update(JSON.stringify([url, groupId])).digest('hex');
  const outboxDir = path.join(legacyDir, 'gallery-outbox', scopeHash);
  fs.mkdirSync(outboxDir, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, 'gallery-upload.json'), JSON.stringify({ url, groupId, key }));
  // Notice filename has result-12 (beyond old 0..9 regex limit)
  const legacyImg = makePng(32, 24, 99);
  fs.writeFileSync(path.join(outboxDir, 'abcdef012345-result-12.png'), legacyImg);

  const calls = [];
  let responseMode = 'ok';
  const request = async (reqUrl, init) => {
    calls.push({ reqUrl, init });
    if (responseMode === '401') return new Response('', { status: 401 });
    if (responseMode === '500') return new Response('', { status: 500 });
    return Response.json({ url: 'https://gallery.invalid/images/' + 'b'.repeat(64) }, { status: 201 });
  };

  const app = new App();
  app.baseDir = dir;
  app.plugin(MemoryDriver);
  extendGalleryModels(app);
  await app.start();
  t.after(async () => {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const warnings = [];
  const logger = { info: () => {}, warn: msg => warnings.push(msg) };
  const config = normalizeConfig({
    dataDir: path.join(dir, 'gallery'),
    syncTargets: [{ type: 'koishi-gallery', legacyDataDir: 'legacy' }],
  }, dir);
  const targets = compileTargets(config.syncTargets, dir, logger);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].enabled, true);
  assert.deepEqual(targets[0].filter, {
    scope: 'group',
    providers: [],
    platforms: ['qq'],
    channels: [groupId],
    sources: [],
  });

  const storage = new GalleryStorage({ database: app.database, dataDir: config.dataDir, config, logger });
  const engine = new SyncEngine({ database: app.database, storage, targets, logger, request });
  t.after(() => engine.close());

  const imported = await importLegacyOutboxes({ targets, storage, syncEngine: engine, logger });
  assert.equal(imported, 1);
  assert.equal(fs.existsSync(path.join(outboxDir, 'abcdef012345-result-12.png')), false);

  await engine.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].reqUrl, url);
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${key}`);
  assert.equal(calls[0].init.headers['X-Koishi-Group-Id'], groupId);
  assert.equal(calls[0].init.redirect, 'error');

  const afterLegacy = await app.database.get(SYNC_TABLE, {});
  assert.equal(afterLegacy[0].status, 'synced');
  assert.equal(afterLegacy[0].remoteUrl, 'https://gallery.invalid/images/' + 'b'.repeat(64));

  // Direct message & other group are skipped by anti-leak default
  const dm = await storage.ingest({ buffer: makePng(12, 12, 1), platform: 'qq', channelId: groupId, isDirect: true });
  const other = await storage.ingest({ buffer: makePng(12, 12, 2), platform: 'qq', channelId: 'other', isDirect: false });
  assert.equal(await engine.enqueueForImage(dm.image), 0);
  assert.equal(await engine.enqueueForImage(other.image), 0);

  // Matching image with 401 is permanently marked failed (persisted, no retry loop)
  responseMode = '401';
  const bad = await storage.ingest({ buffer: makePng(12, 12, 3), platform: 'qq', channelId: groupId, isDirect: false });
  await engine.enqueueForImage(bad.image, { flush: false });
  await engine.flush();
  const failedRow = (await app.database.get(SYNC_TABLE, { imageId: bad.image.id }))[0];
  assert.equal(failedRow.status, 'failed');
  assert.equal(failedRow.httpStatus, 401);
  const callsAfterFail = calls.length;
  await engine.flush();
  assert.equal(calls.length, callsAfterFail);

  // Ensure secret key never leaked in summary or warnings
  const summary = JSON.stringify(await engine.getTargetsSummary());
  assert.equal(summary.includes(key), false);
  assert.equal(warnings.join(' ').includes(key), false);

  // Retry failed manually succeeds once remote recovers
  responseMode = 'ok';
  await engine.retryRecord(failedRow.id);
  await new Promise(resolve => setImmediate(resolve));
  await engine.flush();
  const retriedRow = (await app.database.get(SYNC_TABLE, { imageId: bad.image.id }))[0];
  assert.equal(retriedRow.status, 'synced');
});

test('koishi-gallery 5xx backs off exponentially and invalid targets degrade without blocking startup', async t => {
  let now = 10000;
  let attempts = 0;
  const env = await setupEnv(t, [
    { type: 'koishi-gallery', url: 'http://insecure.invalid/api/koishi/publish', groupId: 'g1', key: 'bad' },
    { type: 'webhook', url: 'https://hook.invalid/up', allowInsecureHttp: false },
  ], {
    now: () => now,
    request: async () => { attempts += 1; return new Response('', { status: 503 }); },
  });
  assert.equal(env.targets[0].enabled, false);
  assert.match(env.targets[0].configError, /HTTPS/);
  assert.equal(env.targets[1].enabled, true);

  const img = await env.storage.ingest({ buffer: makePng(10, 10, 7) });
  await env.engine.enqueueForImage(img.image, { flush: false });
  await env.engine.flush();
  assert.equal(attempts, 1);
  // Before backoff window expires, flush skips it
  now += 1000;
  await env.engine.flush();
  assert.equal(attempts, 1);
  // After 2 * 2^1 = 4000ms, retry runs
  now += 4000;
  await env.engine.flush();
  assert.equal(attempts, 2);
});

test('webhook supports multipart and binary modes with allowInsecureHttp and nested urlJsonPath', async t => {
  const captured = [];
  const request = async (url, init) => {
    captured.push({ url, init });
    return new Response(JSON.stringify({ data: { url: 'https://cdn.example.com/ok.png' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const env = await setupEnv(t, [
    {
      type: 'webhook',
      id: 'hook-mp',
      name: 'Multipart Hook',
      url: 'http://127.0.0.1:9999/multipart',
      allowInsecureHttp: true,
      bodyFormat: 'multipart',
      authHeader: 'X-Api-Key',
      authValue: 'secret-token-123',
      urlJsonPath: 'data.url',
      providers: ['gemini'],
    },
    {
      type: 'webhook',
      id: 'hook-bin',
      name: 'Binary Hook',
      url: 'https://hook.example.com/binary',
      method: 'PUT',
      bodyFormat: 'binary',
      extraHeaders: { 'X-Custom': 'yes' },
      urlJsonPath: 'data.url',
    },
  ], { request });

  const img = await env.storage.ingest({
    buffer: makeJpeg(50, 40, 5),
    provider: 'gemini',
    source: 'chat',
    platform: 'qq',
    channelId: 'room-9',
    prompt: '中文提示词',
  });
  await env.engine.enqueueForImage(img.image, { flush: false });
  await env.engine.flush();

  assert.equal(captured.length, 2);
  const mp = captured.find(c => c.url.includes('/multipart'));
  assert.equal(mp.init.headers['X-Api-Key'], 'secret-token-123');
  assert.ok(mp.init.body instanceof FormData);
  const meta = JSON.parse(mp.init.body.get('metadata'));
  assert.equal(meta.prompt, '中文提示词');

  const bin = captured.find(c => c.url.includes('/binary'));
  assert.equal(bin.init.method, 'PUT');
  assert.equal(bin.init.headers['Content-Type'], 'image/jpeg');
  assert.equal(bin.init.headers['X-Custom'], 'yes');
  assert.equal(bin.init.headers['X-Gallery-Provider'], 'gemini');

  const rows = await env.app.database.get(SYNC_TABLE, {});
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.status === 'synced' && r.remoteUrl === 'https://cdn.example.com/ok.png'));

  // Filter isolation: chatgpt image goes only to hook-bin
  const img2 = await env.storage.ingest({ buffer: makePng(10, 10, 6), provider: 'chatgpt' });
  const added = await env.engine.enqueueForImage(img2.image, { flush: false });
  assert.equal(added, 1);
  assert.equal(extractJsonPath({ a: { b: 'javascript:alert(1)' } }, 'a.b'), '');
  assert.equal(extractJsonPath({ __proto__: { polluted: 'https://evil.com' } }, '__proto__.polluted'), '');
});

test('local-dir exports files with sanitized layout and optional metadata sidecar', async t => {
  const env = await setupEnv(t, [
    {
      type: 'local-dir',
      id: 'nas-date',
      dir: 'exports-date',
      layout: 'date-channel',
      writeMetadata: true,
    },
    {
      type: 'local-dir',
      id: 'nas-flat',
      dir: 'exports-flat',
      layout: 'flat',
    },
  ]);

  const img = await env.storage.ingest({
    buffer: makePng(20, 20, 8),
    platform: 'qq/../evil',
    channelId: 'group:123',
    isDirect: false,
    prompt: 'landscape',
    createdAt: Date.UTC(2026, 11, 31, 10, 0, 0),
  });
  await env.engine.enqueueForImage(img.image, { flush: false });
  await env.engine.flush();

  const expectedDateFile = path.join(
    env.dir,
    'exports-date',
    '2026-12-31',
    sanitizeSegment('qq/../evil'),
    sanitizeSegment('group:123'),
    `${img.image.id}.png`,
  );
  assert.equal(fs.existsSync(expectedDateFile), true);
  assert.equal(fs.existsSync(`${expectedDateFile}.json`), true);
  const meta = JSON.parse(fs.readFileSync(`${expectedDateFile}.json`, 'utf8'));
  assert.equal(meta.prompt, 'landscape');

  const expectedFlatFile = path.join(env.dir, 'exports-flat', `${img.image.id}.png`);
  assert.equal(fs.existsSync(expectedFlatFile), true);
});

test('koishi-gallery surfaces invalid JSON on 201, honors Retry-After on 429, and exposes filterSummary', async t => {
  let now = 100000;
  let mode = 'bad-json';
  const key = 'koishi_' + 'c'.repeat(64);
  const env = await setupEnv(t, [
    {
      type: 'koishi-gallery',
      url: 'https://gallery.invalid/api/koishi/publish',
      groupId: 'group-99',
      key,
    },
  ], {
    now: () => now,
    request: async () => {
      if (mode === 'bad-json') {
        return new Response('<html>oops</html>', { status: 201, headers: { 'Content-Type': 'text/html' } });
      }
      if (mode === '429') {
        return new Response('', { status: 429, headers: { 'Retry-After': '45' } });
      }
      return Response.json({ url: 'https://gallery.invalid/images/' + 'd'.repeat(64) }, { status: 201 });
    },
  });

  const summary = await env.engine.getTargetsSummary();
  assert.match(summary[0].filterSummary, /仅群聊/);
  assert.match(summary[0].filterSummary, /group-99/);

  const img = await env.storage.ingest({
    buffer: makePng(16, 16, 77),
    platform: 'qq',
    channelId: 'group-99',
    isDirect: false,
  });
  await env.engine.enqueueForImage(img.image, { flush: false });

  await env.engine.flush();
  let row = (await env.app.database.get(SYNC_TABLE, { imageId: img.image.id }))[0];
  assert.equal(row.status, 'pending');
  assert.match(row.lastError, /JSON/);

  // 429 Retry-After: 45s overrides smaller exponential backoff (2 * 2^2 = 8s)
  mode = '429';
  now = row.nextRetryAt;
  await env.engine.flush();
  row = (await env.app.database.get(SYNC_TABLE, { imageId: img.image.id }))[0];
  assert.equal(row.httpStatus, 429);
  assert.equal(row.nextRetryAt, now + 45 * 1000);
});

test('createHttpRequester reuses Koishi ctx.http hooks and falls back to fetch when absent', async t => {
  const { HTTP } = require('koishi');
  const http = require('node:http');
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      seen.push({
        method: req.method,
        url: req.url,
        custom: req.headers['x-koishi-hook'],
        bodyLen: Buffer.concat(chunks).length,
      });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ url: 'https://cdn.example.com/ok.png' }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(() => new Promise(resolve => server.close(resolve)));

  const app = new App();
  app.plugin(HTTP);
  let hookCalled = false;
  app.on('http/fetch-init', (_url, init) => {
    hookCalled = true;
    init.headers.set('x-koishi-hook', 'applied');
  });
  await app.start();
  t.after(() => app.stop());

  const requester = createHttpRequester(() => app.get('http'));
  const res = await requester(`http://127.0.0.1:${port}/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: makePng(8, 8, 1),
  });
  assert.equal(res.status, 201);
  assert.equal(hookCalled, true);
  assert.deepEqual(await res.json(), { url: 'https://cdn.example.com/ok.png' });
  assert.equal(seen[0].custom, 'applied');
  assert.ok(seen[0].bodyLen > 0);

  // Fallback to native fetch when ctx.http is unavailable
  const fallback = createHttpRequester(() => undefined);
  const res2 = await fallback(`http://127.0.0.1:${port}/fallback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: makePng(8, 8, 2),
  });
  assert.equal(res2.status, 201);
  assert.equal(seen[1].url, '/fallback');
});

test('compileTargets reads collapsed advanced target fields and preserves anti-leak default on empty scope', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-gallery-adv-'));
  try {
    const legacyDir = path.join(dir, 'legacy');
    fs.mkdirSync(legacyDir, { recursive: true });
    const url = 'https://gallery.invalid/api/koishi/publish';
    const key = 'koishi_' + 'e'.repeat(64);
    fs.writeFileSync(path.join(legacyDir, 'gallery-upload.json'), JSON.stringify({ url, groupId: 'group-77', key }));

    const targets = compileTargets([
      {
        type: 'koishi-gallery',
        advanced: { name: '群画廊', scope: '', legacyDataDir: 'legacy' },
      },
      {
        type: 'webhook',
        url: 'http://127.0.0.1:8080/hook',
        authValue: 'Bearer tok',
        bodyFormat: 'binary',
        advanced: {
          name: '内网 Hook',
          method: 'PUT',
          authHeader: 'X-Auth',
          urlJsonPath: 'data.link',
          allowInsecureHttp: true,
          extraHeaders: { 'X-Env': 'dev' },
          providers: ['gemini'],
        },
      },
      {
        type: 'local-dir',
        dir: 'out',
        advanced: { name: 'NAS', id: 'nas-custom', scope: 'direct' },
      },
    ], dir);

    assert.equal(targets[0].enabled, true);
    assert.equal(targets[0].name, '群画廊');
    assert.deepEqual(targets[0].filter, {
      scope: 'group',
      providers: [],
      platforms: ['qq'],
      channels: ['group-77'],
      sources: [],
    });

    assert.equal(targets[1].enabled, true);
    assert.equal(targets[1].name, '内网 Hook');
    assert.equal(targets[1].method, 'PUT');
    assert.equal(targets[1].authHeader, 'X-Auth');
    assert.equal(targets[1].urlJsonPath, 'data.link');
    assert.equal(targets[1].allowInsecureHttp, true);
    assert.deepEqual(targets[1].extraHeaders, { 'X-Env': 'dev' });
    assert.deepEqual(targets[1].filter.providers, ['gemini']);

    assert.equal(targets[2].id, 'nas-custom');
    assert.equal(targets[2].name, 'NAS');
    assert.equal(targets[2].filter.scope, 'direct');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
