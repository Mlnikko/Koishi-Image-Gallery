'use strict';

const IMAGE_TABLE = 'image_gallery_item';
const SYNC_TABLE = 'image_gallery_sync';

function syncRecordId(imageId, targetId) {
  return `${imageId}:${targetId}`;
}

function extendGalleryModels(ctx) {
  ctx.model.extend(IMAGE_TABLE, {
    id: 'string(64)',
    sha256: 'string(64)',
    relPath: 'string(255)',
    mime: 'string(64)',
    ext: 'string(16)',
    size: 'unsigned',
    width: 'unsigned',
    height: 'unsigned',
    source: 'string(64)',
    provider: 'string(64)',
    platform: 'string(64)',
    channelId: 'string(128)',
    guildId: 'string(128)',
    conversation: 'string(255)',
    isDirect: 'boolean',
    userId: 'string(128)',
    jobId: 'string(64)',
    prompt: 'text',
    caption: 'text',
    tags: { type: 'json', initial: [] },
    favorite: { type: 'boolean', initial: false },
    createdAt: 'double',
  }, {
    primary: 'id',
    indexes: [
      ['sha256'],
      ['createdAt'],
      ['provider', 'createdAt'],
      ['source', 'createdAt'],
      ['favorite', 'createdAt'],
      ['platform', 'channelId', 'createdAt'],
    ],
  });

  ctx.model.extend(SYNC_TABLE, {
    id: 'string(128)',
    imageId: 'string(64)',
    targetId: 'string(64)',
    status: 'string(16)',
    attempts: 'unsigned',
    nextRetryAt: 'double',
    remoteUrl: 'string(512)',
    lastError: 'text',
    httpStatus: 'unsigned',
    createdAt: 'double',
    updatedAt: 'double',
  }, {
    primary: 'id',
    indexes: [
      ['imageId'],
      ['targetId', 'status'],
      ['status', 'nextRetryAt'],
    ],
  });
}

function normalizeTags(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const tag = entry.trim().slice(0, 32);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 20) break;
  }
  return out;
}

function toImageRecord(row) {
  if (!row) return undefined;
  return {
    id: String(row.id || ''),
    sha256: String(row.sha256 || ''),
    relPath: String(row.relPath || ''),
    mime: String(row.mime || 'image/png'),
    ext: String(row.ext || 'png'),
    size: Number(row.size || 0),
    width: Number(row.width || 0),
    height: Number(row.height || 0),
    source: String(row.source || 'manual'),
    provider: String(row.provider || 'unknown'),
    platform: String(row.platform || ''),
    channelId: String(row.channelId || ''),
    guildId: String(row.guildId || ''),
    conversation: String(row.conversation || ''),
    isDirect: Boolean(row.isDirect),
    userId: String(row.userId || ''),
    jobId: String(row.jobId || ''),
    prompt: typeof row.prompt === 'string' ? row.prompt : '',
    caption: typeof row.caption === 'string' ? row.caption : '',
    tags: normalizeTags(row.tags),
    favorite: Boolean(row.favorite),
    createdAt: Number(row.createdAt || 0),
  };
}

function toSyncRecord(row) {
  if (!row) return undefined;
  return {
    id: String(row.id || ''),
    imageId: String(row.imageId || ''),
    targetId: String(row.targetId || ''),
    status: String(row.status || 'pending'),
    attempts: Number(row.attempts || 0),
    nextRetryAt: Number(row.nextRetryAt || 0),
    remoteUrl: typeof row.remoteUrl === 'string' ? row.remoteUrl : '',
    lastError: typeof row.lastError === 'string' ? row.lastError : '',
    httpStatus: Number(row.httpStatus || 0),
    createdAt: Number(row.createdAt || 0),
    updatedAt: Number(row.updatedAt || 0),
  };
}

module.exports = {
  IMAGE_TABLE,
  SYNC_TABLE,
  syncRecordId,
  extendGalleryModels,
  normalizeTags,
  toImageRecord,
  toSyncRecord,
};
