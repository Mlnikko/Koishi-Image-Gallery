'use strict';
const { Config, normalizeConfig } = require('./src/config.cjs');
const { extendGalleryModels } = require('./src/db.cjs');
const { GalleryStorage } = require('./src/storage.cjs');
const { compileTargets, createHttpRequester } = require('./src/sync/targets.cjs');
const { SyncEngine } = require('./src/sync/engine.cjs');
const { importLegacyOutboxes } = require('./src/sync/legacy-outbox.cjs');
const { ImageGalleryService } = require('./src/service.cjs');
const { registerConsole } = require('./src/console.cjs');

exports.name = 'image-gallery';
exports.Config = Config;
exports.inject = {
  required: ['database'],
  optional: ['console', 'server', 'http'],
};

const SYNC_INTERVAL_MS = 10 * 1000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

exports.apply = (ctx, rawConfig = {}) => {
  const baseDir = ctx.baseDir || process.cwd();
  const config = normalizeConfig(rawConfig, baseDir);
  const logger = ctx.logger('image-gallery');

  extendGalleryModels(ctx);

  let consoleHandle;
  const notifyChange = () => consoleHandle?.notifyChange();

  const database = ctx.root?.database || ctx.database;
  const targets = compileTargets(config.syncTargets, baseDir, logger);
  const storage = new GalleryStorage({
    database,
    dataDir: config.dataDir,
    config,
    logger,
  });
  const syncEngine = new SyncEngine({
    database,
    storage,
    targets,
    logger,
    request: createHttpRequester(() => ctx.get?.('http')),
    onStateChange: notifyChange,
  });

  const readyPromise = (async () => {
    try {
      await importLegacyOutboxes({ targets, storage, syncEngine, logger });
    } catch (error) {
      logger.warn(`旧版画廊队列迁移出现异常：${error?.message || error}`);
    }
    try {
      await storage.prune();
    } catch (error) {
      logger.warn(`画廊启动清理失败：${error?.message || error}`);
    }
    if (!syncEngine.closed) {
      void syncEngine.flush();
    }
  })();
  readyPromise.catch(() => {});
  const ensureReady = () => readyPromise;

  ctx.plugin(ImageGalleryService, {
    dataDir: config.dataDir,
    storage,
    syncEngine,
    ensureReady,
    onMutated: notifyChange,
  });

  consoleHandle = registerConsole(ctx, {
    storage,
    syncEngine,
    config,
    ensureReady,
    packageRoot: __dirname,
    baseDir,
  });

  if (config.capture.subscribeBridge) {
    ctx.on('chatgpt-bridge/generated-images', payload => {
      void (async () => {
        try {
          if (!payload || !Array.isArray(payload.files) || !payload.files.length) return;
          const provider = payload.provider || 'unknown';
          if (config.capture.providers.length && !config.capture.providers.includes(provider)) return;
          await ensureReady();
          for (const file of payload.files) {
            if (syncEngine.closed) break;
            try {
              const result = await storage.ingest({
                file,
                source: payload.source || 'chat',
                provider,
                platform: payload.platform || '',
                channelId: payload.channelId != null ? String(payload.channelId) : '',
                guildId: payload.guildId != null ? String(payload.guildId) : '',
                conversation: payload.conversation || '',
                isDirect: Boolean(payload.isDirect),
                userId: payload.userId != null ? String(payload.userId) : '',
                jobId: payload.jobId || '',
                prompt: payload.prompt || '',
                caption: payload.caption || '',
              });
              await syncEngine.enqueueForImage(result.image);
              if (!result.deduplicated) notifyChange();
            } catch (error) {
              logger.warn(`采集生成图片失败（任务 ${payload.jobId || 'unknown'}）：${error?.message || error}`);
            }
          }
        } catch (error) {
          logger.warn(`处理生图事件失败：${error?.message || error}`);
        }
      })();
    });
  }

  ctx.setInterval(() => {
    void readyPromise.then(() => syncEngine.flush());
  }, SYNC_INTERVAL_MS);

  ctx.setInterval(() => {
    void readyPromise.then(async () => {
      const result = await storage.prune();
      if (result.deletedCount > 0) notifyChange();
    });
  }, PRUNE_INTERVAL_MS);

  ctx.on('dispose', () => {
    syncEngine.close();
  });

  if (targets.length) {
    const activeCount = targets.filter(t => t.enabled && !t.configError).length;
    logger.info(`图片画廊已启用（同步目标 ${activeCount}/${targets.length} 个有效）。`);
  } else {
    logger.info('图片画廊已启用（本地模式）。');
  }
};
