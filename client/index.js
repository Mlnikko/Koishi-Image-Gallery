import { h, ref, computed, watch, onMounted, onUnmounted, onActivated, onDeactivated, resolveComponent } from 'vue';
import { send, store } from '@koishijs/client';

const STYLE_ELEMENT_ID = 'image-gallery-styles';
const PREFS_STORAGE_KEY = 'koishi-image-gallery:prefs';
const NOTICE_AUTO_HIDE_MS = 3500;
const ACTIVATED_STALE_MS = 30 * 1000;

const DENSITY_OPTIONS = [
  ['compact', '紧凑', '168px'],
  ['standard', '标准', '224px'],
  ['large', '大图', '300px'],
];
const DENSITY_MIN_WIDTH = Object.fromEntries(DENSITY_OPTIONS.map(([k, , w]) => [k, w]));

const REASON_MESSAGES = {
  unauthorized: '需要管理员权限，请重新登录控制台后重试。',
  'not implemented': '画廊接口未就绪，请确认 koishi-plugin-image-gallery 已启用并刷新页面。',
  timeout: '控制台请求超时，请检查 Koishi 连接后重试。',
};

const TARGET_TYPE_LABELS = {
  'koishi-gallery': 'Koishi 画廊站',
  webhook: 'Webhook',
  'local-dir': '本地目录',
};

const SYNC_STATUS_LABELS = {
  pending: '待同步',
  synced: '已同步',
  failed: '失败',
  ignored: '已忽略',
};

const SYNC_STATUS_TYPES = {
  pending: 'warning',
  synced: 'success',
  failed: 'danger',
  ignored: 'info',
};

const CSS_TEXT = `
.ig-page {
  --ig-border: var(--k-color-border, var(--k-color-divider, rgba(255, 255, 255, 0.12)));
  --ig-surface: var(--k-card-bg, var(--bg2, #2b2b30));
  --ig-inset: var(--bg1, var(--k-side-bg, #202024));
  --ig-hover: var(--k-hover-bg, var(--bg3, rgba(255, 255, 255, 0.06)));
  --ig-text: var(--fg1, var(--el-text-color-primary, #e8e8ee));
  --ig-heading: var(--fg0, var(--fg1, #f4f4f8));
  --ig-muted: var(--fg2, var(--el-text-color-secondary, #9c9ca6));
  --ig-accent: var(--k-color-primary, var(--primary, #675cff));
  --ig-accent-soft: color-mix(in srgb, var(--ig-accent) 16%, transparent);
  --ig-ok: var(--k-color-success, var(--success, #67c23a));
  --ig-warn: var(--k-color-warning, var(--warning, #e6a23c));
  --ig-danger: var(--k-color-danger, var(--danger, #f56c6c));
  position: relative;
  max-width: 1480px;
  margin: 0 auto;
  padding: 20px 24px 52px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ig-text);
  box-sizing: border-box;
  min-height: 100%;
}
.ig-page *, .ig-page *::before, .ig-page *::after { box-sizing: border-box; }
.ig-page.is-drag-over::after {
  content: '松开鼠标以上传图片到本地画廊';
  position: fixed; inset: 16px; z-index: 2100;
  display: flex; align-items: center; justify-content: center;
  border: 2px dashed var(--ig-accent); border-radius: 14px;
  background: color-mix(in srgb, var(--ig-surface) 88%, transparent);
  backdrop-filter: blur(4px);
  color: var(--ig-accent); font-size: 18px; font-weight: 600;
  pointer-events: none;
}
.ig-page .el-button {
  background: var(--ig-inset);
  border-color: var(--ig-border);
  color: var(--ig-text);
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease, opacity 140ms ease;
}
.ig-page .el-button:hover:not(:disabled):not(.is-disabled) {
  background: var(--ig-hover);
  border-color: var(--ig-accent);
  color: var(--ig-heading);
}
.ig-page .el-button:focus:not(:focus-visible) {
  outline: none;
  background: var(--ig-inset);
  border-color: var(--ig-border);
  color: var(--ig-text);
}
.ig-page .el-button:focus-visible {
  outline: 2px solid var(--ig-accent);
  outline-offset: 2px;
}
.ig-page .el-button--primary,
.ig-modal .el-button--primary {
  background: var(--ig-accent);
  border-color: var(--ig-accent);
  color: #ffffff !important;
  font-weight: 500;
}
.ig-page .el-button--primary:hover:not(:disabled):not(.is-disabled),
.ig-modal .el-button--primary:hover:not(:disabled):not(.is-disabled) {
  background: color-mix(in srgb, var(--ig-accent) 88%, #ffffff);
  border-color: color-mix(in srgb, var(--ig-accent) 88%, #ffffff);
  color: #ffffff !important;
}
.ig-page .el-button--primary:focus:not(:focus-visible),
.ig-modal .el-button--primary:focus:not(:focus-visible) {
  background: var(--ig-accent);
  border-color: var(--ig-accent);
  color: #ffffff !important;
}
.ig-page .el-button--danger,
.ig-modal .el-button--danger {
  background: var(--ig-danger);
  border-color: var(--ig-danger);
  color: #ffffff !important;
  font-weight: 500;
}
.ig-page .el-button--danger:hover:not(:disabled):not(.is-disabled),
.ig-modal .el-button--danger:hover:not(:disabled):not(.is-disabled) {
  background: color-mix(in srgb, var(--ig-danger) 88%, #ffffff);
  border-color: color-mix(in srgb, var(--ig-danger) 88%, #ffffff);
  color: #ffffff !important;
}
.ig-page .el-button--danger:focus:not(:focus-visible),
.ig-modal .el-button--danger:focus:not(:focus-visible) {
  background: var(--ig-danger);
  border-color: var(--ig-danger);
  color: #ffffff !important;
}
.ig-page .el-button--warning,
.ig-modal .el-button--warning {
  background: var(--ig-warn);
  border-color: var(--ig-warn);
  color: #ffffff !important;
  font-weight: 500;
}
.ig-page .el-button--warning:hover:not(:disabled):not(.is-disabled),
.ig-modal .el-button--warning:hover:not(:disabled):not(.is-disabled) {
  background: color-mix(in srgb, var(--ig-warn) 88%, #ffffff);
  border-color: color-mix(in srgb, var(--ig-warn) 88%, #ffffff);
  color: #ffffff !important;
}
.ig-page .el-button:disabled,
.ig-page .el-button.is-disabled,
.ig-modal .el-button:disabled,
.ig-modal .el-button.is-disabled {
  opacity: 0.45 !important;
  cursor: not-allowed !important;
}
.ig-badge {
  display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px;
  font-size: 11.5px; font-weight: 500; line-height: 1.5; white-space: nowrap;
  border: 1px solid transparent;
}
.ig-badge--info {
  background: color-mix(in srgb, var(--ig-muted) 16%, transparent);
  border-color: color-mix(in srgb, var(--ig-muted) 32%, transparent);
  color: var(--ig-text);
}
.ig-badge--primary {
  background: color-mix(in srgb, var(--ig-accent) 16%, transparent);
  border-color: color-mix(in srgb, var(--ig-accent) 36%, transparent);
  color: color-mix(in srgb, var(--ig-accent) 78%, var(--ig-heading));
}
.ig-badge--success {
  background: color-mix(in srgb, var(--ig-ok) 16%, transparent);
  border-color: color-mix(in srgb, var(--ig-ok) 36%, transparent);
  color: color-mix(in srgb, var(--ig-ok) 82%, var(--ig-heading));
}
.ig-badge--warning {
  background: color-mix(in srgb, var(--ig-warn) 16%, transparent);
  border-color: color-mix(in srgb, var(--ig-warn) 38%, transparent);
  color: color-mix(in srgb, var(--ig-warn) 84%, var(--ig-heading));
}
.ig-badge--danger {
  background: color-mix(in srgb, var(--ig-danger) 16%, transparent);
  border-color: color-mix(in srgb, var(--ig-danger) 38%, transparent);
  color: color-mix(in srgb, var(--ig-danger) 82%, var(--ig-heading));
}
.ig-toggle-btn {
  display: inline-flex; align-items: center; gap: 4px;
  height: 32px; padding: 0 11px; border-radius: 6px;
  border: 1px solid var(--ig-border); background: var(--ig-inset);
  color: var(--ig-text); font: inherit; font-size: 12.5px; cursor: pointer;
  white-space: nowrap;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
.ig-toggle-btn:hover { background: var(--ig-hover); border-color: var(--ig-muted); }
.ig-toggle-btn:focus:not(:focus-visible) { outline: none; }
.ig-toggle-btn:focus-visible { outline: 2px solid var(--ig-accent); outline-offset: 2px; }
.ig-toggle-btn.is-active {
  background: color-mix(in srgb, #f7ba2a 16%, transparent);
  border-color: color-mix(in srgb, #f7ba2a 55%, transparent);
  color: color-mix(in srgb, #f7ba2a 85%, var(--ig-heading));
  font-weight: 500;
}
.ig-link {
  color: color-mix(in srgb, var(--ig-accent) 82%, var(--ig-heading));
  text-decoration: none;
  overflow-wrap: anywhere;
}
.ig-link:hover { text-decoration: underline; }
.ig-header {
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start;
  gap: 12px 20px; margin-bottom: 14px;
}
.ig-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ig-title { margin: 0; font-size: 20px; font-weight: 650; color: var(--ig-heading); }
.ig-subtitle { margin: 4px 0 0; font-size: 12.5px; color: var(--ig-muted); font-variant-numeric: tabular-nums; }
.ig-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ig-alerts { display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px; }
.ig-panel {
  border: 1px solid var(--ig-border); border-radius: 10px; background: var(--ig-surface);
  margin-bottom: 14px; overflow: hidden;
}
.ig-panel-head {
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center;
  gap: 8px; padding: 10px 14px; cursor: pointer; user-select: none;
}
.ig-panel-head:hover { background: var(--ig-hover); }
.ig-panel-body { border-top: 1px solid var(--ig-border); padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
.ig-target-row {
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center;
  gap: 8px 14px; padding: 10px 12px; border: 1px solid var(--ig-border); border-radius: 8px;
  background: var(--ig-inset);
}
.ig-target-info { min-width: 0; flex: 1; }
.ig-target-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-weight: 600; color: var(--ig-heading); }
.ig-target-sub { font-size: 12px; color: var(--ig-muted); overflow-wrap: anywhere; margin-top: 2px; }
.ig-target-filter { font-size: 11.5px; color: var(--ig-muted); margin-top: 2px; }
.ig-target-error { font-size: 12px; color: var(--ig-danger); margin-top: 4px; overflow-wrap: anywhere; }
.ig-filters {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  padding: 12px 14px; border: 1px solid var(--ig-border); border-radius: 10px;
  background: var(--ig-surface); margin-bottom: 14px;
}
.ig-view-controls {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  margin-left: auto;
}
.ig-input, .ig-select {
  height: 32px; padding: 0 10px; border: 1px solid var(--ig-border); border-radius: 6px;
  background: var(--ig-inset); color: var(--ig-text); font: inherit; outline: none;
}
.ig-select option {
  background: var(--ig-inset);
  color: var(--ig-text);
}
.ig-input::placeholder { color: var(--ig-muted); }
.ig-input:focus, .ig-select:focus { border-color: var(--ig-accent); }
.ig-search { min-width: 220px; flex: 1 1 220px; max-width: 320px; }
.ig-batch {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 10px; padding: 10px 14px; border: 1px solid var(--ig-accent); border-radius: 10px;
  background: var(--ig-accent-soft); margin-bottom: 14px;
}
.ig-batch-group { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ig-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--ig-card-min, 224px), 1fr));
  gap: 14px;
}
.ig-card {
  position: relative; display: flex; flex-direction: column;
  border: 1px solid var(--ig-border); border-radius: 10px; overflow: hidden;
  background: var(--ig-surface); transition: border-color 150ms ease, transform 150ms ease, box-shadow 150ms ease;
}
.ig-card:hover { border-color: var(--ig-accent); transform: translateY(-1px); box-shadow: 0 6px 18px rgba(0, 0, 0, 0.08); }
.ig-card.is-selected { border-color: var(--ig-accent); box-shadow: 0 0 0 2px var(--ig-accent-soft); }
.ig-thumb-wrap {
  position: relative; aspect-ratio: 4 / 3; background: var(--ig-inset);
  cursor: pointer; overflow: hidden; display: flex; align-items: center; justify-content: center;
}
.ig-thumb { width: 100%; height: 100%; display: block; object-fit: cover; object-position: center 22%; }
.ig-thumb.is-contain { object-fit: contain; object-position: center center; }
.ig-thumb-placeholder { font-size: 12px; color: var(--ig-muted); padding: 10px; text-align: center; }
.ig-card-top-left { position: absolute; top: 8px; left: 8px; display: flex; align-items: center; gap: 4px; flex-wrap: wrap; max-width: calc(100% - 48px); }
.ig-card-top-right { position: absolute; top: 8px; right: 8px; display: flex; align-items: center; gap: 4px; }
.ig-card-quick {
  position: absolute; right: 8px; bottom: 8px; display: flex; align-items: center; gap: 4px;
  opacity: 0; transition: opacity 140ms ease;
}
.ig-card:hover .ig-card-quick, .ig-card:focus-within .ig-card-quick { opacity: 1; }
.ig-icon-btn {
  width: 28px; height: 28px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.28);
  background: rgba(0, 0, 0, 0.52); color: #fff; cursor: pointer; font-size: 13px;
  display: inline-flex; align-items: center; justify-content: center; padding: 0;
  transition: background 140ms ease, transform 140ms ease;
}
.ig-icon-btn:hover { background: rgba(0, 0, 0, 0.72); transform: scale(1.06); }
.ig-icon-btn.is-fav { color: #f7ba2a; }
.ig-select-box { width: 18px; height: 18px; accent-color: var(--ig-accent); cursor: pointer; }
.ig-pill {
  display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px;
  font-size: 11px; font-weight: 500; background: rgba(0, 0, 0, 0.58); color: #fff;
  backdrop-filter: blur(2px);
}
.ig-pill--ok { background: rgba(103, 194, 58, 0.9); }
.ig-pill--warn { background: rgba(230, 162, 60, 0.92); }
.ig-pill--danger { background: rgba(245, 108, 108, 0.94); }
.ig-card-body { padding: 9px 10px 10px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ig-card-caption {
  font-size: 12.5px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.ig-card-meta {
  display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px;
  font-size: 11.5px; color: var(--ig-muted); font-variant-numeric: tabular-nums;
}
.ig-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
.ig-tag {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px; border-radius: 4px;
  background: var(--ig-inset); font-size: 11px; color: inherit; border: none; font-family: inherit;
}
.ig-tag--clickable { cursor: pointer; }
.ig-tag--clickable:hover { background: var(--ig-accent-soft); color: var(--ig-accent); }
.ig-empty {
  border: 1px dashed var(--ig-border); border-radius: 12px; padding: 52px 20px;
  text-align: center; color: var(--ig-muted); display: flex; flex-direction: column;
  align-items: center; gap: 12px;
}
.ig-pagination {
  display: flex; align-items: center; justify-content: center; gap: 12px;
  margin-top: 20px; font-variant-numeric: tabular-nums;
}
.ig-modal-backdrop {
  position: fixed; inset: 0; z-index: 2200; background: rgba(0, 0, 0, 0.74);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.ig-modal {
  display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(300px, 390px);
  width: min(1180px, 100%); max-height: min(88vh, 880px);
  border-radius: 12px; overflow: hidden; background: var(--ig-surface);
  color: var(--ig-text); border: 1px solid var(--ig-border);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45);
}
.ig-modal-media {
  position: relative; background: #0f0f10; display: flex; align-items: center;
  justify-content: center; min-height: 320px; max-height: 88vh; overflow: hidden; padding: 16px;
}
.ig-modal-img { max-width: 100%; max-height: calc(88vh - 32px); object-fit: contain; display: block; }
.ig-nav-btn {
  position: absolute; top: 50%; transform: translateY(-50%); width: 38px; height: 38px;
  border-radius: 999px; border: 1px solid rgba(255,255,255,0.28); background: rgba(0,0,0,0.48);
  color: #fff; font-size: 18px; cursor: pointer;
}
.ig-nav-btn:hover { background: rgba(0,0,0,0.72); }
.ig-nav-btn--prev { left: 12px; }
.ig-nav-btn--next { right: 12px; }
.ig-modal-counter {
  position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%);
  padding: 2px 10px; border-radius: 999px; background: rgba(0,0,0,0.58);
  color: #fff; font-size: 11.5px; font-variant-numeric: tabular-nums;
}
.ig-modal-side {
  padding: 16px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px;
  border-left: 1px solid var(--ig-border); max-height: 88vh;
}
.ig-section-title { font-size: 12px; font-weight: 600; color: var(--ig-muted); margin: 0 0 6px; }
.ig-text-box {
  padding: 8px 10px; border-radius: 6px; background: var(--ig-inset);
  font-size: 12.5px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 160px; overflow-y: auto;
}
.ig-detail-row { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; }
.ig-detail-label { color: var(--ig-muted); flex-shrink: 0; }
.ig-sync-item {
  padding: 8px 10px; border: 1px solid var(--ig-border); border-radius: 6px;
  display: flex; flex-direction: column; gap: 4px; font-size: 12px;
}
.ig-shortcut-hint {
  font-size: 11px; color: var(--ig-muted); text-align: center;
  padding-top: 4px;
}
.ig-upload-dialog {
  width: min(460px, 100%);
  padding: 20px;
  border-radius: 12px;
  background: var(--ig-surface);
  color: var(--ig-text);
  border: 1px solid var(--ig-border);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.ig-upload-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--ig-heading);
}
.ig-upload-dropzone {
  padding: 26px 18px;
  border: 1.5px dashed var(--ig-border);
  border-radius: 10px;
  background: var(--ig-inset);
  color: var(--ig-text);
  text-align: center;
  font-size: 13.5px;
  line-height: 1.6;
}
.ig-upload-hint {
  margin: 0;
  font-size: 12.5px;
  color: var(--ig-muted);
  line-height: 1.6;
}
.ig-upload-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
@media (max-width: 860px) {
  .ig-modal { grid-template-columns: 1fr; max-height: 92vh; overflow-y: auto; }
  .ig-modal-side { border-left: none; border-top: 1px solid var(--ig-border); max-height: none; }
  .ig-view-controls { margin-left: 0; }
}
@media (hover: none) {
  .ig-card-quick { opacity: 1; }
}
`;

function ensureStyles() {
  if (typeof document === 'undefined') return;
  let style = document.getElementById(STYLE_ELEMENT_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ELEMENT_ID;
    document.head.appendChild(style);
  }
  if (style.textContent !== CSS_TEXT) style.textContent = CSS_TEXT;
}

function loadPrefs() {
  try {
    if (typeof localStorage === 'undefined') return { fitMode: 'cover', density: 'standard' };
    const raw = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) || '{}');
    return {
      fitMode: raw.fitMode === 'contain' ? 'contain' : 'cover',
      density: raw.density in DENSITY_MIN_WIDTH ? raw.density : 'standard',
    };
  } catch {
    return { fitMode: 'cover', density: 'standard' };
  }
}

function savePrefs(prefs) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {}
}

function formatError(cause) {
  const detail = String(cause?.message || cause || '').split(/\r?\n/)[0].trim();
  return REASON_MESSAGES[detail] || detail || '操作失败，请稍后重试。';
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatTime(ts) {
  const d = new Date(Number(ts || 0));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString();
}

function formatShortTime(ts) {
  const d = new Date(Number(ts || 0));
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function computeSince(rangeKey) {
  const now = new Date();
  if (rangeKey === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return start.getTime();
  }
  if (rangeKey === '7d') return now.getTime() - 7 * 86400 * 1000;
  if (rangeKey === '30d') return now.getTime() - 30 * 86400 * 1000;
  return undefined;
}

function base64ToBlob(base64, mime) {
  let bytes;
  if (typeof Uint8Array.fromBase64 === 'function') {
    bytes = Uint8Array.fromBase64(base64);
  } else {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime || 'image/png' });
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取本地文件失败'));
    reader.readAsDataURL(file);
  });
}

function isMacKoishiShell() {
  return typeof window !== 'undefined' && window.__KOI_SHELL__?.agent === 'shellmac';
}

function hasTransferFiles(dt) {
  if (!dt) return false;
  if (dt.files?.length > 0) return true;
  const types = dt.types;
  if (!types) return false;
  if (typeof types.includes === 'function' && types.includes('Files')) return true;
  if (typeof types.contains === 'function' && types.contains('Files')) return true;
  try {
    return [...types].includes('Files');
  } catch {
    return false;
  }
}

function extractTransferImages(dt) {
  if (!dt) return [];
  if (dt.files?.length > 0) {
    return [...dt.files].filter(f => f && (!f.type || f.type.startsWith('image/')));
  }
  const files = [];
  for (const item of dt.items || []) {
    if (!item || item.kind !== 'file') continue;
    if (item.type && !item.type.startsWith('image/')) continue;
    const file = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
    if (file && (!file.type || file.type.startsWith('image/'))) files.push(file);
  }
  return files;
}

function triggerDownloadUrl(url, filename) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand('copy');
  } finally {
    textarea.remove();
  }
}

function imageSyncSummary(image) {
  const syncs = Array.isArray(image?.syncs) ? image.syncs : [];
  if (!syncs.length) return null;
  if (syncs.some(s => s.status === 'failed')) return { label: '同步失败', cls: 'ig-pill--danger' };
  if (syncs.some(s => s.status === 'pending')) return { label: '待同步', cls: 'ig-pill--warn' };
  if (syncs.every(s => s.status === 'synced')) return { label: '已同步', cls: 'ig-pill--ok' };
  return null;
}

const ImageGalleryPage = {
  setup() {
    const el = (name, props = {}, children) => h(resolveComponent(name), props, children);
    const uiBtn = (label, onClick, opts = {}) => el('el-button', {
      type: opts.type,
      size: opts.size,
      disabled: Boolean(opts.disabled),
      loading: Boolean(opts.loading),
      onClick,
    }, { default: () => label });
    const uiTag = (label, type = 'info') => h('span', {
      class: ['ig-badge', `ig-badge--${type}`],
    }, label);
    const uiAlert = (type, title, extra) => el('el-alert', {
      type,
      title,
      closable: Boolean(extra?.closable),
      showIcon: true,
      onClose: extra?.onClose,
    }, extra?.actions ? {
      default: () => h('div', { style: 'margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap;' }, extra.actions),
    } : undefined);

    const initialPrefs = loadPrefs();
    const loading = ref(false);
    const uploading = ref(false);
    const exporting = ref(false);
    const isDragOver = ref(false);
    const error = ref('');
    const notice = ref('');
    const noticeAction = ref(null);
    const items = ref([]);
    const total = ref(0);
    const page = ref(1);
    const pageSize = ref(36);
    const mediaMode = ref('server');
    const retentionConfigured = ref(false);
    const facets = ref({ providers: [], sources: [], platforms: [], channels: [], tags: [] });
    const stats = ref({ totalImages: 0, totalBytes: 0, favoriteCount: 0, syncCounts: { pending: 0, synced: 0, failed: 0, ignored: 0 } });
    const syncTargets = ref([]);
    const syncPanelOpen = ref(false);
    const lastSeenRevision = ref(0);
    const lastLoadedAt = ref(0);
    const hasNewUpdate = ref(false);

    // View prefs
    const fitMode = ref(initialPrefs.fitMode);
    const density = ref(initialPrefs.density);

    // Filters
    const search = ref('');
    const filterProvider = ref('');
    const filterSource = ref('');
    const filterScope = ref('all');
    const filterChannel = ref('');
    const filterTag = ref('');
    const filterTimeRange = ref('');
    const filterSyncStatus = ref('');
    const favoriteOnly = ref(false);
    const sort = ref('newest');

    // Selection & batch
    const batchMode = ref(false);
    const selectedIds = ref([]);
    const batchTargetId = ref('');
    const confirmDeleteIds = ref([]);

    // RPC blob URL cache & resign guard
    const rpcUrls = ref({});
    const rpcInFlight = new Set();
    const resignedIds = new Set();

    // Lightbox
    const activeId = ref('');
    const tagInput = ref('');
    const captionDraft = ref('');
    const activeDeleteConfirm = ref(false);
    const uploadDialogOpen = ref(false);

    const fileInputRef = ref(null);
    let searchTimer;
    let noticeTimer;
    let listRequestSeq = 0;
    let dragDepth = 0;
    let pageActive = true;
    let disposed = false;

    const activeIndex = computed(() => items.value.findIndex(item => item.id === activeId.value));
    const activeImage = computed(() => (activeIndex.value >= 0 ? items.value[activeIndex.value] : null));
    const captionDirty = computed(() => {
      if (!activeImage.value) return false;
      return captionDraft.value.trim() !== (activeImage.value.caption || '').trim();
    });
    const totalPages = computed(() => Math.max(1, Math.ceil(total.value / Math.max(1, pageSize.value))));
    const enabledTargets = computed(() => syncTargets.value.filter(t => t.enabled));
    const failedTotal = computed(() => stats.value.syncCounts?.failed || 0);
    const targetById = computed(() => Object.fromEntries(syncTargets.value.map(t => [t.id, t])));
    const selectedSet = computed(() => new Set(selectedIds.value));

    const activeFilterCount = computed(() => {
      let count = 0;
      if (search.value.trim()) count += 1;
      if (filterProvider.value) count += 1;
      if (filterSource.value) count += 1;
      if (filterScope.value !== 'all') count += 1;
      if (filterChannel.value) count += 1;
      if (filterTag.value) count += 1;
      if (filterTimeRange.value) count += 1;
      if (filterSyncStatus.value) count += 1;
      if (favoriteOnly.value) count += 1;
      return count;
    });

    function showNotice(message, action = null) {
      notice.value = message;
      noticeAction.value = action;
      clearTimeout(noticeTimer);
      if (message) {
        noticeTimer = setTimeout(() => {
          if (!disposed) {
            notice.value = '';
            noticeAction.value = null;
          }
        }, action ? 8000 : NOTICE_AUTO_HIDE_MS);
      }
    }

    function currentFilterQuery() {
      return {
        search: search.value.trim(),
        provider: filterProvider.value,
        source: filterSource.value,
        scope: filterScope.value === 'all' ? '' : filterScope.value,
        channelId: filterChannel.value,
        tag: filterTag.value,
        since: computeSince(filterTimeRange.value),
        syncStatus: filterSyncStatus.value,
        favorite: favoriteOnly.value ? true : undefined,
        sort: sort.value,
      };
    }

    function updatePrefs(patch) {
      if (patch.fitMode === 'cover' || patch.fitMode === 'contain') fitMode.value = patch.fitMode;
      if (patch.density && patch.density in DENSITY_MIN_WIDTH) density.value = patch.density;
      savePrefs({ fitMode: fitMode.value, density: density.value });
    }

    function revokeRpcUrl(id) {
      const existing = rpcUrls.value[id];
      if (!existing) return;
      try { URL.revokeObjectURL(existing.url); } catch {}
      const copy = { ...rpcUrls.value };
      delete copy[id];
      rpcUrls.value = copy;
    }

    function revokeAllRpcUrls() {
      for (const entry of Object.values(rpcUrls.value)) {
        try { URL.revokeObjectURL(entry.url); } catch {}
      }
      rpcUrls.value = {};
      rpcInFlight.clear();
    }

    async function ensureRpcImage(item) {
      if (!item || mediaMode.value !== 'rpc' || rpcUrls.value[item.id] || rpcInFlight.has(item.id)) return;
      rpcInFlight.add(item.id);
      try {
        const res = await send('image-gallery/image-data', { id: item.id });
        if (disposed) return;
        const blob = base64ToBlob(res.base64, res.mime);
        const url = URL.createObjectURL(blob);
        rpcUrls.value = {
          ...rpcUrls.value,
          [item.id]: { url, filename: res.filename || `image-gallery-${item.id}.${item.ext || 'png'}` },
        };
      } catch {
        // Keep placeholder if image was removed or request failed.
      } finally {
        rpcInFlight.delete(item.id);
      }
    }

    async function handleMediaError(item) {
      if (!item || mediaMode.value !== 'server' || resignedIds.has(item.id)) return;
      resignedIds.add(item.id);
      try {
        const res = await send('image-gallery/media-url', { id: item.id });
        if (disposed || !res?.mediaUrl) return;
        items.value = items.value.map(cur => (cur.id === item.id
          ? { ...cur, mediaUrl: res.mediaUrl, downloadUrl: res.downloadUrl || cur.downloadUrl }
          : cur));
      } catch {
        // Leave broken image gracefully if removed.
      }
    }

    function displayUrl(item) {
      if (!item) return '';
      if (mediaMode.value === 'server') return item.mediaUrl || '';
      return rpcUrls.value[item.id]?.url || '';
    }

    async function loadList(targetPage = page.value) {
      if (disposed) return;
      const reqId = ++listRequestSeq;
      loading.value = true;
      error.value = '';
      try {
        const res = await send('image-gallery/list', {
          page: targetPage,
          pageSize: pageSize.value,
          ...currentFilterQuery(),
        });
        if (disposed || reqId !== listRequestSeq) return;
        items.value = Array.isArray(res.items) ? res.items : [];
        total.value = Number(res.total || 0);
        page.value = Number(res.page || targetPage);
        pageSize.value = Number(res.pageSize || pageSize.value);
        mediaMode.value = res.mediaMode === 'rpc' ? 'rpc' : 'server';
        retentionConfigured.value = Boolean(res.retentionConfigured);
        facets.value = {
          providers: [], sources: [], platforms: [], channels: [], tags: [],
          ...(res.facets || {}),
        };
        stats.value = res.stats || stats.value;
        syncTargets.value = Array.isArray(res.syncTargets) ? res.syncTargets : [];
        resignedIds.clear();
        if (syncTargets.value.some(t => t.configError || t.counts?.failed > 0)) {
          syncPanelOpen.value = true;
        }
        if (!batchTargetId.value && enabledTargets.value.length === 1) {
          batchTargetId.value = enabledTargets.value[0].id;
        }
        hasNewUpdate.value = false;
        lastLoadedAt.value = Date.now();
        const rev = Number(store?.['image-gallery']?.revision || 0);
        if (rev > lastSeenRevision.value) lastSeenRevision.value = rev;
        if (mediaMode.value === 'rpc') {
          for (const item of items.value) void ensureRpcImage(item);
        }
        if (activeId.value && !items.value.some(item => item.id === activeId.value)) {
          activeId.value = '';
        }
      } catch (cause) {
        if (!disposed && reqId === listRequestSeq) error.value = formatError(cause);
      } finally {
        if (!disposed && reqId === listRequestSeq) loading.value = false;
      }
    }

    function scheduleSearch() {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { void loadList(1); }, 250);
    }

    function resetFilters() {
      search.value = '';
      filterProvider.value = '';
      filterSource.value = '';
      filterScope.value = 'all';
      filterChannel.value = '';
      filterTag.value = '';
      filterTimeRange.value = '';
      filterSyncStatus.value = '';
      favoriteOnly.value = false;
      sort.value = 'newest';
      void loadList(1);
    }

    function filterByTag(tag, event) {
      event?.stopPropagation?.();
      filterTag.value = tag;
      void loadList(1);
    }

    async function handleUploadFiles(fileList) {
      const files = [...(fileList || [])].filter(f => f && (!f.type || f.type.startsWith('image/')));
      if (!files.length || uploading.value) return;
      uploading.value = true;
      error.value = '';
      let added = 0;
      let dup = 0;
      let failed = 0;
      let lastErr = '';
      try {
        for (const file of files) {
          try {
            const base64 = await fileToBase64(file);
            const res = await send('image-gallery/upload', { base64, sync: false });
            if (res?.deduplicated) dup += 1;
            else added += 1;
          } catch (cause) {
            failed += 1;
            lastErr = formatError(cause);
          }
        }
        const summary = [
          added > 0 && `新增 ${added} 张`,
          dup > 0 && `去重跳过 ${dup} 张`,
          failed > 0 && `失败 ${failed} 张`,
        ].filter(Boolean).join('，');
        if (summary) showNotice(`上传完成：${summary}。`);
        if (failed > 0 && lastErr) error.value = `部分图片上传失败：${lastErr}`;
        if (added > 0 || dup > 0) await loadList(1);
      } finally {
        uploading.value = false;
      }
    }

    function triggerFilePick() {
      if (isMacKoishiShell()) {
        uploadDialogOpen.value = true;
        return;
      }
      const input = fileInputRef.value;
      if (input && typeof input.click === 'function') {
        input.click();
        return;
      }
      uploadDialogOpen.value = true;
    }

    function onDragEnter(event) {
      if (!hasTransferFiles(event?.dataTransfer)) return;
      event.preventDefault();
      dragDepth += 1;
      isDragOver.value = true;
    }

    function onDragOver(event) {
      if (!hasTransferFiles(event?.dataTransfer)) return;
      event.preventDefault();
    }

    function onDragLeave() {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) isDragOver.value = false;
    }

    function onDrop(event) {
      event.preventDefault();
      dragDepth = 0;
      isDragOver.value = false;
      uploadDialogOpen.value = false;
      const files = extractTransferImages(event?.dataTransfer);
      if (files.length) void handleUploadFiles(files);
    }

    function onPaste(event) {
      if (!pageActive || disposed) return;
      const files = extractTransferImages(event?.clipboardData);
      if (!files.length) return;
      event?.preventDefault?.();
      uploadDialogOpen.value = false;
      void handleUploadFiles(files);
    }

    async function toggleFavorite(item, event) {
      event?.stopPropagation?.();
      if (!item) return;
      try {
        const updated = await send('image-gallery/update', { id: item.id, favorite: !item.favorite });
        items.value = items.value.map(cur => (cur.id === item.id ? { ...cur, favorite: updated.favorite } : cur));
        stats.value = {
          ...stats.value,
          favoriteCount: Math.max(0, stats.value.favoriteCount + (updated.favorite ? 1 : -1)),
        };
      } catch (cause) {
        error.value = formatError(cause);
      }
    }

    function openLightbox(item) {
      activeId.value = item.id;
      tagInput.value = '';
      captionDraft.value = item.caption || '';
      activeDeleteConfirm.value = false;
      if (mediaMode.value === 'rpc') void ensureRpcImage(item);
    }

    function closeLightbox() {
      activeId.value = '';
      activeDeleteConfirm.value = false;
    }

    function stepLightbox(delta) {
      const idx = activeIndex.value;
      if (idx < 0 || !items.value.length) return;
      const nextIdx = (idx + delta + items.value.length) % items.value.length;
      openLightbox(items.value[nextIdx]);
    }

    async function saveTags(item, nextTags) {
      try {
        const updated = await send('image-gallery/update', { id: item.id, tags: nextTags });
        items.value = items.value.map(cur => (cur.id === item.id ? { ...cur, tags: updated.tags } : cur));
      } catch (cause) {
        error.value = formatError(cause);
      }
    }

    async function addTag(item) {
      const tag = tagInput.value.trim();
      if (!tag) return;
      const next = [...new Set([...(item.tags || []), tag])];
      tagInput.value = '';
      await saveTags(item, next);
    }

    async function removeTag(item, tag) {
      await saveTags(item, (item.tags || []).filter(t => t !== tag));
    }

    async function saveCaption(item) {
      if (!captionDirty.value) return;
      try {
        const updated = await send('image-gallery/update', { id: item.id, caption: captionDraft.value });
        items.value = items.value.map(cur => (cur.id === item.id ? { ...cur, caption: updated.caption } : cur));
        captionDraft.value = updated.caption || '';
        showNotice('已更新说明。');
      } catch (cause) {
        error.value = formatError(cause);
      }
    }

    async function exportLocal(ids = [], { single = false } = {}) {
      if (exporting.value) return;
      exporting.value = true;
      error.value = '';
      try {
        const hasIds = Array.isArray(ids) && ids.length > 0;
        const res = await send('image-gallery/export-local', {
          ...(hasIds ? { ids } : { filter: currentFilterQuery() }),
          destination: 'downloads',
          ...(single ? { single: true } : {}),
        });
        const savedPath = (single && res?.filePath) ? res.filePath : (res?.exportDir || '');
        const notes = [];
        if (res?.destinationMode === 'data-fallback') notes.push('下载目录无写入权限，已改为保存到实例数据目录');
        if (res?.skippedCount > 0) notes.push(`跳过 ${res.skippedCount} 张`);
        if (res?.truncated) notes.push('已按单次上限截取');
        const suffix = notes.length ? `（${notes.join('，')}）` : '';
        const text = single
          ? `已保存到本机：${savedPath}${suffix}`
          : `已导出 ${res?.exportedCount || 0} 张图片到本机目录：${savedPath}${suffix}`;
        showNotice(text, savedPath ? {
          label: '复制路径',
          onClick: () => { void handleCopy(savedPath, '路径'); },
        } : null);
      } catch (cause) {
        error.value = formatError(cause);
      } finally {
        exporting.value = false;
      }
    }

    async function exportZip(ids = []) {
      if (exporting.value) return;
      exporting.value = true;
      error.value = '';
      try {
        const hasIds = Array.isArray(ids) && ids.length > 0;
        const res = await send('image-gallery/export-zip', hasIds ? { ids } : { filter: currentFilterQuery() });
        if (res?.mode === 'url' && res.downloadUrl) {
          triggerDownloadUrl(res.downloadUrl, res.filename || 'image-gallery.zip');
        } else if (res?.mode === 'base64' && res.base64) {
          const blob = base64ToBlob(res.base64, 'application/zip');
          const url = URL.createObjectURL(blob);
          triggerDownloadUrl(url, res.filename || 'image-gallery.zip');
          setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 60000);
        }
        showNotice(`已开始打包下载 ${res?.count || 0} 张图片${res?.truncated ? '（已按上限截取）' : ''}。`);
      } catch (cause) {
        error.value = formatError(cause);
      } finally {
        exporting.value = false;
      }
    }

    async function downloadImage(item, event) {
      event?.stopPropagation?.();
      if (!item) return;
      if (isMacKoishiShell()) {
        await exportLocal([item.id], { single: true });
        return;
      }
      if (mediaMode.value === 'server' && item.downloadUrl) {
        triggerDownloadUrl(item.downloadUrl, `image-gallery-${item.id}.${item.ext || 'png'}`);
        return;
      }
      try {
        const cached = rpcUrls.value[item.id];
        if (cached) {
          triggerDownloadUrl(cached.url, cached.filename);
          return;
        }
        const res = await send('image-gallery/image-data', { id: item.id });
        const blob = base64ToBlob(res.base64, res.mime);
        const url = URL.createObjectURL(blob);
        triggerDownloadUrl(url, res.filename || `image-gallery-${item.id}.${item.ext || 'png'}`);
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 60000);
      } catch (cause) {
        error.value = formatError(cause);
      }
    }

    async function handleCopy(text, label, event) {
      event?.stopPropagation?.();
      try {
        await copyText(text);
        showNotice(`已复制${label}。`);
      } catch {
        error.value = `复制${label}失败，请手动选中复制。`;
      }
    }

    async function executeDelete(ids) {
      if (!ids.length) return;
      try {
        const res = await send('image-gallery/delete', { ids });
        for (const id of res.deletedIds || ids) revokeRpcUrl(id);
        confirmDeleteIds.value = [];
        activeDeleteConfirm.value = false;
        selectedIds.value = selectedIds.value.filter(id => !ids.includes(id));
        if (ids.includes(activeId.value)) activeId.value = '';
        showNotice(`已删除 ${res.deletedCount} 张图片。`);
        await loadList(page.value);
      } catch (cause) {
        error.value = formatError(cause);
      }
    }

    async function runPrune() {
      try {
        const res = await send('image-gallery/prune');
        if (res?.deletedCount > 0) {
          showNotice(`已清理 ${res.deletedCount} 张过期/超额图片，释放 ${formatBytes(res.freedBytes)}。`);
          await loadList(page.value);
        } else {
          showNotice('没有需要清理的过期或超额图片。');
        }
      } catch (cause) {
        error.value = formatError(cause);
      }
    }

    async function runSyncAction(payload, message) {
      try {
        const res = await send('image-gallery/sync-action', payload);
        if (Array.isArray(res.targets)) syncTargets.value = res.targets;
        if (message) showNotice(message);
        await loadList(page.value);
      } catch (cause) {
        error.value = formatError(cause);
      }
    }

    function toggleSelect(id, event) {
      event?.stopPropagation?.();
      if (selectedSet.value.has(id)) {
        selectedIds.value = selectedIds.value.filter(cur => cur !== id);
      } else {
        selectedIds.value = [...selectedIds.value, id];
      }
    }

    function toggleSelectPage() {
      const pageIds = items.value.map(item => item.id);
      const allSelected = pageIds.length > 0 && pageIds.every(id => selectedSet.value.has(id));
      if (allSelected) {
        selectedIds.value = selectedIds.value.filter(id => !pageIds.includes(id));
      } else {
        selectedIds.value = [...new Set([...selectedIds.value, ...pageIds])];
      }
    }

    const onKeydown = event => {
      if (!pageActive || disposed) return;
      if (event.key === 'Escape' && !activeId.value && uploadDialogOpen.value) {
        uploadDialogOpen.value = false;
        return;
      }
      if (!activeId.value) return;
      const tag = event.target?.tagName?.toLowerCase?.() || '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (event.key === 'Escape') closeLightbox();
      else if (event.key === 'ArrowLeft') stepLightbox(-1);
      else if (event.key === 'ArrowRight') stepLightbox(1);
      else if (event.key === 'f' || event.key === 'F') {
        if (activeImage.value) void toggleFavorite(activeImage.value);
      }
    };

    watch(() => store?.['image-gallery']?.revision, rev => {
      const next = Number(rev || 0);
      if (next > lastSeenRevision.value && !loading.value) {
        hasNewUpdate.value = true;
      }
    });

    onMounted(() => {
      pageActive = true;
      ensureStyles();
      if (typeof window !== 'undefined') {
        window.addEventListener('keydown', onKeydown);
        window.addEventListener('paste', onPaste);
      }
      void loadList(1);
    });
    onActivated(() => {
      pageActive = true;
      ensureStyles();
      const stale = Date.now() - lastLoadedAt.value > ACTIVATED_STALE_MS;
      if (!loading.value && (!items.value.length || hasNewUpdate.value || stale)) {
        void loadList(page.value);
      }
    });
    onDeactivated(() => {
      pageActive = false;
      dragDepth = 0;
      isDragOver.value = false;
    });
    onUnmounted(() => {
      disposed = true;
      pageActive = false;
      clearTimeout(searchTimer);
      clearTimeout(noticeTimer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeydown);
        window.removeEventListener('paste', onPaste);
      }
      revokeAllRpcUrls();
    });

    const renderSyncPanel = () => {
      if (!syncTargets.value.length) return null;
      const summary = `${enabledTargets.value.length}/${syncTargets.value.length} 个目标启用`;
      return h('section', { class: 'ig-panel' }, [
        h('div', {
          class: 'ig-panel-head',
          onClick: () => { syncPanelOpen.value = !syncPanelOpen.value; },
        }, [
          h('div', { class: 'ig-title-row' }, [
            h('strong', '外部同步目标'),
            uiTag(summary, 'info'),
            failedTotal.value > 0 && uiTag(`失败 ${failedTotal.value}`, 'danger'),
            stats.value.syncCounts?.pending > 0 && uiTag(`待传 ${stats.value.syncCounts.pending}`, 'warning'),
          ]),
          h('span', { style: 'font-size: 12px; color: var(--ig-muted);' }, syncPanelOpen.value ? '收起' : '展开'),
        ]),
        syncPanelOpen.value && h('div', { class: 'ig-panel-body' }, [
          ...syncTargets.value.map(target => h('div', { key: target.id, class: 'ig-target-row' }, [
            h('div', { class: 'ig-target-info' }, [
              h('div', { class: 'ig-target-title' }, [
                h('span', target.name),
                uiTag(TARGET_TYPE_LABELS[target.type] || target.type, 'info'),
                uiTag(target.configError ? '配置异常' : (target.enabled ? '已启用' : '已停用'),
                  target.configError ? 'danger' : (target.enabled ? 'success' : 'info')),
              ]),
              target.endpoint && h('div', { class: 'ig-target-sub' }, target.endpoint),
              target.filterSummary && h('div', { class: 'ig-target-filter' }, `过滤范围：${target.filterSummary}`),
              target.configError && h('div', { class: 'ig-target-error' }, target.configError),
              !target.configError && target.lastError && h('div', { class: 'ig-target-error' }, `最近失败：${target.lastError}`),
            ]),
            h('div', { class: 'ig-actions' }, [
              h('span', { style: 'font-size: 12px; color: var(--ig-muted);' },
                `已同步 ${target.counts?.synced || 0} · 待传 ${target.counts?.pending || 0} · 失败 ${target.counts?.failed || 0}`),
              (target.counts?.failed || 0) > 0 && uiBtn('重试失败', () =>
                runSyncAction({ action: 'retry-all-failed', targetId: target.id }, `已重新入队「${target.name}」的失败任务。`),
              { size: 'small' }),
            ]),
          ])),
          failedTotal.value > 0 && h('div', { style: 'display: flex; justify-content: flex-end;' }, [
            uiBtn('重试全部失败', () => runSyncAction({ action: 'retry-all-failed' }, '已重新入队全部失败任务。'), { type: 'warning', size: 'small' }),
          ]),
        ]),
      ]);
    };

    const renderFilters = () => h('section', { class: 'ig-filters' }, [
      h('input', {
        class: 'ig-input ig-search',
        type: 'search',
        value: search.value,
        placeholder: '搜索提示词、说明、标签或频道',
        onInput: event => { search.value = event.target.value; scheduleSearch(); },
      }),
      h('select', {
        class: 'ig-select',
        value: filterProvider.value,
        onChange: event => { filterProvider.value = event.target.value; void loadList(1); },
      }, [
        h('option', { value: '' }, '全部模型'),
        ...facets.value.providers.map(p => h('option', { key: p, value: p }, p)),
      ]),
      h('select', {
        class: 'ig-select',
        value: filterSource.value,
        onChange: event => { filterSource.value = event.target.value; void loadList(1); },
      }, [
        h('option', { value: '' }, '全部来源'),
        ...facets.value.sources.map(s => h('option', { key: s, value: s }, s)),
      ]),
      h('select', {
        class: 'ig-select',
        value: filterScope.value,
        onChange: event => { filterScope.value = event.target.value; void loadList(1); },
      }, [
        h('option', { value: 'all' }, '群聊与私聊'),
        h('option', { value: 'group' }, '仅群聊'),
        h('option', { value: 'direct' }, '仅私聊'),
      ]),
      h('select', {
        class: 'ig-select',
        value: filterChannel.value,
        onChange: event => { filterChannel.value = event.target.value; void loadList(1); },
      }, [
        h('option', { value: '' }, '全部频道'),
        ...facets.value.channels.map(c => h('option', { key: c, value: c }, c)),
      ]),
      facets.value.tags?.length > 0 && h('select', {
        class: 'ig-select',
        value: filterTag.value,
        onChange: event => { filterTag.value = event.target.value; void loadList(1); },
      }, [
        h('option', { value: '' }, '全部标签'),
        ...facets.value.tags.map(t => h('option', { key: t, value: t }, `#${t}`)),
      ]),
      h('select', {
        class: 'ig-select',
        value: filterTimeRange.value,
        onChange: event => { filterTimeRange.value = event.target.value; void loadList(1); },
      }, [
        h('option', { value: '' }, '全部时间'),
        h('option', { value: 'today' }, '今天'),
        h('option', { value: '7d' }, '近 7 天'),
        h('option', { value: '30d' }, '近 30 天'),
      ]),
      syncTargets.value.length > 0 && h('select', {
        class: 'ig-select',
        value: filterSyncStatus.value,
        onChange: event => { filterSyncStatus.value = event.target.value; void loadList(1); },
      }, [
        h('option', { value: '' }, '全部同步状态'),
        h('option', { value: 'synced' }, '已同步'),
        h('option', { value: 'pending' }, '待同步'),
        h('option', { value: 'failed' }, '同步失败'),
        h('option', { value: 'ignored' }, '已忽略'),
        h('option', { value: 'none' }, '未加入同步'),
      ]),
      h('select', {
        class: 'ig-select',
        value: sort.value,
        onChange: event => { sort.value = event.target.value; void loadList(1); },
      }, [
        h('option', { value: 'newest' }, '最新优先'),
        h('option', { value: 'oldest' }, '最早优先'),
        h('option', { value: 'largest' }, '体积最大'),
      ]),
      h('button', {
        type: 'button',
        class: ['ig-toggle-btn', favoriteOnly.value && 'is-active'].filter(Boolean),
        'aria-pressed': String(favoriteOnly.value),
        onClick: () => { favoriteOnly.value = !favoriteOnly.value; void loadList(1); },
      }, favoriteOnly.value ? '★ 仅看收藏' : '☆ 仅看收藏'),
      uiBtn(activeFilterCount.value > 0 ? `重置筛选 (${activeFilterCount.value})` : '重置筛选', resetFilters, {
        size: 'small',
        disabled: activeFilterCount.value === 0,
      }),
      h('div', { class: 'ig-view-controls' }, [
        uiBtn(fitMode.value === 'cover' ? '完整原图' : '填充裁切', () =>
          updatePrefs({ fitMode: fitMode.value === 'cover' ? 'contain' : 'cover' }), { size: 'small' }),
        h('select', {
          class: 'ig-select',
          'aria-label': '网格密度',
          value: density.value,
          onChange: event => updatePrefs({ density: event.target.value }),
        }, DENSITY_OPTIONS.map(([val, label]) => h('option', { key: val, value: val }, label))),
      ]),
    ]);

    const renderBatchBar = () => {
      if (!batchMode.value && !selectedIds.value.length) return null;
      const selectedCount = selectedIds.value.length;
      const exportDisabled = exporting.value || (selectedCount === 0 && total.value === 0);
      const localLabel = selectedCount > 0
        ? `导出到本地 (${selectedCount})`
        : `导出全部到本地 (${total.value})`;
      const zipLabel = selectedCount > 0
        ? `打包下载 (${selectedCount})`
        : `打包下载全部 (${total.value})`;
      return h('section', { class: 'ig-batch' }, [
        h('div', { class: 'ig-batch-group' }, [
          h('strong', `已选 ${selectedCount} 张`),
          uiBtn('全选当前页', toggleSelectPage, { size: 'small' }),
          uiBtn('清空选择', () => { selectedIds.value = []; confirmDeleteIds.value = []; }, { size: 'small' }),
        ]),
        h('div', { class: 'ig-batch-group' }, [
          isMacKoishiShell()
            ? uiBtn(exporting.value ? '导出中…' : localLabel, () => exportLocal(selectedIds.value), {
              type: 'primary',
              size: 'small',
              disabled: exportDisabled,
              loading: exporting.value,
            })
            : uiBtn(exporting.value ? '打包中…' : zipLabel, () => exportZip(selectedIds.value), {
              type: 'primary',
              size: 'small',
              disabled: exportDisabled,
              loading: exporting.value,
            }),
          !isMacKoishiShell() && uiBtn(exporting.value ? '导出中…' : localLabel, () => exportLocal(selectedIds.value), {
            size: 'small',
            disabled: exportDisabled,
          }),
          enabledTargets.value.length > 0 && h('select', {
            class: 'ig-select',
            value: batchTargetId.value,
            onChange: event => { batchTargetId.value = event.target.value; },
          }, [
            h('option', { value: '' }, '推送到全部启用目标'),
            ...enabledTargets.value.map(t => h('option', { key: t.id, value: t.id }, t.name)),
          ]),
          enabledTargets.value.length > 0 && uiBtn('推送所选', () =>
            runSyncAction(
              { action: 'sync-images', imageIds: selectedIds.value, targetId: batchTargetId.value || undefined },
              `已加入 ${selectedIds.value.length} 张图片的同步队列。`,
            ), { size: 'small', disabled: !selectedIds.value.length }),
          uiBtn('批量删除', () => { confirmDeleteIds.value = [...selectedIds.value]; }, { type: 'danger', size: 'small', disabled: !selectedIds.value.length }),
        ]),
      ]);
    };

    const renderCard = item => {
      const url = displayUrl(item);
      const syncBadge = imageSyncSummary(item);
      const selected = selectedSet.value.has(item.id);
      return h('article', { key: item.id, class: ['ig-card', selected && 'is-selected'].filter(Boolean) }, [
        h('div', { class: 'ig-thumb-wrap', onClick: () => (batchMode.value ? toggleSelect(item.id) : openLightbox(item)) }, [
          url
            ? h('img', {
              class: ['ig-thumb', fitMode.value === 'contain' && 'is-contain'].filter(Boolean),
              src: url,
              alt: item.caption || item.prompt || item.id,
              loading: 'lazy',
              onError: () => { void handleMediaError(item); },
            })
            : h('span', { class: 'ig-thumb-placeholder' }, mediaMode.value === 'rpc' ? '加载图片中…' : '预览不可用'),
          h('div', { class: 'ig-card-top-left' }, [
            batchMode.value && h('input', {
              type: 'checkbox',
              class: 'ig-select-box',
              checked: selected,
              onClick: event => toggleSelect(item.id, event),
            }),
            h('span', { class: 'ig-pill' }, item.provider),
            syncBadge && h('span', { class: ['ig-pill', syncBadge.cls] }, syncBadge.label),
          ]),
          h('div', { class: 'ig-card-top-right' }, [
            h('button', {
              type: 'button',
              class: ['ig-icon-btn', item.favorite && 'is-fav'].filter(Boolean),
              title: item.favorite ? '取消收藏' : '收藏',
              onClick: event => toggleFavorite(item, event),
            }, item.favorite ? '★' : '☆'),
          ]),
          h('div', { class: 'ig-card-quick' }, [
            item.prompt && h('button', {
              type: 'button',
              class: 'ig-icon-btn',
              title: '复制提示词',
              onClick: event => handleCopy(item.prompt, '提示词', event),
            }, '⧉'),
            h('button', {
              type: 'button',
              class: 'ig-icon-btn',
              title: '下载原图',
              onClick: event => downloadImage(item, event),
            }, '↓'),
          ]),
        ]),
        h('div', { class: 'ig-card-body' }, [
          h('div', { class: 'ig-card-caption', title: item.caption || item.prompt || '' },
            item.caption || item.prompt || `无说明 · ${item.source}`),
          h('div', { class: 'ig-card-meta' }, [
            h('span', `${item.width}×${item.height} · ${formatBytes(item.size)}`),
            h('span', formatShortTime(item.createdAt)),
          ]),
          item.tags?.length > 0 && h('div', { class: 'ig-tags' },
            item.tags.slice(0, 3).map(tag => h('button', {
              key: tag,
              type: 'button',
              class: 'ig-tag ig-tag--clickable',
              title: `按标签 #${tag} 筛选`,
              onClick: event => filterByTag(tag, event),
            }, `#${tag}`))),
        ]),
      ]);
    };

    const renderLightbox = () => {
      const item = activeImage.value;
      if (!item) return null;
      const url = displayUrl(item);
      const syncs = Array.isArray(item.syncs) ? item.syncs : [];
      return h('div', {
        class: 'ig-modal-backdrop',
        onClick: event => { if (event.target === event.currentTarget) closeLightbox(); },
      }, [
        h('div', { class: 'ig-modal', role: 'dialog', 'aria-modal': 'true' }, [
          h('div', { class: 'ig-modal-media' }, [
            url
              ? h('img', {
                class: 'ig-modal-img',
                src: url,
                alt: item.caption || item.prompt || item.id,
                onError: () => { void handleMediaError(item); },
              })
              : h('span', { class: 'ig-thumb-placeholder' }, '加载原图中…'),
            items.value.length > 1 && h('button', {
              type: 'button',
              class: 'ig-nav-btn ig-nav-btn--prev',
              'aria-label': '上一张',
              onClick: () => stepLightbox(-1),
            }, '‹'),
            items.value.length > 1 && h('button', {
              type: 'button',
              class: 'ig-nav-btn ig-nav-btn--next',
              'aria-label': '下一张',
              onClick: () => stepLightbox(1),
            }, '›'),
            h('span', { class: 'ig-modal-counter' }, `${activeIndex.value + 1} / ${items.value.length}`),
          ]),
          h('aside', { class: 'ig-modal-side' }, [
            h('div', { style: 'display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;' }, [
              h('strong', `图片 ${item.id}`),
              h('div', { class: 'ig-actions' }, [
                uiBtn(item.favorite ? '已收藏 ★' : '收藏 ☆', () => toggleFavorite(item), { size: 'small' }),
                uiBtn('下载原图', () => downloadImage(item), { size: 'small', type: 'primary' }),
                uiBtn('关闭', closeLightbox, { size: 'small' }),
              ]),
            ]),
            h('div', { style: 'display: flex; flex-direction: column; gap: 4px;' }, [
              h('div', { class: 'ig-detail-row' }, [h('span', { class: 'ig-detail-label' }, '模型 / 来源'), h('span', `${item.provider} / ${item.source}`)]),
              h('div', { class: 'ig-detail-row' }, [h('span', { class: 'ig-detail-label' }, '场景'), h('span', item.isDirect ? '私聊' : `群聊 ${item.channelId || ''}`)]),
              h('div', { class: 'ig-detail-row' }, [h('span', { class: 'ig-detail-label' }, '尺寸 / 大小'), h('span', `${item.width}×${item.height} · ${formatBytes(item.size)}`)]),
              h('div', { class: 'ig-detail-row' }, [h('span', { class: 'ig-detail-label' }, '采集时间'), h('span', formatTime(item.createdAt))]),
              item.jobId && h('div', { class: 'ig-detail-row' }, [h('span', { class: 'ig-detail-label' }, '任务编号'), h('code', item.jobId)]),
            ]),
            item.prompt && h('div', [
              h('div', { style: 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;' }, [
                h('span', { class: 'ig-section-title', style: 'margin: 0;' }, '提示词'),
                uiBtn('复制提示词', () => handleCopy(item.prompt, '提示词'), { size: 'small' }),
              ]),
              h('div', { class: 'ig-text-box' }, item.prompt),
            ]),
            h('div', [
              h('div', { style: 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;' }, [
                h('span', { class: 'ig-section-title', style: 'margin: 0;' }, '说明'),
                item.caption && uiBtn('复制说明', () => handleCopy(item.caption, '说明'), { size: 'small' }),
              ]),
              h('div', { style: 'display: flex; gap: 6px;' }, [
                h('input', {
                  class: 'ig-input',
                  style: 'flex: 1;',
                  value: captionDraft.value,
                  placeholder: '添加图片说明',
                  onInput: event => { captionDraft.value = event.target.value; },
                  onKeydown: event => { if (event.key === 'Enter') void saveCaption(item); },
                }),
                uiBtn('保存', () => saveCaption(item), { size: 'small', disabled: !captionDirty.value }),
              ]),
            ]),
            h('div', [
              h('p', { class: 'ig-section-title' }, '标签'),
              h('div', { class: 'ig-tags', style: 'margin-bottom: 6px;' },
                (item.tags || []).map(tag => h('span', { key: tag, class: 'ig-tag' }, [
                  `#${tag}`,
                  h('button', {
                    type: 'button',
                    style: 'border: none; background: transparent; color: inherit; cursor: pointer; padding: 0;',
                    onClick: () => removeTag(item, tag),
                  }, '×'),
                ]))),
              h('div', { style: 'display: flex; gap: 6px;' }, [
                h('input', {
                  class: 'ig-input',
                  style: 'flex: 1;',
                  value: tagInput.value,
                  placeholder: '输入标签后回车',
                  onInput: event => { tagInput.value = event.target.value; },
                  onKeydown: event => { if (event.key === 'Enter') void addTag(item); },
                }),
                uiBtn('添加', () => addTag(item), { size: 'small' }),
              ]),
            ]),
            (syncs.length > 0 || enabledTargets.value.length > 0) && h('div', [
              h('p', { class: 'ig-section-title' }, '外部同步'),
              h('div', { style: 'display: flex; flex-direction: column; gap: 6px;' }, [
                ...syncs.map(record => {
                  const target = targetById.value[record.targetId];
                  return h('div', { key: record.id, class: 'ig-sync-item' }, [
                    h('div', { style: 'display: flex; justify-content: space-between; align-items: center; gap: 6px;' }, [
                      h('strong', target?.name || record.targetId),
                      uiTag(SYNC_STATUS_LABELS[record.status] || record.status, SYNC_STATUS_TYPES[record.status] || 'info'),
                    ]),
                    record.remoteUrl && h('a', { href: record.remoteUrl, target: '_blank', rel: 'noopener noreferrer', class: 'ig-link' }, record.remoteUrl),
                    record.lastError && h('div', { class: 'ig-target-error' }, record.lastError),
                    (record.status === 'failed' || record.status === 'ignored') && h('div', { class: 'ig-actions' }, [
                      uiBtn('重试', () => runSyncAction({ action: 'retry', syncId: record.id }, '已重新加入同步队列。'), { size: 'small' }),
                      record.status === 'failed' && uiBtn('忽略', () => runSyncAction({ action: 'ignore', syncId: record.id }, '已忽略该条失败记录。'), { size: 'small' }),
                    ]),
                  ]);
                }),
                enabledTargets.value.length > 0 && h('div', { class: 'ig-actions' },
                  enabledTargets.value
                    .filter(t => !syncs.some(s => s.targetId === t.id && s.status !== 'ignored'))
                    .map(t => uiBtn(`推送至 ${t.name}`, () =>
                      runSyncAction({ action: 'sync-images', imageIds: [item.id], targetId: t.id }, `已加入「${t.name}」同步队列。`), { size: 'small' }))),
              ]),
            ]),
            h('div', { style: 'margin-top: auto; padding-top: 8px; border-top: 1px solid var(--ig-border);' }, [
              !activeDeleteConfirm.value
                ? uiBtn('删除图片', () => { activeDeleteConfirm.value = true; }, { type: 'danger', size: 'small' })
                : uiAlert('warning', '确认删除此图片及本地文件？此操作不可撤销。', {
                  actions: [
                    uiBtn('确认删除', () => executeDelete([item.id]), { type: 'danger', size: 'small' }),
                    uiBtn('取消', () => { activeDeleteConfirm.value = false; }, { size: 'small' }),
                  ],
                }),
              h('div', { class: 'ig-shortcut-hint' }, '← → 切换 · F 收藏 · Esc 关闭'),
            ]),
          ]),
        ]),
      ]);
    };

    const renderUploadDialog = () => {
      if (!uploadDialogOpen.value) return null;
      const pageUrl = typeof window !== 'undefined' ? window.location?.href || '' : '';
      return h('div', {
        class: 'ig-modal-backdrop',
        onClick: event => { if (event.target === event.currentTarget) uploadDialogOpen.value = false; },
      }, [
        h('div', { class: 'ig-upload-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': '上传图片到画廊' }, [
          h('h2', { class: 'ig-upload-title' }, '上传图片到画廊'),
          h('div', { class: 'ig-upload-dropzone' }, '将图片从访达拖到此处，或截图后按 ⌘V / Ctrl+V 粘贴上传'),
          h('p', { class: 'ig-upload-hint' },
            'macOS 版 Koishi 桌面端内置 WebView 不支持系统文件选择框。你可以直接拖入或粘贴图片，也可以复制页面地址在浏览器打开选文件。'),
          h('div', { class: 'ig-upload-footer' }, [
            pageUrl && uiBtn('复制页面地址', () => handleCopy(pageUrl, '页面地址'), { size: 'small' }),
            uiBtn('关闭', () => { uploadDialogOpen.value = false; }, { type: 'primary', size: 'small' }),
          ]),
        ]),
      ]);
    };

    const renderEmpty = () => {
      if (loading.value) {
        return h('section', { class: 'ig-empty' }, [h('span', '正在加载画廊…')]);
      }
      if (activeFilterCount.value > 0) {
        return h('section', { class: 'ig-empty' }, [
          h('span', '没有符合当前筛选条件的图片。'),
          uiBtn('清空筛选', resetFilters, { type: 'primary', size: 'small' }),
        ]);
      }
      return h('section', { class: 'ig-empty' }, [
        h('span', '画廊还是空的。启用 chatgpt-bridge 生成图片后会自动归档到这里，也可以点击、拖入或按 ⌘V 粘贴图片上传。'),
        uiBtn('上传图片', triggerFilePick, { type: 'primary', size: 'small', loading: uploading.value }),
      ]);
    };

    return () => {
      const alerts = [
        hasNewUpdate.value && uiAlert('info', '检测到画廊有新图片或同步状态更新，点击刷新查看最新内容。', {
          actions: [uiBtn('立即刷新', () => loadList(1), { type: 'primary', size: 'small' })],
        }),
        confirmDeleteIds.value.length > 0 && uiAlert('warning', `确认删除选中的 ${confirmDeleteIds.value.length} 张图片及本地文件？此操作不可撤销。`, {
          actions: [
            uiBtn('确认删除', () => executeDelete(confirmDeleteIds.value), { type: 'danger', size: 'small' }),
            uiBtn('取消', () => { confirmDeleteIds.value = []; }, { size: 'small' }),
          ],
        }),
        notice.value && uiAlert('success', notice.value, {
          closable: true,
          onClose: () => { notice.value = ''; noticeAction.value = null; },
          actions: noticeAction.value
            ? [uiBtn(noticeAction.value.label, noticeAction.value.onClick, { size: 'small' })]
            : undefined,
        }),
        error.value && uiAlert('error', error.value, { closable: true, onClose: () => { error.value = ''; } }),
      ].filter(Boolean);

      return el('k-layout', {}, {
        default: () => el('el-scrollbar', { height: '100%', always: true }, {
          default: () => h('div', {
            class: ['ig-page', isDragOver.value && 'is-drag-over'].filter(Boolean),
            onDragenter: onDragEnter,
            onDragover: onDragOver,
            onDragleave: onDragLeave,
            onDrop,
          }, [
            h('input', {
              ref: node => { fileInputRef.value = node; },
              type: 'file',
              accept: 'image/png,image/jpeg,image/webp,image/gif',
              multiple: true,
              style: 'display: none;',
              onChange: event => {
                const files = event?.target?.files;
                if (files?.length) void handleUploadFiles(files);
                if (event?.target) event.target.value = '';
              },
            }),
            h('header', { class: 'ig-header' }, [
              h('div', [
                h('div', { class: 'ig-title-row' }, [
                  h('h1', { class: 'ig-title' }, '图片画廊'),
                  uiTag(mediaMode.value === 'server' ? '签名直链' : 'RPC 预览', 'info'),
                  failedTotal.value > 0 && uiTag(`同步失败 ${failedTotal.value}`, 'danger'),
                ]),
                h('p', { class: 'ig-subtitle' },
                  `共 ${stats.value.totalImages} 张 · 占用 ${formatBytes(stats.value.totalBytes)} · 收藏 ${stats.value.favoriteCount} 张`),
              ]),
              h('div', { class: 'ig-actions' }, [
                uiBtn(uploading.value ? '上传中…' : '上传图片', triggerFilePick, { disabled: uploading.value, loading: uploading.value }),
                retentionConfigured.value && uiBtn('清理过期', runPrune, { disabled: loading.value }),
                uiBtn(loading.value ? '刷新中…' : '刷新', () => loadList(page.value), { disabled: loading.value, loading: loading.value }),
                uiBtn(batchMode.value ? '退出批量' : '批量操作', () => {
                  batchMode.value = !batchMode.value;
                  if (!batchMode.value) { selectedIds.value = []; confirmDeleteIds.value = []; }
                }),
                enabledTargets.value.length > 0 && uiBtn('立即同步', () => runSyncAction({ action: 'flush' }, '已触发外部同步。'), { type: 'primary' }),
              ]),
            ]),
            alerts.length > 0 && h('div', { class: 'ig-alerts' }, alerts),
            renderSyncPanel(),
            renderFilters(),
            renderBatchBar(),
            items.value.length > 0
              ? h('section', {
                class: 'ig-grid',
                style: `--ig-card-min: ${DENSITY_MIN_WIDTH[density.value] || '224px'};`,
              }, items.value.map(renderCard))
              : renderEmpty(),
            total.value > pageSize.value && h('nav', { class: 'ig-pagination' }, [
              uiBtn('上一页', () => loadList(page.value - 1), { disabled: page.value <= 1 || loading.value, size: 'small' }),
              h('span', `第 ${page.value} / ${totalPages.value} 页（共 ${total.value} 张）`),
              uiBtn('下一页', () => loadList(page.value + 1), { disabled: page.value >= totalPages.value || loading.value, size: 'small' }),
            ]),
            renderLightbox(),
            renderUploadDialog(),
          ]),
        }),
      });
    };
  },
};

export default ctx => {
  ctx.page({ name: '图片画廊', path: '/image-gallery', authority: 4, component: ImageGalleryPage });
};
