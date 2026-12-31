'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');

const MEDIA_ROUTE_PREFIX = '/image-gallery/media/';

function consoleEntry(packageRoot, baseDir) {
  const installed = path.join(baseDir, 'node_modules', 'koishi-plugin-image-gallery');
  try {
    if (fs.realpathSync(installed) === fs.realpathSync(packageRoot)) {
      return path.join(installed, 'client');
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return path.join(packageRoot, 'client');
}

function addConsoleListener(scope, name, callback, options) {
  const consoleService = scope.console;
  const dispose = consoleService.addListener(name, callback, options);
  if (typeof dispose === 'function') {
    scope.on?.('dispose', dispose);
    return;
  }
  // Console 5.30 stores listeners without returning a disposer. Never delete a replacement.
  const listeners = consoleService.listeners;
  const registered = listeners?.[name];
  if (registered) {
    scope.on?.('dispose', () => {
      if (listeners[name] === registered) delete listeners[name];
    });
  }
}

function createMediaSigner({ tokenTtlSec = 600, secret = randomBytes(32), now = Date.now } = {}) {
  const ttlSec = Math.max(60, Number(tokenTtlSec) || 600);
  const bucketSec = Math.max(60, Math.floor(ttlSec / 2));

  function computeSig(imageId, exp) {
    return createHmac('sha256', secret).update(`${imageId}:${exp}`).digest('base64url');
  }

  function signMediaUrl(imageId, { download = false } = {}) {
    const nowSec = Math.floor(now() / 1000);
    // Bucket expiration so URLs remain stable within a window and hit browser cache.
    const exp = Math.ceil((nowSec + bucketSec) / bucketSec) * bucketSec;
    const sig = computeSig(imageId, exp);
    const base = `${MEDIA_ROUTE_PREFIX}${encodeURIComponent(imageId)}?exp=${exp}&sig=${encodeURIComponent(sig)}`;
    return download ? `${base}&download=1` : base;
  }

  function verify(imageId, expRaw, sigRaw) {
    if (typeof imageId !== 'string' || !imageId || typeof sigRaw !== 'string' || !sigRaw) return false;
    const exp = Number(expRaw);
    if (!Number.isSafeInteger(exp) || exp <= Math.floor(now() / 1000)) return false;
    const expected = Buffer.from(computeSig(imageId, exp), 'utf8');
    const actual = Buffer.from(sigRaw, 'utf8');
    if (expected.length !== actual.length) return false;
    return timingSafeEqual(expected, actual);
  }

  return { signMediaUrl, verify };
}

function safeDownloadFilename(image) {
  const ext = (image.ext || 'png').replace(/[^a-z0-9]/gi, '') || 'png';
  const id = (image.id || 'image').replace(/[^a-z0-9_-]/gi, '') || 'image';
  return `image-gallery-${id}.${ext}`;
}

function disposeHandle(handle) {
  if (typeof handle === 'function') handle();
  else if (typeof handle?.dispose === 'function') handle.dispose();
}

function registerConsole(ctx, {
  storage,
  syncEngine,
  config,
  ensureReady,
  packageRoot = path.join(__dirname, '..'),
  baseDir = ctx.baseDir || process.cwd(),
  now = Date.now,
}) {
  const signer = createMediaSigner({ tokenTtlSec: config.console.tokenTtlSec, now });
  const authority = config.console.authority;
  let serverActive = false;
  let notifyUpdate = () => {};

  const serverDispose = ctx.inject?.(['server'], scope => {
    const server = scope.server;
    if (typeof server?.get !== 'function') return;
    serverActive = true;
    scope.on?.('dispose', () => { serverActive = false; });

    server.get('/image-gallery/media/:id', async koaCtx => {
      const imageId = String(koaCtx.params?.id || '');
      const exp = koaCtx.query?.exp;
      const sig = koaCtx.query?.sig;
      if (!signer.verify(imageId, exp, typeof sig === 'string' ? sig : '')) {
        koaCtx.status = 403;
        koaCtx.body = 'Forbidden';
        return;
      }
      await ensureReady();
      const image = await storage.get(imageId);
      if (!image) {
        koaCtx.status = 404;
        koaCtx.body = 'Not Found';
        return;
      }
      const etag = image.sha256 ? `"${image.sha256}"` : '';
      const ifNoneMatch = koaCtx.headers?.['if-none-match'];
      if (etag && typeof ifNoneMatch === 'string') {
        const matched = ifNoneMatch.split(',').some(part => part.trim().replace(/^W\//i, '') === etag);
        if (matched) {
          koaCtx.status = 304;
          koaCtx.set('ETag', etag);
          koaCtx.set('Cache-Control', 'private, max-age=300, immutable');
          koaCtx.set('X-Content-Type-Options', 'nosniff');
          return;
        }
      }
      let opened;
      try {
        opened = storage.createReadStream(image);
      } catch {
        koaCtx.status = 404;
        koaCtx.body = 'Not Found';
        return;
      }
      const filename = safeDownloadFilename(image);
      const isDownload = koaCtx.query?.download === '1' || koaCtx.query?.download === 'true';
      koaCtx.status = 200;
      koaCtx.set('Content-Type', image.mime || 'image/png');
      koaCtx.set('Content-Length', String(opened.size));
      if (etag) koaCtx.set('ETag', etag);
      koaCtx.set('Cache-Control', 'private, max-age=300, immutable');
      koaCtx.set('X-Content-Type-Options', 'nosniff');
      koaCtx.set('Content-Disposition', `${isDownload ? 'attachment' : 'inline'}; filename="${filename}"`);
      koaCtx.body = opened.stream;
    });
  });

  const consoleDispose = ctx.inject?.(['console'], scope => {
    const consoleService = scope.console;
    let active = true;
    let revision = 0;
    let pushTimer;

    const broadcast = body => {
      try {
        Promise.resolve(consoleService.broadcast?.('data', body, { authority })).catch(() => {});
      } catch {}
    };

    const scheduleNotify = () => {
      if (!active || pushTimer) return;
      pushTimer = setTimeout(() => {
        pushTimer = undefined;
        if (!active) return;
        revision += 1;
        broadcast({ key: 'image-gallery', value: { revision, updatedAt: now() } });
      }, 200);
      pushTimer.unref?.();
    };

    scope.effect?.(() => {
      notifyUpdate = scheduleNotify;
      return () => {
        active = false;
        if (pushTimer) {
          clearTimeout(pushTimer);
          pushTimer = undefined;
        }
        if (notifyUpdate === scheduleNotify) notifyUpdate = () => {};
        broadcast({ key: 'image-gallery', value: null });
      };
    });

    consoleService.addEntry(consoleEntry(packageRoot, baseDir));
    const access = { authority };

    addConsoleListener(scope, 'image-gallery/list', async (query = {}) => {
      await ensureReady();
      const result = await storage.list({
        ...query,
        pageSize: query?.pageSize || config.console.pageSize,
      });
      const mediaMode = serverActive ? 'server' : 'rpc';
      const items = result.items.map(item => ({
        ...item,
        mediaUrl: mediaMode === 'server' ? signer.signMediaUrl(item.id) : '',
        downloadUrl: mediaMode === 'server' ? signer.signMediaUrl(item.id, { download: true }) : '',
      }));
      return {
        ...result,
        items,
        mediaMode,
        retentionConfigured: Boolean(config.retentionDays > 0 || config.maxStorageMb > 0),
        syncTargets: await syncEngine.getTargetsSummary(),
      };
    }, access);

    addConsoleListener(scope, 'image-gallery/media-url', async payload => {
      await ensureReady();
      const id = typeof payload === 'string' ? payload : payload?.id;
      if (typeof id !== 'string' || !id) throw new Error('图片编号无效');
      const image = await storage.get(id);
      if (!image) throw new Error('图片不存在或已被删除');
      return {
        id: image.id,
        mediaUrl: serverActive ? signer.signMediaUrl(image.id) : '',
        downloadUrl: serverActive ? signer.signMediaUrl(image.id, { download: true }) : '',
      };
    }, access);

    addConsoleListener(scope, 'image-gallery/upload', async payload => {
      await ensureReady();
      const rawBase64 = typeof payload?.base64 === 'string' ? payload.base64.trim() : '';
      if (!rawBase64) throw new Error('图片内容不能为空');
      const cleanBase64 = rawBase64.replace(/^data:[^;,]+;base64,/i, '').replace(/\s+/g, '');
      const maxBytes = config.maxImageBytes || 20 * 1024 * 1024;
      if (Math.ceil(cleanBase64.length * 3 / 4) > maxBytes + 4) {
        throw new Error(`图片体积超过上限（${Math.round(maxBytes / 1024 / 1024)} MB）`);
      }
      const buffer = Buffer.from(cleanBase64, 'base64');
      if (!buffer.length) throw new Error('图片 base64 内容无效');
      const result = await storage.ingest({
        buffer,
        source: 'console-upload',
        provider: 'manual',
        platform: 'console',
        isDirect: true,
        caption: typeof payload?.caption === 'string' ? payload.caption : '',
        tags: Array.isArray(payload?.tags) ? payload.tags : [],
      });
      if (payload?.sync === true) {
        await syncEngine.enqueueForImage(result.image);
      }
      if (!result.deduplicated) notifyUpdate();
      return {
        image: result.image,
        deduplicated: result.deduplicated,
        mediaUrl: serverActive ? signer.signMediaUrl(result.image.id) : '',
        downloadUrl: serverActive ? signer.signMediaUrl(result.image.id, { download: true }) : '',
      };
    }, access);

    addConsoleListener(scope, 'image-gallery/prune', async () => {
      await ensureReady();
      const result = await storage.prune();
      if (result.deletedCount > 0) notifyUpdate();
      return {
        ...result,
        stats: await storage.stats(),
      };
    }, access);

    addConsoleListener(scope, 'image-gallery/image-data', async payload => {
      await ensureReady();
      const id = typeof payload === 'string' ? payload : payload?.id;
      if (typeof id !== 'string' || !id) throw new Error('图片编号无效');
      const image = await storage.get(id);
      if (!image) throw new Error('图片不存在或已被删除');
      const bytes = storage.readFileBytes(image);
      return {
        id: image.id,
        mime: image.mime,
        filename: safeDownloadFilename(image),
        base64: bytes.toString('base64'),
      };
    }, access);

    addConsoleListener(scope, 'image-gallery/update', async payload => {
      await ensureReady();
      const id = payload?.id;
      if (typeof id !== 'string' || !id) throw new Error('图片编号无效');
      const updated = await storage.update(id, {
        ...(typeof payload.favorite === 'boolean' ? { favorite: payload.favorite } : {}),
        ...(Array.isArray(payload.tags) ? { tags: payload.tags } : {}),
        ...(typeof payload.caption === 'string' ? { caption: payload.caption } : {}),
      });
      if (!updated) throw new Error('图片不存在或已被删除');
      notifyUpdate();
      return updated;
    }, access);

    addConsoleListener(scope, 'image-gallery/delete', async payload => {
      await ensureReady();
      const ids = Array.isArray(payload?.ids) ? payload.ids : (typeof payload?.id === 'string' ? [payload.id] : []);
      const result = await storage.remove(ids);
      if (result.deletedCount > 0) notifyUpdate();
      return result;
    }, access);

    addConsoleListener(scope, 'image-gallery/sync-action', async payload => {
      await ensureReady();
      const action = payload?.action;
      if (action === 'retry') {
        const ok = await syncEngine.retryRecord(payload?.syncId);
        return { ok, targets: await syncEngine.getTargetsSummary() };
      }
      if (action === 'ignore') {
        const ok = await syncEngine.ignoreRecord(payload?.syncId);
        return { ok, targets: await syncEngine.getTargetsSummary() };
      }
      if (action === 'retry-all-failed') {
        const count = await syncEngine.retryAllFailed(payload?.targetId || undefined);
        return { count, targets: await syncEngine.getTargetsSummary() };
      }
      if (action === 'sync-images') {
        const count = await syncEngine.enqueueImages(payload?.imageIds, payload?.targetId || undefined);
        return { count, targets: await syncEngine.getTargetsSummary() };
      }
      if (action === 'flush') {
        await syncEngine.flush();
        return { ok: true, targets: await syncEngine.getTargetsSummary() };
      }
      throw new Error('不支持的同步操作');
    }, access);

    addConsoleListener(scope, 'image-gallery/stats', async () => {
      await ensureReady();
      return {
        stats: await storage.stats(),
        syncTargets: await syncEngine.getTargetsSummary(),
      };
    }, access);
  });

  return {
    signer,
    notifyChange: () => notifyUpdate(),
    isServerActive: () => serverActive,
    dispose() {
      disposeHandle(serverDispose);
      disposeHandle(consoleDispose);
    },
  };
}

module.exports = {
  MEDIA_ROUTE_PREFIX,
  createMediaSigner,
  registerConsole,
  consoleEntry,
  safeDownloadFilename,
};
