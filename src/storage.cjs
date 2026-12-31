'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { IMAGE_TABLE, SYNC_TABLE, normalizeTags, toImageRecord, toSyncRecord } = require('./db.cjs');
const { inspectImageBuffer, inspectImageFile } = require('./media.cjs');

function clampText(value, max) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function writeBufferAtomically(dest, buffer) {
  ensureDir(path.dirname(dest));
  const temp = `${dest}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, buffer, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, dest);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function copyOrLinkFile(source, dest) {
  ensureDir(path.dirname(dest));
  try {
    fs.linkSync(source, dest);
    return;
  } catch (error) {
    if (error.code === 'EEXIST') return;
    if (error.code !== 'EXDEV') throw error;
  }
  const temp = `${dest}.${randomUUID()}.tmp`;
  try {
    fs.copyFileSync(source, temp, fs.constants.COPYFILE_EXCL);
    fs.renameSync(temp, dest);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function formatYearMonth(ts) {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return 'unknown';
  return date.toISOString().slice(0, 7);
}

function sanitizeFacets(images) {
  const providers = new Set();
  const sources = new Set();
  const platforms = new Set();
  const channels = new Set();
  const tagCounts = new Map();
  for (const image of images) {
    if (image.provider) providers.add(image.provider);
    if (image.source) sources.add(image.source);
    if (image.platform) platforms.add(image.platform);
    if (image.channelId) channels.add(image.channelId);
    for (const tag of image.tags || []) {
      if (!tag) continue;
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
  }
  const sort = set => [...set].sort((a, b) => a.localeCompare(b));
  const tags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 50)
    .map(([tag]) => tag);
  return {
    providers: sort(providers),
    sources: sort(sources),
    platforms: sort(platforms),
    channels: sort(channels),
    tags,
  };
}

function computeStats(images, syncs) {
  let totalBytes = 0;
  let favoriteCount = 0;
  for (const image of images) {
    totalBytes += image.size || 0;
    if (image.favorite) favoriteCount += 1;
  }
  const syncCounts = { pending: 0, synced: 0, failed: 0, ignored: 0 };
  for (const record of syncs) {
    if (record.status in syncCounts) syncCounts[record.status] += 1;
  }
  return {
    totalImages: images.length,
    totalBytes,
    favoriteCount,
    syncCounts,
  };
}

class GalleryStorage {
  constructor({ database, dataDir, config, logger, now = Date.now }) {
    this.database = database;
    this.dataDir = dataDir;
    this.imagesDir = path.join(dataDir, 'images');
    this.config = config;
    this.logger = logger;
    this.now = now;
    this.inFlightByHash = new Map();
    ensureDir(this.imagesDir);
  }

  resolveImagePath(relPath) {
    if (typeof relPath !== 'string' || !relPath || relPath.includes('\0') || path.isAbsolute(relPath)) {
      throw new Error('图片存储路径无效');
    }
    const base = path.resolve(this.imagesDir);
    const full = path.resolve(base, relPath);
    if (!full.startsWith(base + path.sep)) {
      throw new Error('图片存储路径越界');
    }
    return full;
  }

  saveFromFile(sourcePath, relPath) {
    const dest = this.resolveImagePath(relPath);
    copyOrLinkFile(sourcePath, dest);
    return dest;
  }

  saveFromBuffer(buffer, relPath) {
    const dest = this.resolveImagePath(relPath);
    writeBufferAtomically(dest, buffer);
    return dest;
  }

  deleteFile(relPath) {
    try {
      const full = this.resolveImagePath(relPath);
      fs.rmSync(full, { force: true });
      const parent = path.dirname(full);
      const base = path.resolve(this.imagesDir);
      if (parent.startsWith(base + path.sep)) {
        try { fs.rmdirSync(parent); } catch {}
      }
    } catch {}
  }

  fileExists(relPath) {
    try {
      const full = this.resolveImagePath(relPath);
      const stat = fs.lstatSync(full);
      return stat.isFile() && stat.size > 0;
    } catch {
      return false;
    }
  }

  async ingest(input = {}, overrideConfig) {
    const cfg = overrideConfig || this.config;
    const maxBytes = cfg.maxImageBytes || 20 * 1024 * 1024;
    const deduplicate = cfg.deduplicate !== false;
    const savePrompt = cfg.capture?.savePrompt !== false;

    let inspected;
    let sourceFile;
    if (typeof input.file === 'string' && input.file.trim()) {
      sourceFile = path.resolve(input.file);
      inspected = inspectImageFile(sourceFile, { maxBytes });
    } else if (input.buffer != null) {
      const buf = Buffer.isBuffer(input.buffer)
        ? input.buffer
        : input.buffer instanceof Uint8Array
          ? Buffer.from(input.buffer.buffer, input.buffer.byteOffset, input.buffer.byteLength)
          : null;
      if (!buf) throw new Error('图片 buffer 参数无效');
      inspected = { ...inspectImageBuffer(buf, { maxBytes }), buffer: buf };
    } else {
      throw new Error('ingest 需要提供 file 路径或 buffer');
    }

    const runIngest = async () => {
      if (deduplicate) {
        const existingRows = await this.database.get(IMAGE_TABLE, { sha256: inspected.sha256 });
        const existing = toImageRecord(existingRows[0]);
        if (existing) {
          if (!this.fileExists(existing.relPath)) {
            if (sourceFile) {
              try {
                this.saveFromFile(sourceFile, existing.relPath);
              } catch {
                this.saveFromBuffer(inspected.buffer, existing.relPath);
              }
            } else {
              this.saveFromBuffer(inspected.buffer, existing.relPath);
            }
          }
          return { image: existing, deduplicated: true };
        }
      }

      const createdAt = Number.isFinite(Number(input.createdAt)) && Number(input.createdAt) > 0
        ? Number(input.createdAt)
        : this.now();
      const id = randomBytes(8).toString('hex');
      const relPath = path.posix.join(formatYearMonth(createdAt), `${id}.${inspected.ext}`);
      if (sourceFile) {
        try {
          this.saveFromFile(sourceFile, relPath);
        } catch {
          this.saveFromBuffer(inspected.buffer, relPath);
        }
      } else {
        this.saveFromBuffer(inspected.buffer, relPath);
      }

      const record = {
        id,
        sha256: inspected.sha256,
        relPath,
        mime: inspected.mime,
        ext: inspected.ext,
        size: inspected.size,
        width: inspected.width,
        height: inspected.height,
        source: clampText(input.source, 64) || 'manual',
        provider: clampText(input.provider, 64) || 'unknown',
        platform: clampText(input.platform, 64),
        channelId: clampText(input.channelId != null ? String(input.channelId) : '', 128),
        guildId: clampText(input.guildId != null ? String(input.guildId) : '', 128),
        conversation: clampText(input.conversation, 255),
        isDirect: Boolean(input.isDirect),
        userId: clampText(input.userId != null ? String(input.userId) : '', 128),
        jobId: clampText(input.jobId, 64),
        prompt: savePrompt ? clampText(input.prompt, 4000) : '',
        caption: savePrompt ? clampText(input.caption, 1000) : '',
        tags: normalizeTags(input.tags),
        favorite: Boolean(input.favorite),
        createdAt,
      };

      try {
        await this.database.create(IMAGE_TABLE, record);
      } catch (error) {
        this.deleteFile(relPath);
        throw error;
      }

      return { image: toImageRecord(record), deduplicated: false };
    };

    if (!deduplicate) return runIngest();
    const hash = inspected.sha256;
    while (this.inFlightByHash.has(hash)) {
      try { await this.inFlightByHash.get(hash); } catch {}
    }
    const task = runIngest();
    this.inFlightByHash.set(hash, task);
    try {
      return await task;
    } finally {
      if (this.inFlightByHash.get(hash) === task) this.inFlightByHash.delete(hash);
    }
  }

  async get(id) {
    if (typeof id !== 'string' || !id) return undefined;
    const rows = await this.database.get(IMAGE_TABLE, { id });
    return toImageRecord(rows[0]);
  }

  async getSyncsByImageIds(ids) {
    if (!ids.length) return new Map();
    const rows = await this.database.get(SYNC_TABLE, { imageId: { $in: ids } });
    const map = new Map();
    for (const raw of rows) {
      const rec = toSyncRecord(raw);
      if (!map.has(rec.imageId)) map.set(rec.imageId, []);
      map.get(rec.imageId).push(rec);
    }
    return map;
  }

  _queryFilteredImages(allImages, allSyncs, query = {}) {
    const syncsByImage = new Map();
    for (const sync of allSyncs) {
      if (!syncsByImage.has(sync.imageId)) syncsByImage.set(sync.imageId, []);
      syncsByImage.get(sync.imageId).push(sync);
    }

    const facets = sanitizeFacets(allImages);
    const stats = computeStats(allImages, allSyncs);

    const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
    const provider = typeof query.provider === 'string' ? query.provider.trim() : '';
    const source = typeof query.source === 'string' ? query.source.trim() : '';
    const platform = typeof query.platform === 'string' ? query.platform.trim() : '';
    const channelId = typeof query.channelId === 'string' ? query.channelId.trim() : '';
    const scope = query.scope === 'group' || query.scope === 'direct' ? query.scope : '';
    const tag = typeof query.tag === 'string' ? query.tag.trim() : '';
    const sinceRaw = Number(query.since);
    const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;
    const favoriteOnly = query.favorite === true;
    const syncStatus = typeof query.syncStatus === 'string' ? query.syncStatus.trim() : '';
    const targetId = typeof query.targetId === 'string' ? query.targetId.trim() : '';
    const sort = query.sort === 'oldest' || query.sort === 'largest' ? query.sort : 'newest';

    const filtered = allImages.filter(image => {
      if (provider && image.provider !== provider) return false;
      if (source && image.source !== source) return false;
      if (platform && image.platform !== platform) return false;
      if (channelId && image.channelId !== channelId) return false;
      if (scope === 'group' && image.isDirect) return false;
      if (scope === 'direct' && !image.isDirect) return false;
      if (tag && !(image.tags || []).includes(tag)) return false;
      if (since && image.createdAt < since) return false;
      if (favoriteOnly && !image.favorite) return false;
      if (search) {
        const haystack = [
          image.id,
          image.prompt,
          image.caption,
          image.source,
          image.provider,
          image.platform,
          image.channelId,
          image.jobId,
          ...image.tags,
        ].join(' ').toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      if (syncStatus || targetId) {
        const imageSyncs = syncsByImage.get(image.id) || [];
        if (syncStatus === 'none') {
          if (targetId ? imageSyncs.some(s => s.targetId === targetId) : imageSyncs.length > 0) return false;
        } else {
          const matched = imageSyncs.some(s =>
            (!targetId || s.targetId === targetId) && (!syncStatus || s.status === syncStatus));
          if (!matched) return false;
        }
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sort === 'oldest') return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
      if (sort === 'largest') return b.size - a.size || b.createdAt - a.createdAt;
      return b.createdAt - a.createdAt || b.id.localeCompare(a.id);
    });

    return { filtered, syncsByImage, facets, stats };
  }

  async resolveImages({ ids, filter = {}, maxCount = 500 } = {}) {
    const limit = Math.max(1, Math.trunc(Number(maxCount) || 500));
    if (Array.isArray(ids) && ids.length) {
      const uniqueIds = [...new Set(ids.filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()))];
      if (!uniqueIds.length) return { images: [], totalMatched: 0, truncated: false };
      const rows = (await this.database.get(IMAGE_TABLE, { id: { $in: uniqueIds } }))
        .map(toImageRecord)
        .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
      const images = rows.slice(0, limit);
      return { images, totalMatched: rows.length, truncated: rows.length > images.length };
    }
    const allImages = (await this.database.get(IMAGE_TABLE, {})).map(toImageRecord);
    const allSyncs = (await this.database.get(SYNC_TABLE, {})).map(toSyncRecord);
    const { filtered } = this._queryFilteredImages(allImages, allSyncs, filter);
    const images = filtered.slice(0, limit);
    return { images, totalMatched: filtered.length, truncated: filtered.length > images.length };
  }

  async list(query = {}) {
    const defaultPageSize = this.config.console?.pageSize || 36;
    const page = Math.max(1, Math.trunc(Number(query.page) || 1));
    const pageSize = Math.min(120, Math.max(1, Math.trunc(Number(query.pageSize) || defaultPageSize)));
    const allImages = (await this.database.get(IMAGE_TABLE, {})).map(toImageRecord);
    const allSyncs = (await this.database.get(SYNC_TABLE, {})).map(toSyncRecord);
    const { filtered, syncsByImage, facets, stats } = this._queryFilteredImages(allImages, allSyncs, query);

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const effectivePage = Math.min(page, totalPages);
    const offset = (effectivePage - 1) * pageSize;
    const items = filtered.slice(offset, offset + pageSize).map(image => ({
      ...image,
      syncs: (syncsByImage.get(image.id) || []).sort((a, b) => a.targetId.localeCompare(b.targetId)),
    }));

    return { items, total, page: effectivePage, pageSize, facets, stats };
  }

  async update(id, patch = {}) {
    const existing = await this.get(id);
    if (!existing) return undefined;
    const next = {};
    if (typeof patch.favorite === 'boolean') next.favorite = patch.favorite;
    if (Array.isArray(patch.tags)) next.tags = normalizeTags(patch.tags);
    if (typeof patch.caption === 'string') next.caption = clampText(patch.caption, 1000);
    if (Object.keys(next).length) {
      await this.database.set(IMAGE_TABLE, { id }, next);
    }
    return { ...existing, ...next };
  }

  async remove(inputIds) {
    const list = Array.isArray(inputIds) ? inputIds : [inputIds];
    const ids = [...new Set(list.filter(id => typeof id === 'string' && id.trim()))];
    if (!ids.length) return { deletedIds: [], deletedCount: 0, freedBytes: 0 };
    const rows = (await this.database.get(IMAGE_TABLE, { id: { $in: ids } })).map(toImageRecord);
    if (!rows.length) return { deletedIds: [], deletedCount: 0, freedBytes: 0 };
    const deletedIds = rows.map(r => r.id);
    const freedBytes = rows.reduce((sum, r) => sum + (r.size || 0), 0);
    await this.database.remove(SYNC_TABLE, { imageId: { $in: deletedIds } });
    await this.database.remove(IMAGE_TABLE, { id: { $in: deletedIds } });
    for (const row of rows) this.deleteFile(row.relPath);
    return { deletedIds, deletedCount: deletedIds.length, freedBytes };
  }

  async prune() {
    const retentionDays = Number(this.config.retentionDays || 0);
    const maxStorageMb = Number(this.config.maxStorageMb || 0);
    if (retentionDays <= 0 && maxStorageMb <= 0) return { deletedCount: 0, freedBytes: 0 };
    const protectFavorites = this.config.protectFavorites !== false;
    const images = (await this.database.get(IMAGE_TABLE, {}, ['id', 'relPath', 'size', 'favorite', 'createdAt']))
      .map(toImageRecord)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const toDelete = new Set();
    let totalBytes = images.reduce((sum, img) => sum + (img.size || 0), 0);

    if (retentionDays > 0) {
      const cutoff = this.now() - retentionDays * 86400 * 1000;
      for (const img of images) {
        if (img.createdAt >= cutoff) continue;
        if (protectFavorites && img.favorite) continue;
        toDelete.add(img.id);
        totalBytes -= img.size || 0;
      }
    }

    if (maxStorageMb > 0) {
      const limitBytes = maxStorageMb * 1024 * 1024;
      for (const img of images) {
        if (totalBytes <= limitBytes) break;
        if (toDelete.has(img.id)) continue;
        if (protectFavorites && img.favorite) continue;
        toDelete.add(img.id);
        totalBytes -= img.size || 0;
      }
    }

    if (!toDelete.size) return { deletedCount: 0, freedBytes: 0 };
    const result = await this.remove([...toDelete]);
    this.logger?.info?.(`自动清理了 ${result.deletedCount} 张图片，释放 ${(result.freedBytes / 1024 / 1024).toFixed(2)} MB。`);
    return { deletedCount: result.deletedCount, freedBytes: result.freedBytes };
  }

  async stats() {
    const allImages = (await this.database.get(IMAGE_TABLE, {}, ['id', 'size', 'favorite'])).map(toImageRecord);
    const allSyncs = (await this.database.get(SYNC_TABLE, {}, ['status'])).map(toSyncRecord);
    return computeStats(allImages, allSyncs);
  }

  readFileBytes(image) {
    const full = this.resolveImagePath(image.relPath);
    return fs.readFileSync(full);
  }

  createReadStream(image) {
    const full = this.resolveImagePath(image.relPath);
    const stat = fs.lstatSync(full);
    if (!stat.isFile()) throw new Error('图片文件不可读');
    return { stream: fs.createReadStream(full), size: stat.size };
  }
}

module.exports = {
  GalleryStorage,
  writeBufferAtomically,
  copyOrLinkFile,
  sanitizeFacets,
  computeStats,
};
