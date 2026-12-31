'use strict';
const fs = require('node:fs');
const path = require('node:path');

const JOB_ID_PREFIX_RE = /^([a-f0-9]{12})-/i;

async function importLegacyOutboxes({ targets, storage, syncEngine, logger }) {
  let imported = 0;
  for (const target of targets) {
    if (!target.enabled || target.configError || target.type !== 'koishi-gallery' || !target.legacyOutboxDir) {
      continue;
    }
    if (!fs.existsSync(target.legacyOutboxDir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(target.legacyOutboxDir, { withFileTypes: true });
    } catch {
      logger?.warn?.(`读取旧版画廊队列目录失败：${target.name}`);
      continue;
    }

    for (const entry of entries) {
      if (!entry.isFile() || entry.name.endsWith('.tmp')) continue;
      const file = path.join(target.legacyOutboxDir, entry.name);
      try {
        const match = entry.name.match(JOB_ID_PREFIX_RE);
        const { image } = await storage.ingest({
          file,
          source: 'legacy-outbox',
          provider: 'chatgpt',
          platform: 'qq',
          channelId: target.groupId,
          conversation: `qq:${target.groupId}`,
          isDirect: false,
          jobId: match ? match[1].toLowerCase() : '',
        });
        await syncEngine.enqueueForImage(image, {
          onlyTargetIds: [target.id],
          respectFilter: false,
          flush: false,
        });
        fs.unlinkSync(file);
        imported += 1;
      } catch (error) {
        logger?.warn?.(`迁移旧队列图片失败（${entry.name}）：${error?.message || error}`);
      }
    }
  }
  if (imported > 0) {
    logger?.info?.(`已从旧版 gallery-outbox 导入 ${imported} 张待传图片到本地画廊。`);
  }
  return imported;
}

module.exports = { importLegacyOutboxes };
