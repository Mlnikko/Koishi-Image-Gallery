'use strict';
const path = require('node:path');
const { Schema } = require('koishi');
const { resolveUserDir } = require('./export.cjs');

const DEFAULT_DATA_DIR = 'data/image-gallery';
const DEFAULT_MAX_IMAGE_SIZE_MB = 20;
const DEFAULT_PAGE_SIZE = 36;
const DEFAULT_CONSOLE_AUTHORITY = 4;
const DEFAULT_TOKEN_TTL_SEC = 600;
const DEFAULT_HTTP_TIMEOUT_MS = 25000;

const targetFilterFields = {
  name: Schema.string().description('目标显示名称（可选，留空自动生成）。'),
  scope: Schema.union([
    Schema.const('').description('跟随目标默认策略'),
    Schema.const('all').description('全部（群聊与私聊）'),
    Schema.const('group').description('仅群聊'),
    Schema.const('direct').description('仅私聊'),
  ]).default('').description('目标级场景过滤，留空使用目标默认策略（Koishi 画廊站默认仅同步对应 QQ 群）。'),
  platforms: Schema.array(String).role('table').default([])
    .description('允许同步的平台列表（如 qq），留空使用目标默认策略。'),
  channels: Schema.array(String).role('table').default([])
    .description('允许同步的频道/群号列表，留空使用目标默认策略。'),
  providers: Schema.array(String).role('table').default([])
    .description('允许同步的模型来源列表（如 chatgpt、gemini），留空表示全部。'),
  sources: Schema.array(String).role('table').default([])
    .description('允许同步的来源插件列表（如 chat、coser），留空表示全部。'),
};

const KoishiGalleryTargetSchema = Schema.object({
  type: Schema.const('koishi-gallery').required().description('兼容 Koishi 画廊站点（/api/koishi/publish）'),
  enabled: Schema.boolean().default(true).description('是否启用此同步目标。'),
  url: Schema.string().description('画廊 HTTPS 发布地址，路径必须为 /api/koishi/publish。'),
  groupId: Schema.string().description('发送到 X-Koishi-Group-Id 的 QQ 群 channelId。'),
  key: Schema.string().role('secret').description('画廊签发的上传密钥（koishi_<64位hex>）。'),
  advanced: Schema.object({
    ...targetFilterFields,
    legacyDataDir: Schema.string().description('旧版桥接数据目录（如 data/chatgpt-bridge）。url/groupId/key 全空时自动读取 gallery-upload.json 并导入 gallery-outbox/。'),
  }).collapse().default({}).description('名称、过滤范围与旧版迁移'),
}).description('Koishi 画廊站点');

const WebhookTargetSchema = Schema.object({
  type: Schema.const('webhook').required().description('通用 HTTP/HTTPS Webhook 推送'),
  enabled: Schema.boolean().default(true).description('是否启用此同步目标。'),
  url: Schema.string().required().description('接收图片的 Webhook 地址。'),
  authValue: Schema.string().role('secret').description('鉴权请求头的值（如 Bearer xxx）。'),
  bodyFormat: Schema.union([
    Schema.const('multipart').description('multipart/form-data（file + metadata JSON）'),
    Schema.const('binary').description('原始图片字节（Content-Type + X-Gallery-* 请求头）'),
  ]).default('multipart').description('请求体格式。'),
  advanced: Schema.object({
    method: Schema.union(['POST', 'PUT']).default('POST').description('HTTP 请求方法。'),
    authHeader: Schema.string().default('Authorization').description('鉴权请求头名称。'),
    urlJsonPath: Schema.string().default('url').description('从 2xx JSON 响应中提取远程图片地址的点路径（如 data.url）。'),
    allowInsecureHttp: Schema.boolean().default(false).description('允许使用非加密 HTTP 地址（仅建议内网使用）。'),
    extraHeaders: Schema.dict(String).default({}).description('附加请求头。'),
    ...targetFilterFields,
  }).collapse().default({}).description('请求细节、名称与过滤范围'),
}).description('通用 Webhook');

const LocalDirTargetSchema = Schema.object({
  type: Schema.const('local-dir').required().description('导出到本地/NAS 目录'),
  enabled: Schema.boolean().default(true).description('是否启用此同步目标。'),
  dir: Schema.string().required().description('导出目录路径（相对路径从 Koishi 实例目录解析）。'),
  layout: Schema.union([
    Schema.const('flat').description('平铺目录'),
    Schema.const('date').description('按日期（YYYY-MM-DD）'),
    Schema.const('channel').description('按平台与频道'),
    Schema.const('date-channel').description('按日期/平台与频道'),
  ]).default('date-channel').description('导出子目录结构。'),
  writeMetadata: Schema.boolean().default(false).description('同时导出同名 .json 元数据文件。'),
  advanced: Schema.object({
    ...targetFilterFields,
  }).collapse().default({}).description('名称与过滤范围'),
}).description('本地目录导出');

const Config = Schema.intersect([
  Schema.object({
    authority: Schema.number().min(1).max(5).step(1).default(DEFAULT_CONSOLE_AUTHORITY)
      .description('访问控制台画廊所需的最低权限等级。'),
    savePrompt: Schema.boolean().default(true)
      .description('记录图片的提示词与说明文本（关闭后不落库）。'),
    retentionDays: Schema.number().min(0).default(0)
      .description('自动清理超过指定天数的图片，0 表示永久保留（默认跳过已收藏）。'),
    maxStorageMb: Schema.number().min(0).default(0)
      .description('本地图片存储上限（MB），0 表示不限制（默认跳过已收藏）。'),
  }).description('基础设置'),
  Schema.object({
    syncTargets: Schema.array(Schema.intersect([
      Schema.object({
        type: Schema.union([
          Schema.const('koishi-gallery').description('Koishi 画廊站点'),
          Schema.const('webhook').description('通用 Webhook'),
          Schema.const('local-dir').description('本地目录导出'),
        ]).required().description('同步目标类型。'),
      }),
      Schema.union([
        KoishiGalleryTargetSchema,
        WebhookTargetSchema,
        LocalDirTargetSchema,
      ]),
    ])).default([]).description('可选的外部同步目标（默认仅本地保存，不向外推送）。'),
  }).description('外部同步'),
  Schema.object({
    advanced: Schema.object({
      dataDir: Schema.string().default(DEFAULT_DATA_DIR)
        .description('本地画廊图片存储目录，相对路径从 Koishi 实例目录解析。'),
      exportDir: Schema.string().default('')
        .description('手动下载与批量导出到本地的目标目录（留空默认保存到系统「下载/koishi-image-gallery」，支持 ~ 与相对路径）。'),
      maxImageSizeMb: Schema.number().min(1).max(100).default(DEFAULT_MAX_IMAGE_SIZE_MB)
        .description('单张图片体积上限（MB）。'),
      deduplicate: Schema.boolean().default(true)
        .description('按 SHA-256 对相同图片自动去重。'),
      protectFavorites: Schema.boolean().default(true)
        .description('自动清理时跳过已收藏的图片。'),
      subscribeBridge: Schema.boolean().default(true)
        .description('自动订阅 chatgpt-bridge/generated-images 事件（平台/群聊/私聊范围请直接使用 Koishi 插件过滤器）。'),
      captureProviders: Schema.array(String).role('table').default([])
        .description('允许采集的模型来源（如 chatgpt、gemini），留空表示全部。'),
      pageSize: Schema.number().min(12).max(120).step(1).default(DEFAULT_PAGE_SIZE)
        .description('画廊默认每页展示数量。'),
    }).collapse().default({}).description('存储路径、单图上限、去重与采集微调（一般保持默认即可）。'),
  }).description('高级设置'),
]);

function normalizeStringList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function clampInt(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

function clampNumber(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function normalizeScope(value, fallback = undefined) {
  if (value === 'all' || value === 'group' || value === 'direct') return value;
  return fallback;
}

function pickNonEmptyString(primary, secondary) {
  if (typeof primary === 'string' && primary.trim()) return primary.trim();
  if (typeof secondary === 'string' && secondary.trim()) return secondary.trim();
  return '';
}

function normalizeConfig(raw = {}, baseDir = process.cwd()) {
  const adv = raw.advanced && typeof raw.advanced === 'object' ? raw.advanced : {};
  const captureRaw = raw.capture && typeof raw.capture === 'object' ? raw.capture : {};
  const consoleRaw = raw.console && typeof raw.console === 'object' ? raw.console : {};

  const dataDirRaw = pickNonEmptyString(raw.dataDir, adv.dataDir) || DEFAULT_DATA_DIR;
  const exportDir = resolveUserDir(pickNonEmptyString(raw.exportDir, adv.exportDir), baseDir);
  const maxImageSizeMb = clampNumber(raw.maxImageSizeMb ?? adv.maxImageSizeMb, DEFAULT_MAX_IMAGE_SIZE_MB, 1, 100);
  const captureProvidersRaw = captureRaw.providers !== undefined ? captureRaw.providers : adv.captureProviders;

  return {
    baseDir,
    dataDir: path.resolve(baseDir, dataDirRaw),
    exportDir,
    maxImageSizeMb,
    maxImageBytes: Math.floor(maxImageSizeMb * 1024 * 1024),
    deduplicate: (raw.deduplicate ?? adv.deduplicate) !== false,
    retentionDays: clampNumber(raw.retentionDays, 0, 0, 36500),
    maxStorageMb: clampNumber(raw.maxStorageMb, 0, 0, 10 * 1024 * 1024),
    protectFavorites: (raw.protectFavorites ?? adv.protectFavorites) !== false,
    capture: {
      subscribeBridge: (captureRaw.subscribeBridge ?? adv.subscribeBridge) !== false,
      providers: normalizeStringList(captureProvidersRaw),
      savePrompt: (captureRaw.savePrompt ?? raw.savePrompt) !== false,
    },
    console: {
      authority: clampInt(consoleRaw.authority ?? raw.authority, DEFAULT_CONSOLE_AUTHORITY, 1, 5),
      pageSize: clampInt(consoleRaw.pageSize ?? adv.pageSize, DEFAULT_PAGE_SIZE, 12, 120),
      tokenTtlSec: DEFAULT_TOKEN_TTL_SEC,
    },
    syncTargets: Array.isArray(raw.syncTargets) ? raw.syncTargets : [],
  };
}

function matchesScopeFilter(item, filter = {}) {
  if (filter.scope === 'group' && item.isDirect !== false) return false;
  if (filter.scope === 'direct' && item.isDirect !== true) return false;
  if (Array.isArray(filter.providers) && filter.providers.length) {
    if (!filter.providers.includes(item.provider)) return false;
  }
  if (Array.isArray(filter.platforms) && filter.platforms.length) {
    if (!filter.platforms.includes(item.platform)) return false;
  }
  if (Array.isArray(filter.channels) && filter.channels.length) {
    if (!filter.channels.includes(String(item.channelId ?? ''))) return false;
  }
  if (Array.isArray(filter.sources) && filter.sources.length) {
    if (!filter.sources.includes(item.source)) return false;
  }
  return true;
}

module.exports = {
  Config,
  DEFAULT_DATA_DIR,
  DEFAULT_MAX_IMAGE_SIZE_MB,
  DEFAULT_PAGE_SIZE,
  DEFAULT_TOKEN_TTL_SEC,
  DEFAULT_CONSOLE_AUTHORITY,
  DEFAULT_HTTP_TIMEOUT_MS,
  normalizeConfig,
  normalizeStringList,
  normalizeScope,
  matchesScopeFilter,
};
