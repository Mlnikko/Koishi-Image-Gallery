'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { normalizeStringList, normalizeScope, DEFAULT_HTTP_TIMEOUT_MS } = require('../config.cjs');

const KOISHI_GALLERY_PATH = '/api/koishi/publish';
const KOISHI_GALLERY_KEY_RE = /^koishi_[a-f0-9]{64}$/;
const KOISHI_GALLERY_GROUP_RE = /^[a-z0-9_-]{1,128}$/i;
const KOISHI_GALLERY_IMAGE_PATH_RE = /^\/images\/[a-f0-9]{64}$/;
const KOISHI_PERMANENT_STATUSES = new Set([400, 401, 403, 413, 415]);
const WEBHOOK_PERMANENT_STATUSES = new Set([400, 401, 403, 404, 405, 413, 415, 422]);
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const SAFE_TARGET_ID_RE = /^[a-z0-9_-]{1,48}$/i;
const VALID_LAYOUTS = new Set(['flat', 'date', 'channel', 'date-channel']);
const RETRY_LIMIT_MS = 5 * 60 * 1000;

function createHttpRequester(getHttp, fallbackFetch = fetch) {
  return async (url, init = {}) => {
    const http = typeof getHttp === 'function' ? getHttp() : undefined;
    if (typeof http !== 'function') {
      return fallbackFetch(url, init);
    }
    const headers = init.headers ? { ...init.headers } : undefined;
    const decode = async raw => {
      const contentType = raw.headers?.get?.('content-type') || '';
      const shouldRead = raw.status === 201 || (raw.ok && contentType.includes('application/json'));
      if (shouldRead) {
        const text = await raw.text();
        return {
          ok: raw.ok,
          status: raw.status,
          headers: raw.headers,
          body: { cancel: async () => {} },
          json: async () => JSON.parse(text),
        };
      }
      await raw.body?.cancel();
      return {
        ok: raw.ok,
        status: raw.status,
        headers: raw.headers,
        body: { cancel: async () => {} },
        json: async () => { throw new SyntaxError('Empty response body'); },
      };
    };
    try {
      // Reuse Koishi's http service so host proxy, timeout, and lifecycle cancellation apply.
      const res = await http(url, {
        method: init.method || 'POST',
        headers,
        data: init.body,
        redirect: init.redirect || 'error',
        signal: init.signal,
        ...(http.config?.timeout == null ? { timeout: DEFAULT_HTTP_TIMEOUT_MS } : {}),
        validateStatus: () => true,
        responseType: decode,
      });
      return res.data;
    } catch (err) {
      throw http.isError?.(err) && err.cause ? err.cause : err;
    }
  };
}

function parseRetryAfterMs(headers) {
  const raw = headers?.get?.('retry-after');
  if (typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.min(RETRY_LIMIT_MS, seconds * 1000);
}

function formatFilterSummary(filter = {}) {
  const parts = [];
  if (filter.scope === 'group') parts.push('仅群聊');
  else if (filter.scope === 'direct') parts.push('仅私聊');
  if (Array.isArray(filter.platforms) && filter.platforms.length) parts.push(filter.platforms.join('/'));
  if (Array.isArray(filter.providers) && filter.providers.length) parts.push(`模型 ${filter.providers.join('/')}`);
  if (Array.isArray(filter.sources) && filter.sources.length) parts.push(`来源 ${filter.sources.join('/')}`);
  if (Array.isArray(filter.channels) && filter.channels.length) parts.push(`频道 ${filter.channels.join('/')}`);
  return parts.length ? parts.join(' · ') : '全部图片';
}

function sha256Hex(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function targetField(raw, key) {
  if (raw && raw[key] !== undefined) return raw[key];
  return raw?.advanced?.[key];
}

function targetString(raw, key) {
  if (typeof raw?.[key] === 'string' && raw[key].trim()) return raw[key].trim();
  if (typeof raw?.advanced?.[key] === 'string' && raw.advanced[key].trim()) return raw.advanced[key].trim();
  return '';
}

function stableTargetId(raw, fallbackSeed) {
  const rawId = targetString(raw, 'id');
  if (rawId) {
    const cleaned = rawId.replace(/[^a-z0-9_-]/gi, '-').replace(/-+/g, '-').slice(0, 48);
    if (cleaned && SAFE_TARGET_ID_RE.test(cleaned)) return cleaned;
  }
  const type = typeof raw.type === 'string' ? raw.type : 'target';
  const digest = sha256Hex(`${type}:${fallbackSeed}`).slice(0, 10);
  return `${type}-${digest}`;
}

function sanitizeSegment(value, fallback = 'unknown') {
  const cleaned = String(value ?? '')
    .replace(/\.\.+/g, '_')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^[_.\s]+|[_.\s]+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

function safeAsciiHeaderValue(value) {
  const str = String(value ?? '').replace(/[\r\n]/g, '').trim();
  if (!str) return '';
  return /^[\x20-\x7e]+$/.test(str) ? str : encodeURIComponent(str);
}

function endpointLabel(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return `${url.origin}${url.pathname}`;
  } catch {
    return '';
  }
}

function extractJsonPath(obj, jsonPath) {
  if (!obj || typeof obj !== 'object' || typeof jsonPath !== 'string' || !jsonPath.trim()) return '';
  const parts = jsonPath.trim().split('.').filter(Boolean);
  let cur = obj;
  for (const part of parts) {
    if (part === '__proto__' || part === 'constructor' || part === 'prototype') return '';
    if (cur == null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, part)) return '';
    cur = cur[part];
  }
  if (typeof cur !== 'string' || !cur.trim()) return '';
  try {
    const parsed = new URL(cur.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {}
  return '';
}

function redactErrorMessage(error, target) {
  let message = String(error?.message || error || '同步失败').replace(/[\r\n]+/g, ' ').trim();
  const secrets = [];
  if (target?.key) secrets.push(target.key);
  if (target?.authValue) secrets.push(target.authValue);
  if (target?.extraHeaders) {
    for (const value of Object.values(target.extraHeaders)) {
      if (value && value.length >= 6) secrets.push(value);
    }
  }
  for (const secret of secrets) {
    if (secret) message = message.split(secret).join('***');
  }
  return message.slice(0, 400);
}

function buildFilter(raw, defaults = {}) {
  const explicitProviders = normalizeStringList(targetField(raw, 'providers'));
  const explicitPlatforms = normalizeStringList(targetField(raw, 'platforms'));
  const explicitChannels = normalizeStringList(targetField(raw, 'channels'));
  const explicitSources = normalizeStringList(targetField(raw, 'sources'));
  const explicitScope = normalizeScope(targetString(raw, 'scope'));
  return {
    scope: explicitScope ?? defaults.scope ?? 'all',
    providers: explicitProviders.length ? explicitProviders : (defaults.providers || []),
    platforms: explicitPlatforms.length ? explicitPlatforms : (defaults.platforms || []),
    channels: explicitChannels.length ? explicitChannels : (defaults.channels || []),
    sources: explicitSources.length ? explicitSources : (defaults.sources || []),
  };
}

function compileKoishiGalleryTarget(raw, baseDir, index) {
  const legacyDirRaw = targetString(raw, 'legacyDataDir');
  const legacyRoot = legacyDirRaw ? path.resolve(baseDir, legacyDirRaw) : '';
  let urlRaw = typeof raw.url === 'string' ? raw.url.trim() : '';
  let groupId = typeof raw.groupId === 'string' ? raw.groupId.trim() : '';
  let key = typeof raw.key === 'string' ? raw.key.trim() : '';

  if (!urlRaw && !groupId && !key && legacyRoot) {
    const file = path.join(legacyRoot, 'gallery-upload.json');
    try {
      const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
      urlRaw = typeof loaded.url === 'string' ? loaded.url.trim() : '';
      groupId = typeof loaded.groupId === 'string' ? loaded.groupId.trim() : '';
      key = typeof loaded.key === 'string' ? loaded.key.trim() : '';
    } catch (error) {
      throw Object.assign(
        new Error(error?.code === 'ENOENT' ? '未找到 gallery-upload.json，请填写画廊上传配置' : 'gallery-upload.json 读取或解析失败'),
        { seed: `legacy:${legacyRoot}:${index}` },
      );
    }
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(urlRaw);
  } catch {
    throw Object.assign(new Error('画廊发布地址无效'), { seed: `koishi:${index}` });
  }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password
    || parsedUrl.search || parsedUrl.hash || parsedUrl.pathname !== KOISHI_GALLERY_PATH) {
    throw Object.assign(
      new Error(`画廊地址必须为无参数的 HTTPS ${KOISHI_GALLERY_PATH}`),
      { seed: `${parsedUrl.origin}:${groupId}` },
    );
  }
  if (!KOISHI_GALLERY_GROUP_RE.test(groupId)) {
    throw Object.assign(new Error('groupId 格式无效'), { seed: `${parsedUrl.href}:${index}` });
  }
  if (!KOISHI_GALLERY_KEY_RE.test(key)) {
    throw Object.assign(new Error('画廊上传密钥格式无效（需 koishi_ 加 64 位小写 hex）'), { seed: `${parsedUrl.href}:${groupId}` });
  }

  const seed = `${parsedUrl.href}:${groupId}`;
  const id = stableTargetId(raw, seed);
  const name = targetString(raw, 'name') || `Koishi 画廊 (${groupId})`;
  const scopeHash = sha256Hex(JSON.stringify([parsedUrl.href, groupId]));
  const legacyOutboxDir = legacyRoot ? path.join(legacyRoot, 'gallery-outbox', scopeHash) : '';

  return {
    id,
    name,
    type: 'koishi-gallery',
    enabled: raw.enabled !== false,
    configError: '',
    url: parsedUrl.href,
    origin: parsedUrl.origin,
    groupId,
    key,
    timeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
    legacyOutboxDir,
    endpoint: endpointLabel(parsedUrl.href),
    // Anti-leak default: only push QQ group images matching groupId unless explicitly overridden.
    filter: buildFilter(raw, {
      scope: 'group',
      platforms: ['qq'],
      channels: [groupId],
    }),
  };
}

function compileWebhookTarget(raw, _baseDir, index) {
  const urlRaw = typeof raw.url === 'string' ? raw.url.trim() : '';
  let parsedUrl;
  try {
    parsedUrl = new URL(urlRaw);
  } catch {
    throw Object.assign(new Error('Webhook 地址无效'), { seed: `webhook:${index}` });
  }
  const allowInsecureHttp = Boolean(targetField(raw, 'allowInsecureHttp'));
  if (parsedUrl.username || parsedUrl.password) {
    throw Object.assign(new Error('Webhook 地址不应包含内嵌凭据'), { seed: `${parsedUrl.origin}:${index}` });
  }
  if (parsedUrl.protocol !== 'https:' && !(allowInsecureHttp && parsedUrl.protocol === 'http:')) {
    throw Object.assign(new Error('Webhook 地址必须使用 HTTPS（内网 HTTP 需开启 allowInsecureHttp）'), { seed: `${parsedUrl.origin}:${index}` });
  }

  const method = targetField(raw, 'method') === 'PUT' ? 'PUT' : 'POST';
  const bodyFormat = raw.bodyFormat === 'binary' ? 'binary' : 'multipart';
  const authHeader = targetString(raw, 'authHeader') || 'Authorization';
  const authValue = typeof raw.authValue === 'string' ? raw.authValue.trim() : '';
  if (authValue && (!HEADER_NAME_RE.test(authHeader) || /[\r\n]/.test(authValue))) {
    throw Object.assign(new Error('Webhook 鉴权请求头格式无效'), { seed: parsedUrl.href });
  }
  const extraHeaders = {};
  const rawHeaders = raw.extraHeaders && typeof raw.extraHeaders === 'object' && !Array.isArray(raw.extraHeaders) && Object.keys(raw.extraHeaders).length
    ? raw.extraHeaders
    : raw.advanced?.extraHeaders;
  if (rawHeaders && typeof rawHeaders === 'object' && !Array.isArray(rawHeaders)) {
    for (const [headerName, value] of Object.entries(rawHeaders)) {
      if (!HEADER_NAME_RE.test(headerName)) {
        throw Object.assign(new Error(`附加请求头名称无效：${headerName}`), { seed: parsedUrl.href });
      }
      if (typeof value !== 'string') continue;
      if (/[\r\n]/.test(value)) {
        throw Object.assign(new Error(`附加请求头值无效：${headerName}`), { seed: parsedUrl.href });
      }
      if (value.trim()) extraHeaders[headerName] = value;
    }
  }
  const urlJsonPath = targetString(raw, 'urlJsonPath') || 'url';
  const seed = `${parsedUrl.origin}${parsedUrl.pathname}:${method}:${bodyFormat}`;
  const id = stableTargetId(raw, seed);
  const name = targetString(raw, 'name') || `Webhook (${parsedUrl.host})`;

  return {
    id,
    name,
    type: 'webhook',
    enabled: raw.enabled !== false,
    configError: '',
    url: parsedUrl.href,
    allowInsecureHttp,
    method,
    bodyFormat,
    authHeader,
    authValue,
    extraHeaders,
    urlJsonPath,
    timeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
    endpoint: endpointLabel(parsedUrl.href),
    filter: buildFilter(raw),
  };
}

function compileLocalDirTarget(raw, baseDir, index) {
  const dirRaw = typeof raw.dir === 'string' ? raw.dir.trim() : '';
  if (!dirRaw || dirRaw.includes('\0')) {
    throw Object.assign(new Error('本地导出目录不能为空'), { seed: `local-dir:${index}` });
  }
  const dir = path.resolve(baseDir, dirRaw);
  const layout = VALID_LAYOUTS.has(raw.layout) ? raw.layout : 'date-channel';
  const seed = `${dir}:${layout}`;
  const id = stableTargetId(raw, seed);
  const name = targetString(raw, 'name') || `本地目录 (${path.basename(dir) || dir})`;

  return {
    id,
    name,
    type: 'local-dir',
    enabled: raw.enabled !== false,
    configError: '',
    dir,
    layout,
    writeMetadata: Boolean(raw.writeMetadata),
    endpoint: dir,
    filter: buildFilter(raw),
  };
}

function compileTargets(rawTargets, baseDir, logger) {
  if (!Array.isArray(rawTargets) || !rawTargets.length) return [];
  const usedIds = new Set();
  const compiled = [];

  for (let i = 0; i < rawTargets.length; i++) {
    const raw = rawTargets[i];
    if (!raw || typeof raw !== 'object') continue;
    const type = typeof raw.type === 'string' ? raw.type : 'unknown';
    let target;
    try {
      if (type === 'koishi-gallery') target = compileKoishiGalleryTarget(raw, baseDir, i);
      else if (type === 'webhook') target = compileWebhookTarget(raw, baseDir, i);
      else if (type === 'local-dir') target = compileLocalDirTarget(raw, baseDir, i);
      else throw Object.assign(new Error(`未知同步目标类型：${type}`), { seed: `${type}:${i}` });
    } catch (error) {
      const id = stableTargetId(raw, error.seed || `${type}:${i}`);
      const name = targetString(raw, 'name') || `${type} #${i + 1}`;
      const configError = String(error?.message || error || '同步目标配置无效');
      target = {
        id,
        name,
        type,
        enabled: false,
        configError,
        endpoint: '',
        filter: buildFilter(raw),
      };
      logger?.warn?.(`同步目标「${name}」配置无效，已跳过启用：${configError}`);
    }

    if (usedIds.has(target.id)) {
      let suffix = 2;
      while (usedIds.has(`${target.id}-${suffix}`)) suffix += 1;
      target.id = `${target.id.slice(0, 44)}-${suffix}`;
    }
    usedIds.add(target.id);
    compiled.push(target);
  }

  return compiled;
}

function summarizeTarget(target) {
  const filter = {
    scope: target.filter?.scope || 'all',
    providers: [...(target.filter?.providers || [])],
    platforms: [...(target.filter?.platforms || [])],
    channels: [...(target.filter?.channels || [])],
    sources: [...(target.filter?.sources || [])],
  };
  return {
    id: target.id,
    name: target.name,
    type: target.type,
    enabled: Boolean(target.enabled && !target.configError),
    configError: target.configError || '',
    endpoint: target.endpoint || '',
    filter,
    filterSummary: formatFilterSummary(filter),
  };
}

function createAbortSignal(timeoutMs, externalSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('请求超时')), timeoutMs);
  const onExternalAbort = () => controller.abort(externalSignal.reason || new Error('已取消'));
  if (externalSignal) {
    if (externalSignal.aborted) onExternalAbort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function makeSyncError(message, { status = 0, permanent = false, retryAfterMs = 0 } = {}) {
  return Object.assign(new Error(message), { status, permanent, ...(retryAfterMs > 0 ? { retryAfterMs } : {}) });
}

async function uploadKoishiGallery(target, _image, buffer, { request = fetch, signal } = {}) {
  const abort = createAbortSignal(target.timeoutMs || DEFAULT_HTTP_TIMEOUT_MS, signal);
  try {
    const response = await request(target.url, {
      method: 'POST',
      redirect: 'error',
      signal: abort.signal,
      headers: {
        Authorization: `Bearer ${target.key}`,
        'Content-Type': 'application/octet-stream',
        'X-Koishi-Group-Id': target.groupId,
      },
      body: buffer,
    });
    if (response.status !== 201) {
      await response.body?.cancel();
      const permanent = KOISHI_PERMANENT_STATUSES.has(response.status);
      throw makeSyncError(`画廊未确认保存（HTTP ${response.status}）`, {
        status: response.status,
        permanent,
        retryAfterMs: permanent ? 0 : parseRetryAfterMs(response.headers),
      });
    }
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw makeSyncError('画廊响应 JSON 无效', { status: 201 });
    }
    let remote;
    try {
      remote = new URL(payload?.url);
    } catch {
      throw makeSyncError('画廊返回的图片地址无效', { status: 201 });
    }
    if (remote.origin !== target.origin || !KOISHI_GALLERY_IMAGE_PATH_RE.test(remote.pathname)) {
      throw makeSyncError('画廊返回的图片地址无效', { status: 201 });
    }
    return { remoteUrl: remote.href, httpStatus: 201 };
  } finally {
    abort.cleanup();
  }
}

function buildPublicMetadata(image) {
  return {
    id: image.id,
    sha256: image.sha256,
    mime: image.mime,
    ext: image.ext,
    size: image.size,
    width: image.width,
    height: image.height,
    source: image.source,
    provider: image.provider,
    platform: image.platform,
    channelId: image.channelId,
    guildId: image.guildId,
    conversation: image.conversation,
    isDirect: image.isDirect,
    userId: image.userId,
    jobId: image.jobId,
    prompt: image.prompt,
    caption: image.caption,
    tags: image.tags,
    favorite: image.favorite,
    createdAt: image.createdAt,
  };
}

async function uploadWebhook(target, image, buffer, { request = fetch, signal } = {}) {
  const abort = createAbortSignal(target.timeoutMs || DEFAULT_HTTP_TIMEOUT_MS, signal);
  try {
    const headers = { ...target.extraHeaders };
    if (target.authValue) headers[target.authHeader] = target.authValue;
    let body;
    if (target.bodyFormat === 'binary') {
      headers['Content-Type'] = image.mime;
      headers['X-Gallery-Id'] = safeAsciiHeaderValue(image.id);
      headers['X-Gallery-SHA256'] = safeAsciiHeaderValue(image.sha256);
      headers['X-Gallery-Provider'] = safeAsciiHeaderValue(image.provider);
      headers['X-Gallery-Source'] = safeAsciiHeaderValue(image.source);
      headers['X-Gallery-Platform'] = safeAsciiHeaderValue(image.platform);
      headers['X-Gallery-Channel-Id'] = safeAsciiHeaderValue(image.channelId);
      headers['X-Gallery-Is-Direct'] = image.isDirect ? 'true' : 'false';
      headers['X-Gallery-Width'] = String(image.width || 0);
      headers['X-Gallery-Height'] = String(image.height || 0);
      body = buffer;
    } else {
      const form = new FormData();
      form.append('file', new Blob([buffer], { type: image.mime }), `${image.id}.${image.ext}`);
      form.append('metadata', JSON.stringify(buildPublicMetadata(image)));
      body = form;
    }

    const response = await request(target.url, {
      method: target.method,
      redirect: 'error',
      signal: abort.signal,
      headers,
      body,
    });
    if (!response.ok) {
      await response.body?.cancel();
      const permanent = WEBHOOK_PERMANENT_STATUSES.has(response.status);
      throw makeSyncError(`Webhook 拒绝上传（HTTP ${response.status}）`, {
        status: response.status,
        permanent,
        retryAfterMs: permanent ? 0 : parseRetryAfterMs(response.headers),
      });
    }

    let remoteUrl = '';
    const contentType = response.headers?.get?.('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        const json = await response.json();
        remoteUrl = extractJsonPath(json, target.urlJsonPath);
      } catch {}
    } else {
      await response.body?.cancel();
    }
    return { remoteUrl, httpStatus: response.status };
  } finally {
    abort.cleanup();
  }
}

function writeAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temp = `${filePath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, content, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, filePath);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function localExportSubdir(target, image) {
  const date = new Date(image.createdAt || Date.now());
  const day = Number.isNaN(date.getTime()) ? 'unknown-date' : date.toISOString().slice(0, 10);
  const platform = sanitizeSegment(image.platform, 'unknown');
  const channel = image.isDirect ? 'direct' : sanitizeSegment(image.channelId, 'unknown');
  if (target.layout === 'flat') return [];
  if (target.layout === 'date') return [day];
  if (target.layout === 'channel') return [platform, channel];
  return [day, platform, channel];
}

async function exportLocalDir(target, image, buffer) {
  const base = path.resolve(target.dir);
  const parts = localExportSubdir(target, image);
  const filename = `${sanitizeSegment(image.id, 'image')}.${sanitizeSegment(image.ext, 'png')}`;
  const dest = path.resolve(base, ...parts, filename);
  if (!dest.startsWith(base + path.sep)) {
    throw makeSyncError('本地导出路径越界', { permanent: true });
  }
  writeAtomic(dest, buffer);
  if (target.writeMetadata) {
    const metaPath = `${dest}.json`;
    writeAtomic(metaPath, JSON.stringify(buildPublicMetadata(image), null, 2));
  }
  return { remoteUrl: '', httpStatus: 0 };
}

async function deliverToTarget(target, image, buffer, options = {}) {
  if (target.type === 'koishi-gallery') return uploadKoishiGallery(target, image, buffer, options);
  if (target.type === 'webhook') return uploadWebhook(target, image, buffer, options);
  if (target.type === 'local-dir') return exportLocalDir(target, image, buffer);
  throw makeSyncError(`不支持的同步目标类型：${target.type}`, { permanent: true });
}

module.exports = {
  KOISHI_GALLERY_PATH,
  KOISHI_PERMANENT_STATUSES,
  WEBHOOK_PERMANENT_STATUSES,
  RETRY_LIMIT_MS,
  createHttpRequester,
  parseRetryAfterMs,
  formatFilterSummary,
  compileTargets,
  summarizeTarget,
  sanitizeSegment,
  extractJsonPath,
  redactErrorMessage,
  deliverToTarget,
  uploadKoishiGallery,
  uploadWebhook,
  exportLocalDir,
};
