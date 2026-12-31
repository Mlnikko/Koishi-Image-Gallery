'use strict';
const { SYNC_TABLE, syncRecordId, toSyncRecord } = require('../db.cjs');
const { matchesScopeFilter } = require('../config.cjs');
const { deliverToTarget, redactErrorMessage, summarizeTarget, RETRY_LIMIT_MS } = require('./targets.cjs');

class SyncEngine {
  constructor({ database, storage, targets = [], logger, request = fetch, now = Date.now, onStateChange = () => {} }) {
    this.database = database;
    this.storage = storage;
    this.targets = targets;
    this.targetMap = new Map(targets.map(t => [t.id, t]));
    this.logger = logger;
    this.request = request;
    this.now = now;
    this.onStateChange = onStateChange;
    this.running = false;
    this.flushQueued = false;
    this.closed = false;
    this.activeController = undefined;
  }

  enabledTargets() {
    return this.targets.filter(t => t.enabled && !t.configError);
  }

  getTarget(targetId) {
    return this.targetMap.get(targetId);
  }

  async getTargetsSummary() {
    const rows = (await this.database.get(SYNC_TABLE, {}, ['targetId', 'status', 'lastError', 'updatedAt'])).map(toSyncRecord);
    const byTarget = new Map();
    for (const row of rows) {
      let bucket = byTarget.get(row.targetId);
      if (!bucket) {
        bucket = { pending: 0, synced: 0, failed: 0, ignored: 0, lastError: '', lastFailedAt: 0 };
        byTarget.set(row.targetId, bucket);
      }
      if (row.status in bucket) bucket[row.status] += 1;
      if (row.status === 'failed' && row.updatedAt >= bucket.lastFailedAt) {
        bucket.lastFailedAt = row.updatedAt;
        bucket.lastError = row.lastError;
      }
    }
    return this.targets.map(target => ({
      ...summarizeTarget(target),
      counts: byTarget.get(target.id) || { pending: 0, synced: 0, failed: 0, ignored: 0 },
      lastError: byTarget.get(target.id)?.lastError || '',
      lastFailedAt: byTarget.get(target.id)?.lastFailedAt || 0,
    }));
  }

  async enqueueForImage(image, { onlyTargetIds, respectFilter = true, force = false, flush = true } = {}) {
    if (!image?.id) return 0;
    const candidates = this.enabledTargets().filter(target => {
      if (onlyTargetIds && !onlyTargetIds.includes(target.id)) return false;
      if (respectFilter && !matchesScopeFilter(image, target.filter)) return false;
      return true;
    });
    if (!candidates.length) return 0;

    let created = 0;
    const ts = this.now();
    for (const target of candidates) {
      const id = syncRecordId(image.id, target.id);
      const existing = toSyncRecord((await this.database.get(SYNC_TABLE, { id }))[0]);
      if (!existing) {
        await this.database.create(SYNC_TABLE, {
          id,
          imageId: image.id,
          targetId: target.id,
          status: 'pending',
          attempts: 0,
          nextRetryAt: 0,
          remoteUrl: '',
          lastError: '',
          httpStatus: 0,
          createdAt: ts,
          updatedAt: ts,
        });
        created += 1;
      } else if (force && existing.status !== 'pending') {
        await this.database.set(SYNC_TABLE, { id }, {
          status: 'pending',
          attempts: 0,
          nextRetryAt: 0,
          lastError: '',
          httpStatus: 0,
          updatedAt: ts,
        });
        created += 1;
      }
    }

    if (created > 0) {
      this.onStateChange();
      if (flush && !this.closed) {
        if (this.running) this.flushQueued = true;
        else void this.flush();
      }
    }
    return created;
  }

  async flush() {
    if (this.closed || this.running) {
      if (this.running && !this.closed) this.flushQueued = true;
      return;
    }
    this.running = true;
    this.flushQueued = false;
    try {
      const pending = (await this.database.get(SYNC_TABLE, { status: 'pending' }))
        .map(toSyncRecord)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

      for (const record of pending) {
        if (this.closed) break;
        if (record.nextRetryAt > this.now()) continue;
        const target = this.getTarget(record.targetId);
        if (!target || !target.enabled || target.configError) continue;

        const image = await this.storage.get(record.imageId);
        if (!image) {
          await this.database.set(SYNC_TABLE, { id: record.id }, {
            status: 'failed',
            lastError: '本地图片记录已不存在',
            updatedAt: this.now(),
          });
          this.onStateChange();
          continue;
        }

        let buffer;
        try {
          buffer = this.storage.readFileBytes(image);
        } catch {
          await this.database.set(SYNC_TABLE, { id: record.id }, {
            status: 'failed',
            lastError: '本地图片文件缺失或不可读',
            updatedAt: this.now(),
          });
          this.onStateChange();
          continue;
        }

        const controller = new AbortController();
        this.activeController = controller;
        try {
          const result = await deliverToTarget(target, image, buffer, {
            request: this.request,
            signal: controller.signal,
          });
          await this.database.set(SYNC_TABLE, { id: record.id }, {
            status: 'synced',
            remoteUrl: result.remoteUrl || '',
            httpStatus: result.httpStatus || 0,
            lastError: '',
            nextRetryAt: 0,
            updatedAt: this.now(),
          });
          this.logger?.info?.(`已同步图片 ${image.id} 到「${target.name}」。`);
          this.onStateChange();
        } catch (error) {
          if (this.closed || controller.signal.aborted) break;
          const message = redactErrorMessage(error, target);
          const httpStatus = Number.isInteger(error?.status) ? error.status : 0;
          if (error?.permanent) {
            await this.database.set(SYNC_TABLE, { id: record.id }, {
              status: 'failed',
              httpStatus,
              lastError: message,
              updatedAt: this.now(),
            });
            this.logger?.warn?.(`同步到「${target.name}」被永久拒绝（${httpStatus || '配置/路径错误'}），已停止自动重试：${image.id}。${message}`);
          } else {
            const attempts = (record.attempts || 0) + 1;
            const backoffMs = Math.min(RETRY_LIMIT_MS, 2000 * 2 ** attempts);
            const retryAfterMs = Number.isFinite(error?.retryAfterMs) && error.retryAfterMs > 0
              ? Math.min(RETRY_LIMIT_MS, error.retryAfterMs)
              : 0;
            const nextRetryAt = this.now() + Math.max(backoffMs, retryAfterMs);
            await this.database.set(SYNC_TABLE, { id: record.id }, {
              attempts,
              nextRetryAt,
              httpStatus,
              lastError: message,
              updatedAt: this.now(),
            });
            if (attempts === 1 || attempts === 4) {
              this.logger?.warn?.(`同步到「${target.name}」暂未完成，将在稍后自动重试：${image.id}（${message}）。`);
            }
          }
          this.onStateChange();
        } finally {
          if (this.activeController === controller) this.activeController = undefined;
        }
      }
    } catch (error) {
      if (!this.closed) {
        this.logger?.warn?.(`读取画廊同步队列失败：${error?.message || error}`);
      }
    } finally {
      this.running = false;
      if (this.flushQueued && !this.closed) {
        this.flushQueued = false;
        void this.flush();
      }
    }
  }

  async retryRecord(syncId) {
    if (typeof syncId !== 'string' || !syncId) return false;
    const row = (await this.database.get(SYNC_TABLE, { id: syncId }))[0];
    if (!row) return false;
    await this.database.set(SYNC_TABLE, { id: syncId }, {
      status: 'pending',
      attempts: 0,
      nextRetryAt: 0,
      lastError: '',
      httpStatus: 0,
      updatedAt: this.now(),
    });
    this.onStateChange();
    void this.flush();
    return true;
  }

  async ignoreRecord(syncId) {
    if (typeof syncId !== 'string' || !syncId) return false;
    const row = (await this.database.get(SYNC_TABLE, { id: syncId }))[0];
    if (!row) return false;
    await this.database.set(SYNC_TABLE, { id: syncId }, {
      status: 'ignored',
      updatedAt: this.now(),
    });
    this.onStateChange();
    return true;
  }

  async retryAllFailed(targetId) {
    const query = { status: 'failed', ...(targetId ? { targetId } : {}) };
    const rows = await this.database.get(SYNC_TABLE, query);
    if (!rows.length) return 0;
    const ts = this.now();
    for (const row of rows) {
      await this.database.set(SYNC_TABLE, { id: row.id }, {
        status: 'pending',
        attempts: 0,
        nextRetryAt: 0,
        lastError: '',
        httpStatus: 0,
        updatedAt: ts,
      });
    }
    this.onStateChange();
    void this.flush();
    return rows.length;
  }

  async enqueueImages(imageIds, targetId) {
    const ids = [...new Set((Array.isArray(imageIds) ? imageIds : []).filter(id => typeof id === 'string' && id.trim()))];
    if (!ids.length) return 0;
    const onlyTargetIds = targetId ? [targetId] : undefined;
    let total = 0;
    for (const imageId of ids) {
      const image = await this.storage.get(imageId);
      if (!image) continue;
      total += await this.enqueueForImage(image, {
        onlyTargetIds,
        respectFilter: false,
        force: true,
        flush: false,
      });
    }
    if (total > 0) void this.flush();
    return total;
  }

  close() {
    this.closed = true;
    this.activeController?.abort();
  }
}

module.exports = { SyncEngine, RETRY_LIMIT_MS };
