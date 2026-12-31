'use strict';
const { Service } = require('koishi');

class ImageGalleryService extends Service {
  constructor(ctx, { dataDir, storage, syncEngine, ensureReady, onMutated }) {
    super(ctx, 'imageGallery', true);
    this.dataDir = dataDir;
    this._storage = storage;
    this._syncEngine = syncEngine;
    this._ensureReady = ensureReady;
    this._onMutated = onMutated;
  }

  async ingest(input) {
    await this._ensureReady();
    const result = await this._storage.ingest(input);
    if (!result.deduplicated) {
      await this._syncEngine.enqueueForImage(result.image);
      this._onMutated?.();
    }
    return result;
  }

  async list(query) {
    await this._ensureReady();
    return this._storage.list(query);
  }

  async get(id) {
    await this._ensureReady();
    const image = await this._storage.get(id);
    if (!image) return undefined;
    const syncs = (await this._storage.getSyncsByImageIds([id])).get(id) || [];
    return { ...image, syncs };
  }

  async update(id, patch) {
    await this._ensureReady();
    const updated = await this._storage.update(id, patch);
    if (updated) this._onMutated?.();
    return updated;
  }

  async remove(ids) {
    await this._ensureReady();
    const result = await this._storage.remove(ids);
    if (result.deletedCount > 0) this._onMutated?.();
    return result;
  }

  async syncNow() {
    await this._ensureReady();
    await this._syncEngine.flush();
    return this._syncEngine.getTargetsSummary();
  }

  async stats() {
    await this._ensureReady();
    return {
      ...(await this._storage.stats()),
      targets: await this._syncEngine.getTargetsSummary(),
    };
  }
}

module.exports = { ImageGalleryService };
