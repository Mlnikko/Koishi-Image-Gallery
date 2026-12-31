import { h, ref, computed, watch, onMounted, onUnmounted, onActivated, onDeactivated, resolveComponent } from 'vue';
import { send, store } from '@koishijs/client';

const STYLE_ELEMENT_ID = 'image-gallery-styles';
const PREFS_STORAGE_KEY = 'koishi-image-gallery:prefs';
const NOTICE_AUTO_HIDE_MS = 3500;
const ACTIVATED_STALE_MS = 30 * 1000;

const DENSITY_OPTIONS = [
  ['compact', '紧凑', '172px'],
  ['standard', '标准', '232px'],
  ['large', '大图', '308px'],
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

const PROVIDER_LABELS = {
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  manual: '手动上传',
  unknown: '未知模型',
};

const SOURCE_LABELS = {
  'console-upload': '控制台上传',
  chat: '对话',
  coser: 'Coser',
  manual: '手动',
};

const SYNC_STATUS_LABELS = {
  pending: '待同步',
  synced: '已同步',
  failed: '失败',
  ignored: '已忽略',
};

const SYNC_FILTER_LABELS = {
  synced: '已同步',
  pending: '待同步',
  failed: '同步失败',
  ignored: '已忽略',
  none: '未加入同步',
};

const TIME_RANGE_LABELS = {
  today: '今天',
  '7d': '近 7 天',
  '30d': '近 30 天',
};

const SCOPE_LABELS = {
  group: '仅群聊',
  direct: '仅私聊',
};

const SYNC_STATUS_TYPES = {
  pending: 'warning',
  synced: 'success',
  failed: 'danger',
  ignored: 'info',
};

const ICON_PATHS = {
  upload: [
    ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
    ['polyline', { points: '17 8 12 3 7 8' }],
    ['line', { x1: 12, y1: 3, x2: 12, y2: 15 }],
  ],
  refresh: [
    ['path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' }],
    ['polyline', { points: '21 3 21 9 15 9' }],
  ],
  checkSquare: [
    ['rect', { x: 3, y: 3, width: 18, height: 18, rx: 3 }],
    ['polyline', { points: '8.5 12 11 14.5 15.5 9.5' }],
  ],
  sync: [
    ['polyline', { points: '23 4 23 10 17 10' }],
    ['polyline', { points: '1 20 1 14 7 14' }],
    ['path', { d: 'M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15' }],
  ],
  search: [
    ['circle', { cx: 11, cy: 11, r: 7 }],
    ['line', { x1: 20, y1: 20, x2: 16.2, y2: 16.2 }],
  ],
  sliders: [
    ['line', { x1: 4, y1: 21, x2: 4, y2: 14 }],
    ['line', { x1: 4, y1: 10, x2: 4, y2: 3 }],
    ['line', { x1: 12, y1: 21, x2: 12, y2: 12 }],
    ['line', { x1: 12, y1: 8, x2: 12, y2: 3 }],
    ['line', { x1: 20, y1: 21, x2: 20, y2: 16 }],
    ['line', { x1: 20, y1: 12, x2: 20, y2: 3 }],
    ['line', { x1: 2, y1: 14, x2: 6, y2: 14 }],
    ['line', { x1: 10, y1: 8, x2: 14, y2: 8 }],
    ['line', { x1: 18, y1: 16, x2: 22, y2: 16 }],
  ],
  star: [
    ['polygon', { points: '12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.7 12 17.6 6.2 20.7 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8' }],
  ],
  download: [
    ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
    ['polyline', { points: '7 10 12 15 17 10' }],
    ['line', { x1: 12, y1: 15, x2: 12, y2: 3 }],
  ],
  copy: [
    ['rect', { x: 9, y: 9, width: 12, height: 12, rx: 2 }],
    ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }],
  ],
  trash: [
    ['polyline', { points: '3 6 5 6 21 6' }],
    ['path', { d: 'M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2' }],
    ['path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }],
  ],
  chevronLeft: [['polyline', { points: '15 18 9 12 15 6' }]],
  chevronRight: [['polyline', { points: '9 18 15 12 9 6' }]],
  chevronDown: [['polyline', { points: '6 9 12 15 18 9' }]],
  close: [
    ['line', { x1: 18, y1: 6, x2: 6, y2: 18 }],
    ['line', { x1: 6, y1: 6, x2: 18, y2: 18 }],
  ],
  fitContain: [
    ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
    ['rect', { x: 7, y: 8, width: 10, height: 8, rx: 1 }],
  ],
  fitCover: [
    ['polyline', { points: '15 3 21 3 21 9' }],
    ['polyline', { points: '9 21 3 21 3 15' }],
    ['line', { x1: 21, y1: 3, x2: 14, y2: 10 }],
    ['line', { x1: 3, y1: 21, x2: 10, y2: 14 }],
  ],
  image: [
    ['rect', { x: 3, y: 3, width: 18, height: 18, rx: 3 }],
    ['circle', { cx: 8.5, cy: 8.5, r: 1.5 }],
    ['polyline', { points: '21 15 16 10 5 21' }],
  ],
  externalLink: [
    ['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }],
    ['polyline', { points: '15 3 21 3 21 9' }],
    ['line', { x1: 10, y1: 14, x2: 21, y2: 3 }],
  ],
  broom: [
    ['path', { d: 'M19 5l-7 7' }],
    ['path', { d: 'M5 19l4-4' }],
    ['path', { d: 'M7 13l4 4-3 4H4v-4l3-4z' }],
  ],
};

function icon(name, opts = {}) {
  const shapes = ICON_PATHS[name];
  if (!shapes) return null;
  const size = opts.size || 15;
  return h('svg', {
    class: ['ig-icon', opts.spin && 'is-spin', opts.class].filter(Boolean),
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: opts.filled ? 'currentColor' : 'none',
    stroke: 'currentColor',
    'stroke-width': opts.strokeWidth || 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }, shapes.map(([tag, attrs]) => h(tag, attrs)));
}

const CSS_TEXT = `
.ig-page {
  --ig-border: var(--k-color-border, var(--k-color-divider, rgba(255, 255, 255, 0.1)));
  --ig-border-strong: color-mix(in srgb, var(--ig-text) 20%, transparent);
  --ig-surface: var(--k-card-bg, var(--bg2, #25252a));
  --ig-inset: var(--bg1, var(--k-side-bg, #1c1c21));
  --ig-hover: var(--k-hover-bg, var(--bg3, rgba(255, 255, 255, 0.065)));
  --ig-text: var(--fg1, var(--el-text-color-primary, #e6e6ee));
  --ig-heading: var(--fg0, var(--fg1, #f5f5f9));
  --ig-muted: var(--fg2, var(--el-text-color-secondary, #9c9ca8));
  --ig-accent: var(--k-color-primary, var(--primary, #6b63ff));
  --ig-accent-soft: color-mix(in srgb, var(--ig-accent) 14%, transparent);
  --ig-ok: var(--k-color-success, var(--success, #46c176));
  --ig-warn: var(--k-color-warning, var(--warning, #e5a33c));
  --ig-danger: var(--k-color-danger, var(--danger, #f26868));
  position: relative;
  max-width: 1520px;
  margin: 0 auto;
  padding: 18px 24px 56px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--ig-text);
  caret-color: var(--ig-accent);
  box-sizing: border-box;
  min-height: 100%;
}
.ig-page *, .ig-page *::before, .ig-page *::after { box-sizing: border-box; }
.ig-page ::selection { background: color-mix(in srgb, var(--ig-accent) 32%, transparent); color: var(--ig-heading); }
.ig-icon { display: block; flex-shrink: 0; }
.ig-icon.is-spin { animation: ig-spin 900ms linear infinite; }
@keyframes ig-spin { to { transform: rotate(360deg); } }
@keyframes ig-pulse {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 0.9; }
}

.ig-page.is-drag-over::after {
  content: '松开鼠标上传图片到本地画廊';
  position: fixed; inset: 16px; z-index: 2100;
  display: flex; align-items: center; justify-content: center;
  border: 2px dashed var(--ig-accent); border-radius: 14px;
  background: color-mix(in srgb, var(--ig-surface) 90%, transparent);
  backdrop-filter: blur(6px);
  color: var(--ig-heading); font-size: 17px; font-weight: 600;
  pointer-events: none;
}

/* Unified buttons */
.ig-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 32px; padding: 0 12px; border-radius: 8px;
  border: 1px solid var(--ig-border);
  background: var(--ig-surface);
  color: var(--ig-text);
  font: inherit; font-size: 12.5px; font-weight: 500;
  cursor: pointer; white-space: nowrap;
  transition: background 150ms cubic-bezier(0.22, 1, 0.36, 1),
    border-color 150ms cubic-bezier(0.22, 1, 0.36, 1),
    color 150ms ease,
    opacity 150ms ease,
    transform 120ms ease;
}
.ig-btn:hover:not(:disabled) {
  background: var(--ig-hover);
  border-color: var(--ig-border-strong);
  color: var(--ig-heading);
}
.ig-btn:active:not(:disabled) { transform: scale(0.98); }
.ig-btn:focus:not(:focus-visible) { outline: none; }
.ig-btn:focus-visible { outline: 2px solid var(--ig-accent); outline-offset: 2px; }
.ig-btn:disabled { opacity: 0.42; cursor: not-allowed; }
.ig-btn--sm { height: 28px; padding: 0 10px; font-size: 12px; border-radius: 7px; gap: 5px; }
.ig-btn--icon { width: 32px; padding: 0; }
.ig-btn--icon.ig-btn--sm { width: 28px; }
.ig-btn--ghost { background: transparent; border-color: transparent; color: var(--ig-muted); }
.ig-btn--ghost:hover:not(:disabled) { background: var(--ig-hover); border-color: transparent; color: var(--ig-heading); }
.ig-btn--primary {
  background: var(--ig-accent);
  border-color: var(--ig-accent);
  color: #ffffff;
}
.ig-btn--primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ig-accent) 88%, #ffffff);
  border-color: color-mix(in srgb, var(--ig-accent) 88%, #ffffff);
  color: #ffffff;
}
.ig-btn--danger {
  background: var(--ig-danger);
  border-color: var(--ig-danger);
  color: #ffffff;
}
.ig-btn--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ig-danger) 88%, #ffffff);
  border-color: color-mix(in srgb, var(--ig-danger) 88%, #ffffff);
  color: #ffffff;
}
.ig-btn--warning {
  background: var(--ig-warn);
  border-color: var(--ig-warn);
  color: #ffffff;
}
.ig-btn--warning:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ig-warn) 88%, #ffffff);
  border-color: color-mix(in srgb, var(--ig-warn) 88%, #ffffff);
  color: #ffffff;
}
.ig-btn.is-active {
  background: var(--ig-accent-soft);
  border-color: color-mix(in srgb, var(--ig-accent) 50%, transparent);
  color: var(--ig-heading);
}
.ig-btn-badge {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 17px; height: 17px; padding: 0 5px; border-radius: 999px;
  font-size: 10.5px; font-weight: 600; font-variant-numeric: tabular-nums;
  background: var(--ig-accent); color: #ffffff;
}
.ig-btn-badge--danger { background: var(--ig-danger); }
.ig-btn-badge--warn { background: var(--ig-warn); }

/* Keep Element Plus alerts cohesive */
.ig-alerts { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
.ig-alerts .el-alert { border-radius: 10px; }

/* Badges & semantic dots */
.ig-badge {
  display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px;
  font-size: 11px; font-weight: 500; line-height: 1.5; white-space: nowrap;
  border: 1px solid transparent;
}
.ig-badge--info {
  background: color-mix(in srgb, var(--ig-muted) 14%, transparent);
  border-color: color-mix(in srgb, var(--ig-muted) 26%, transparent);
  color: var(--ig-text);
}
.ig-badge--success {
  background: color-mix(in srgb, var(--ig-ok) 15%, transparent);
  border-color: color-mix(in srgb, var(--ig-ok) 32%, transparent);
  color: color-mix(in srgb, var(--ig-ok) 82%, var(--ig-heading));
}
.ig-badge--warning {
  background: color-mix(in srgb, var(--ig-warn) 16%, transparent);
  border-color: color-mix(in srgb, var(--ig-warn) 34%, transparent);
  color: color-mix(in srgb, var(--ig-warn) 84%, var(--ig-heading));
}
.ig-badge--danger {
  background: color-mix(in srgb, var(--ig-danger) 16%, transparent);
  border-color: color-mix(in srgb, var(--ig-danger) 34%, transparent);
  color: color-mix(in srgb, var(--ig-danger) 82%, var(--ig-heading));
}
.ig-dot {
  width: 7px; height: 7px; border-radius: 999px; flex-shrink: 0;
  background: var(--ig-muted);
}
.ig-dot--ok { background: var(--ig-ok); }
.ig-dot--warn { background: var(--ig-warn); }
.ig-dot--danger { background: var(--ig-danger); }

/* Header */
.ig-header {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 10px 16px; margin-bottom: 14px;
}
.ig-header-left { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; min-width: 0; }
.ig-title {
  margin: 0; font-size: 19px; font-weight: 650; letter-spacing: -0.02em;
  color: var(--ig-heading); line-height: 1.2;
}
.ig-stats-inline {
  font-size: 12.5px; color: var(--ig-muted); font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ig-sync-pill {
  display: inline-flex; align-items: center; gap: 6px;
  height: 24px; padding: 0 9px; border-radius: 999px;
  border: 1px solid var(--ig-border);
  background: transparent; color: var(--ig-muted);
  font: inherit; font-size: 11.5px; font-weight: 500;
  cursor: pointer; white-space: nowrap;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
.ig-sync-pill:hover { background: var(--ig-hover); border-color: var(--ig-border-strong); color: var(--ig-text); }
.ig-sync-pill.is-danger {
  border-color: color-mix(in srgb, var(--ig-danger) 42%, transparent);
  background: color-mix(in srgb, var(--ig-danger) 12%, transparent);
  color: color-mix(in srgb, var(--ig-danger) 85%, var(--ig-heading));
}
.ig-sync-pill.is-warn {
  border-color: color-mix(in srgb, var(--ig-warn) 42%, transparent);
  background: color-mix(in srgb, var(--ig-warn) 12%, transparent);
  color: color-mix(in srgb, var(--ig-warn) 85%, var(--ig-heading));
}
.ig-sync-pill .ig-icon { transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1); }
.ig-sync-pill.is-open .ig-icon { transform: rotate(180deg); }
.ig-header-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }

/* Collapsible sync drawer */
.ig-drawer {
  border: 1px solid var(--ig-border); border-radius: 12px;
  background: var(--ig-surface); margin-bottom: 12px; overflow: hidden;
}
.ig-drawer-head {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 9px 14px; border-bottom: 1px solid var(--ig-border);
  font-size: 12px; font-weight: 600; color: var(--ig-heading);
}
.ig-target-row {
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center;
  gap: 8px 14px; padding: 10px 14px;
}
.ig-target-row + .ig-target-row { border-top: 1px solid var(--ig-border); }
.ig-target-info { min-width: 0; flex: 1; }
.ig-target-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-weight: 600; font-size: 12.5px; color: var(--ig-heading); }
.ig-target-sub { font-size: 11.5px; color: var(--ig-muted); overflow-wrap: anywhere; margin-top: 2px; }
.ig-target-error { font-size: 12px; color: var(--ig-danger); margin-top: 3px; overflow-wrap: anywhere; }

/* Modern single-row toolbar */
.ig-toolbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  padding-bottom: 12px; margin-bottom: 14px;
  border-bottom: 1px solid var(--ig-border);
}
.ig-search-box {
  position: relative; display: flex; align-items: center;
  flex: 1 1 220px; min-width: 180px; max-width: 320px;
}
.ig-search-icon {
  position: absolute; left: 10px; color: var(--ig-muted); pointer-events: none;
  display: inline-flex; align-items: center;
}
.ig-input, .ig-select {
  height: 32px; border: 1px solid var(--ig-border); border-radius: 8px;
  background: var(--ig-inset); color: var(--ig-text);
  font: inherit; font-size: 12.5px; outline: none;
  transition: border-color 140ms ease, background 140ms ease;
}
.ig-input { padding: 0 10px; width: 100%; }
.ig-input::placeholder { color: var(--ig-muted); }
.ig-input:focus, .ig-select:focus { border-color: var(--ig-accent); }
.ig-search-input { padding-left: 31px; padding-right: 28px; }
.ig-search-input::-webkit-search-cancel-button { display: none; }
.ig-search-clear {
  position: absolute; right: 6px; width: 20px; height: 20px;
  border: none; border-radius: 999px; background: transparent;
  color: var(--ig-muted); cursor: pointer; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
}
.ig-search-clear:hover { background: var(--ig-hover); color: var(--ig-heading); }
.ig-select {
  padding: 0 28px 0 10px;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%239c9ca8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 9px center;
  background-size: 12px 12px;
}
.ig-select:hover { border-color: var(--ig-border-strong); }
.ig-select option { background: var(--ig-inset); color: var(--ig-text); }

.ig-segmented {
  display: inline-flex; align-items: center; gap: 2px;
  padding: 2px; height: 32px; border-radius: 8px;
  border: 1px solid var(--ig-border); background: var(--ig-inset);
}
.ig-seg-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  height: 26px; padding: 0 10px; border: none; border-radius: 6px;
  background: transparent; color: var(--ig-muted);
  font: inherit; font-size: 12px; font-weight: 500;
  cursor: pointer; white-space: nowrap;
  transition: background 140ms ease, color 140ms ease;
}
.ig-seg-btn:hover { color: var(--ig-heading); }
.ig-seg-btn.is-active {
  background: color-mix(in srgb, var(--ig-text) 12%, var(--ig-surface));
  color: var(--ig-heading);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ig-text) 10%, transparent);
}
.ig-seg-btn:focus:not(:focus-visible) { outline: none; }
.ig-seg-btn:focus-visible { outline: 2px solid var(--ig-accent); outline-offset: 1px; }
.ig-toolbar-right { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-left: auto; }

/* Filter drawer */
.ig-filter-drawer {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(152px, 1fr));
  gap: 10px 12px; align-items: end;
  padding: 12px 14px; margin-bottom: 14px;
  border: 1px solid var(--ig-border); border-radius: 12px;
  background: var(--ig-surface);
}
.ig-filter-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ig-filter-label { font-size: 11px; font-weight: 500; color: var(--ig-muted); }
.ig-filter-field .ig-select { width: 100%; height: 30px; font-size: 12px; }

/* Active filter chips */
.ig-active-chips {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  margin-bottom: 14px;
}
.ig-chip {
  display: inline-flex; align-items: center; gap: 5px;
  height: 24px; padding: 0 6px 0 9px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--ig-accent) 34%, transparent);
  background: var(--ig-accent-soft);
  color: var(--ig-heading); font-size: 11.5px; font-weight: 500;
}
.ig-chip-close {
  width: 16px; height: 16px; border: none; border-radius: 999px;
  background: transparent; color: var(--ig-muted); cursor: pointer;
  padding: 0; display: inline-flex; align-items: center; justify-content: center;
}
.ig-chip-close:hover { background: var(--ig-hover); color: var(--ig-heading); }

/* Batch bar */
.ig-batch {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 10px; padding: 9px 14px; margin-bottom: 14px;
  border: 1px solid color-mix(in srgb, var(--ig-accent) 48%, transparent);
  border-radius: 12px; background: var(--ig-accent-soft);
}
.ig-batch-group { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12.5px; }

/* Gallery grid & cards */
.ig-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--ig-card-min, 232px), 1fr));
  gap: 14px;
}
.ig-card {
  position: relative; display: flex; flex-direction: column;
  border: 1px solid var(--ig-border); border-radius: 12px; overflow: hidden;
  background: var(--ig-surface);
  transition: border-color 180ms cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 180ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.ig-card:hover {
  border-color: color-mix(in srgb, var(--ig-accent) 48%, var(--ig-border));
  box-shadow: 0 10px 24px -10px rgba(0, 0, 0, 0.35);
}
.ig-card.is-selected {
  border-color: var(--ig-accent);
  box-shadow: 0 0 0 2px var(--ig-accent-soft);
}
.ig-thumb-wrap {
  position: relative; aspect-ratio: 4 / 3; background: var(--ig-inset);
  cursor: pointer; overflow: hidden; display: flex; align-items: center; justify-content: center;
}
.ig-thumb-wrap::before,
.ig-thumb-wrap::after {
  content: ''; position: absolute; left: 0; right: 0; pointer-events: none;
  opacity: 0; transition: opacity 180ms ease; z-index: 1;
}
.ig-thumb-wrap::before {
  top: 0; height: 48px;
  background: linear-gradient(to bottom, rgba(0, 0, 0, 0.45), transparent);
}
.ig-thumb-wrap::after {
  bottom: 0; height: 52px;
  background: linear-gradient(to top, rgba(0, 0, 0, 0.48), transparent);
}
.ig-card:hover .ig-thumb-wrap::before,
.ig-card:hover .ig-thumb-wrap::after,
.ig-card:focus-within .ig-thumb-wrap::before,
.ig-card:focus-within .ig-thumb-wrap::after { opacity: 1; }
.ig-thumb {
  width: 100%; height: 100%; display: block;
  object-fit: cover; object-position: center 22%;
  transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}
.ig-card:hover .ig-thumb { transform: scale(1.028); }
.ig-thumb.is-contain { object-fit: contain; object-position: center center; }
.ig-thumb-placeholder { font-size: 12px; color: var(--ig-muted); padding: 10px; text-align: center; }

.ig-card-top-left {
  position: absolute; top: 8px; left: 8px; z-index: 2;
  display: flex; align-items: center; gap: 5px; flex-wrap: wrap; max-width: calc(100% - 46px);
}
.ig-card-top-right { position: absolute; top: 8px; right: 8px; z-index: 2; display: flex; }
.ig-card-quick {
  position: absolute; right: 8px; bottom: 8px; z-index: 2;
  display: flex; align-items: center; gap: 5px;
  opacity: 0; transform: translateY(3px);
  transition: opacity 160ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.ig-card:hover .ig-card-quick,
.ig-card:focus-within .ig-card-quick { opacity: 1; transform: translateY(0); }

.ig-icon-btn {
  width: 28px; height: 28px; border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  background: rgba(15, 15, 20, 0.56); color: #ffffff;
  cursor: pointer; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  backdrop-filter: blur(4px);
  transition: background 140ms ease, opacity 160ms ease, transform 140ms ease, color 140ms ease;
}
.ig-icon-btn:hover { background: rgba(15, 15, 20, 0.82); transform: scale(1.06); }
.ig-icon-btn--fav { opacity: 0; }
.ig-card:hover .ig-icon-btn--fav,
.ig-card:focus-within .ig-icon-btn--fav,
.ig-icon-btn--fav.is-fav { opacity: 1; }
.ig-icon-btn--fav.is-fav { color: #f7c038; border-color: rgba(247, 192, 56, 0.5); }

.ig-select-box { width: 17px; height: 17px; accent-color: var(--ig-accent); cursor: pointer; }
.ig-pill {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; border-radius: 999px;
  font-size: 11px; font-weight: 500; line-height: 1.35;
  background: rgba(15, 15, 20, 0.58); color: #ffffff;
  backdrop-filter: blur(4px);
}
.ig-pill--subtle { opacity: 0; transition: opacity 160ms ease; }
.ig-card:hover .ig-pill--subtle,
.ig-card:focus-within .ig-pill--subtle,
.ig-card.is-selected .ig-pill--subtle { opacity: 1; }
.ig-pill--ok { background: rgba(34, 150, 84, 0.88); }
.ig-pill--warn { background: rgba(212, 136, 22, 0.9); }
.ig-pill--danger { background: rgba(218, 66, 66, 0.92); }

.ig-card-body { padding: 9px 11px 10px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ig-card-caption {
  font-size: 12.5px; font-weight: 500; color: var(--ig-heading);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.ig-card-meta {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 11.5px; color: var(--ig-muted); font-variant-numeric: tabular-nums;
}
.ig-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
.ig-tag {
  display: inline-flex; align-items: center; gap: 3px;
  padding: 1px 7px; border-radius: 5px;
  background: var(--ig-inset); border: 1px solid transparent;
  font-size: 11px; color: var(--ig-text); font-family: inherit;
}
.ig-tag--clickable { cursor: pointer; transition: background 140ms ease, color 140ms ease, border-color 140ms ease; }
.ig-tag--clickable:hover {
  background: var(--ig-accent-soft);
  border-color: color-mix(in srgb, var(--ig-accent) 34%, transparent);
  color: var(--ig-heading);
}

/* Skeleton loading */
.ig-skeleton-card {
  border: 1px solid var(--ig-border); border-radius: 12px;
  overflow: hidden; background: var(--ig-surface);
  animation: ig-pulse 1.4s ease-in-out infinite;
}
.ig-skeleton-thumb { aspect-ratio: 4 / 3; background: var(--ig-hover); }
.ig-skeleton-meta { padding: 10px 11px; }
.ig-skeleton-line { height: 10px; width: 64%; border-radius: 4px; background: var(--ig-hover); }

/* Empty state */
.ig-empty {
  border: 1px dashed var(--ig-border-strong); border-radius: 14px;
  padding: 64px 24px; text-align: center; color: var(--ig-muted);
  display: flex; flex-direction: column; align-items: center; gap: 12px;
}
.ig-empty-icon {
  width: 48px; height: 48px; border-radius: 12px;
  background: var(--ig-surface); border: 1px solid var(--ig-border);
  color: var(--ig-muted);
  display: inline-flex; align-items: center; justify-content: center;
}
.ig-empty-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--ig-heading); }
.ig-empty-desc { margin: 0; font-size: 12.5px; max-width: 420px; line-height: 1.55; }

/* Pagination */
.ig-pagination {
  display: flex; align-items: center; justify-content: center; gap: 12px;
  margin-top: 22px; font-size: 12.5px; color: var(--ig-muted); font-variant-numeric: tabular-nums;
}

/* Modals */
.ig-modal-backdrop {
  position: fixed; inset: 0; z-index: 2200;
  background: rgba(8, 8, 12, 0.72); backdrop-filter: blur(4px);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.ig-modal {
  display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(310px, 390px);
  width: min(1200px, 100%); max-height: min(88vh, 880px);
  border-radius: 14px; overflow: hidden;
  background: var(--ig-surface); color: var(--ig-text);
  border: 1px solid var(--ig-border);
  box-shadow: 0 24px 64px -12px rgba(0, 0, 0, 0.52);
}
.ig-modal-media {
  position: relative; background: #0c0c10;
  display: flex; align-items: center; justify-content: center;
  min-height: 340px; max-height: 88vh; overflow: hidden; padding: 18px;
}
.ig-modal-img { max-width: 100%; max-height: calc(88vh - 36px); object-fit: contain; display: block; border-radius: 4px; }
.ig-nav-btn {
  position: absolute; top: 50%; transform: translateY(-50%);
  width: 38px; height: 38px; border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(12, 12, 16, 0.56); color: #ffffff;
  cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
  backdrop-filter: blur(4px);
  transition: background 140ms ease, transform 140ms ease;
}
.ig-nav-btn:hover { background: rgba(12, 12, 16, 0.85); transform: translateY(-50%) scale(1.05); }
.ig-nav-btn--prev { left: 14px; }
.ig-nav-btn--next { right: 14px; }
.ig-modal-counter {
  position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%);
  padding: 3px 11px; border-radius: 999px;
  background: rgba(12, 12, 16, 0.62); color: #ffffff;
  font-size: 11.5px; font-variant-numeric: tabular-nums; backdrop-filter: blur(4px);
}
.ig-modal-side {
  padding: 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 14px;
  border-left: 1px solid var(--ig-border); max-height: 88vh;
}
.ig-modal-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.ig-modal-title { font-size: 14px; font-weight: 600; color: var(--ig-heading); margin: 0; }
.ig-section-title { font-size: 11.5px; font-weight: 600; color: var(--ig-muted); margin: 0 0 6px; }
.ig-text-box {
  padding: 9px 11px; border-radius: 8px; background: var(--ig-inset);
  border: 1px solid var(--ig-border);
  font-size: 12.5px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 160px; overflow-y: auto;
}
.ig-detail-grid { display: flex; flex-direction: column; gap: 6px; }
.ig-detail-row { display: flex; justify-content: space-between; gap: 10px; font-size: 12px; }
.ig-detail-label { color: var(--ig-muted); flex-shrink: 0; }
.ig-detail-value { color: var(--ig-text); text-align: right; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.ig-link { color: color-mix(in srgb, var(--ig-accent) 82%, var(--ig-heading)); text-decoration: none; overflow-wrap: anywhere; display: inline-flex; align-items: center; gap: 4px; }
.ig-link:hover { text-decoration: underline; }
.ig-sync-item {
  padding: 9px 11px; border: 1px solid var(--ig-border); border-radius: 8px;
  background: var(--ig-inset); display: flex; flex-direction: column; gap: 5px; font-size: 12px;
}
.ig-shortcuts {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center;
  gap: 6px 10px; font-size: 11px; color: var(--ig-muted); padding-top: 8px;
}
.ig-kbd {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 20px; height: 18px; padding: 0 5px; border-radius: 4px;
  border: 1px solid var(--ig-border-strong); background: var(--ig-inset);
  color: var(--ig-text); font-family: inherit; font-size: 10.5px; font-weight: 500;
}

.ig-upload-dialog {
  width: min(460px, 100%); padding: 20px; border-radius: 14px;
  background: var(--ig-surface); color: var(--ig-text);
  border: 1px solid var(--ig-border);
  box-shadow: 0 24px 64px -12px rgba(0, 0, 0, 0.5);
  display: flex; flex-direction: column; gap: 14px;
}
.ig-upload-title { margin: 0; font-size: 15.5px; font-weight: 650; color: var(--ig-heading); }
.ig-upload-dropzone {
  padding: 28px 18px; border: 1.5px dashed var(--ig-border-strong); border-radius: 10px;
  background: var(--ig-inset); color: var(--ig-text);
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  text-align: center; font-size: 13px; line-height: 1.55;
}
.ig-upload-hint { margin: 0; font-size: 12px; color: var(--ig-muted); line-height: 1.6; }
.ig-upload-footer { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }

@media (max-width: 900px) {
  .ig-page { padding: 14px 14px 44px; }
  .ig-toolbar-right { margin-left: 0; width: 100%; }
  .ig-search-box { flex: 1 1 100%; max-width: none; }
  .ig-modal { grid-template-columns: 1fr; max-height: 92vh; overflow-y: auto; }
  .ig-modal-side { border-left: none; border-top: 1px solid var(--ig-border); max-height: none; }
}
@media (hover: none) {
  .ig-card-quick, .ig-icon-btn--fav, .ig-pill--subtle { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .ig-page *, .ig-modal-backdrop * { transition: none !important; animation: none !important; }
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

function formatProviderLabel(value) {
  if (!value) return '';
  return PROVIDER_LABELS[value] || value;
}

function formatSourceLabel(value) {
  if (!value) return '';
  return SOURCE_LABELS[value] || value;
}

function computeSince(rangeKey) {
  const now = new Date();
  if (rangeKey === 'today') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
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
    const uiBtn = (label, onClick, opts = {}) => {
      const classes = [
        'ig-btn',
        opts.type && `ig-btn--${opts.type}`,
        opts.size === 'small' && 'ig-btn--sm',
        opts.iconOnly && 'ig-btn--icon',
        opts.active && 'is-active',
      ].filter(Boolean);
      const children = [
        opts.icon && icon(opts.icon, { size: opts.size === 'small' ? 13.5 : 14.5, spin: opts.spin }),
        !opts.iconOnly && label,
        opts.badge != null && h('span', {
          class: ['ig-btn-badge', opts.badgeType && `ig-btn-badge--${opts.badgeType}`].filter(Boolean),
        }, String(opts.badge)),
      ].filter(Boolean);
      return h('button', {
        type: 'button',
        class: classes,
        disabled: Boolean(opts.disabled),
        title: opts.title || (opts.iconOnly ? label : undefined),
        'aria-label': opts.ariaLabel || (opts.iconOnly ? label : undefined),
        'aria-pressed': opts.pressed != null ? String(Boolean(opts.pressed)) : undefined,
        onClick,
      }, children);
    };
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
    const filterDrawerOpen = ref(false);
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

    // Lightbox & upload dialog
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
    const pendingTotal = computed(() => stats.value.syncCounts?.pending || 0);
    const hasConfigError = computed(() => syncTargets.value.some(t => Boolean(t.configError)));
    const targetById = computed(() => Object.fromEntries(syncTargets.value.map(t => [t.id, t])));
    const selectedSet = computed(() => new Set(selectedIds.value));

    const advancedFilterCount = computed(() => {
      let count = 0;
      if (filterProvider.value) count += 1;
      if (filterSource.value) count += 1;
      if (filterScope.value !== 'all') count += 1;
      if (filterChannel.value) count += 1;
      if (filterTag.value) count += 1;
      if (filterTimeRange.value) count += 1;
      if (filterSyncStatus.value) count += 1;
      return count;
    });

    const activeFilterCount = computed(() => (
      advancedFilterCount.value
      + (search.value.trim() ? 1 : 0)
      + (favoriteOnly.value ? 1 : 0)
    ));

    const activeFilterChips = computed(() => {
      const chips = [];
      if (search.value.trim()) {
        chips.push({ key: 'search', label: `搜索: ${search.value.trim()}`, clear: () => { search.value = ''; void loadList(1); } });
      }
      if (filterProvider.value) {
        chips.push({ key: 'provider', label: `模型: ${formatProviderLabel(filterProvider.value)}`, clear: () => { filterProvider.value = ''; void loadList(1); } });
      }
      if (filterSource.value) {
        chips.push({ key: 'source', label: `来源: ${formatSourceLabel(filterSource.value)}`, clear: () => { filterSource.value = ''; void loadList(1); } });
      }
      if (filterScope.value !== 'all') {
        chips.push({ key: 'scope', label: SCOPE_LABELS[filterScope.value] || filterScope.value, clear: () => { filterScope.value = 'all'; void loadList(1); } });
      }
      if (filterChannel.value) {
        chips.push({ key: 'channel', label: `频道: ${filterChannel.value}`, clear: () => { filterChannel.value = ''; void loadList(1); } });
      }
      if (filterTag.value) {
        chips.push({ key: 'tag', label: `#${filterTag.value}`, clear: () => { filterTag.value = ''; void loadList(1); } });
      }
      if (filterTimeRange.value) {
        chips.push({ key: 'time', label: TIME_RANGE_LABELS[filterTimeRange.value] || filterTimeRange.value, clear: () => { filterTimeRange.value = ''; void loadList(1); } });
      }
      if (filterSyncStatus.value) {
        chips.push({ key: 'sync', label: `同步: ${SYNC_FILTER_LABELS[filterSyncStatus.value] || filterSyncStatus.value}`, clear: () => { filterSyncStatus.value = ''; void loadList(1); } });
      }
      return chips;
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

    const renderSyncPill = () => {
      if (!syncTargets.value.length) return null;
      const isDanger = hasConfigError.value || failedTotal.value > 0;
      const isWarn = !isDanger && pendingTotal.value > 0;
      const dotClass = isDanger ? 'ig-dot--danger' : (isWarn ? 'ig-dot--warn' : 'ig-dot--ok');
      const label = hasConfigError.value
        ? '同步配置异常'
        : failedTotal.value > 0
          ? `同步失败 ${failedTotal.value}`
          : pendingTotal.value > 0
            ? `待同步 ${pendingTotal.value}`
            : `外部同步 ${enabledTargets.value.length}/${syncTargets.value.length}`;
      return h('button', {
        type: 'button',
        class: ['ig-sync-pill', isDanger && 'is-danger', isWarn && 'is-warn', syncPanelOpen.value && 'is-open'].filter(Boolean),
        'aria-expanded': String(syncPanelOpen.value),
        onClick: () => { syncPanelOpen.value = !syncPanelOpen.value; },
      }, [
        h('span', { class: ['ig-dot', dotClass] }),
        h('span', label),
        icon('chevronDown', { size: 12 }),
      ]);
    };

    const renderSyncDrawer = () => {
      if (!syncTargets.value.length || !syncPanelOpen.value) return null;
      return h('section', { class: 'ig-drawer' }, [
        h('div', { class: 'ig-drawer-head' }, [
          h('span', `外部同步目标（${enabledTargets.value.length}/${syncTargets.value.length} 启用）`),
          h('div', { class: 'ig-header-actions' }, [
            failedTotal.value > 0 && uiBtn('重试全部失败', () =>
              runSyncAction({ action: 'retry-all-failed' }, '已重新入队全部失败任务。'),
            { type: 'warning', size: 'small' }),
            uiBtn('收起', () => { syncPanelOpen.value = false; }, { type: 'ghost', size: 'small' }),
          ]),
        ]),
        ...syncTargets.value.map(target => h('div', { key: target.id, class: 'ig-target-row' }, [
          h('div', { class: 'ig-target-info' }, [
            h('div', { class: 'ig-target-title' }, [
              h('span', target.name),
              uiTag(TARGET_TYPE_LABELS[target.type] || target.type, 'info'),
              uiTag(target.configError ? '配置异常' : (target.enabled ? '已启用' : '已停用'),
                target.configError ? 'danger' : (target.enabled ? 'success' : 'info')),
            ]),
            (target.endpoint || target.filterSummary) && h('div', { class: 'ig-target-sub' },
              [target.endpoint, target.filterSummary && `范围: ${target.filterSummary}`].filter(Boolean).join(' · ')),
            target.configError && h('div', { class: 'ig-target-error' }, target.configError),
            !target.configError && target.lastError && h('div', { class: 'ig-target-error' }, `最近失败：${target.lastError}`),
          ]),
          h('div', { class: 'ig-header-actions' }, [
            h('span', { class: 'ig-stats-inline' },
              `已同步 ${target.counts?.synced || 0} · 待传 ${target.counts?.pending || 0} · 失败 ${target.counts?.failed || 0}`),
            (target.counts?.failed || 0) > 0 && uiBtn('重试失败', () =>
              runSyncAction({ action: 'retry-all-failed', targetId: target.id }, `已重新入队「${target.name}」的失败任务。`),
            { size: 'small' }),
          ]),
        ])),
      ]);
    };

    const renderToolbar = () => h('section', { class: 'ig-toolbar' }, [
      h('div', { class: 'ig-search-box' }, [
        h('span', { class: 'ig-search-icon' }, icon('search', { size: 14 })),
        h('input', {
          class: 'ig-input ig-search-input',
          type: 'search',
          value: search.value,
          placeholder: '搜索提示词、说明、标签或频道',
          'aria-label': '搜索图片',
          onInput: event => { search.value = event.target.value; scheduleSearch(); },
        }),
        search.value && h('button', {
          type: 'button',
          class: 'ig-search-clear',
          title: '清空搜索',
          'aria-label': '清空搜索',
          onClick: () => { search.value = ''; void loadList(1); },
        }, icon('close', { size: 12 })),
      ]),
      h('div', { class: 'ig-segmented', role: 'group', 'aria-label': '收藏筛选' }, [
        h('button', {
          type: 'button',
          class: ['ig-seg-btn', !favoriteOnly.value && 'is-active'].filter(Boolean),
          'aria-pressed': String(!favoriteOnly.value),
          onClick: () => { if (favoriteOnly.value) { favoriteOnly.value = false; void loadList(1); } },
        }, '全部'),
        h('button', {
          type: 'button',
          class: ['ig-seg-btn', favoriteOnly.value && 'is-active'].filter(Boolean),
          'aria-pressed': String(favoriteOnly.value),
          onClick: () => { if (!favoriteOnly.value) { favoriteOnly.value = true; void loadList(1); } },
        }, [icon('star', { size: 12.5, filled: favoriteOnly.value }), '收藏']),
      ]),
      uiBtn('筛选', () => { filterDrawerOpen.value = !filterDrawerOpen.value; }, {
        icon: 'sliders',
        active: filterDrawerOpen.value || advancedFilterCount.value > 0,
        badge: advancedFilterCount.value > 0 ? advancedFilterCount.value : null,
        pressed: filterDrawerOpen.value,
      }),
      h('div', { class: 'ig-toolbar-right' }, [
        h('select', {
          class: 'ig-select',
          'aria-label': '排序方式',
          value: sort.value,
          onChange: event => { sort.value = event.target.value; void loadList(1); },
        }, [
          h('option', { value: 'newest' }, '最新优先'),
          h('option', { value: 'oldest' }, '最早优先'),
          h('option', { value: 'largest' }, '体积最大'),
        ]),
        uiBtn(fitMode.value === 'cover' ? '完整原图' : '填充裁切', () =>
          updatePrefs({ fitMode: fitMode.value === 'cover' ? 'contain' : 'cover' }),
        { icon: fitMode.value === 'cover' ? 'fitContain' : 'fitCover' }),
        h('div', { class: 'ig-segmented', role: 'group', 'aria-label': '网格密度' },
          DENSITY_OPTIONS.map(([val, label]) => h('button', {
            key: val,
            type: 'button',
            class: ['ig-seg-btn', density.value === val && 'is-active'].filter(Boolean),
            'aria-pressed': String(density.value === val),
            onClick: () => updatePrefs({ density: val }),
          }, label))),
      ]),
    ]);

    const renderFilterDrawer = () => {
      if (!filterDrawerOpen.value) return null;
      return h('section', { class: 'ig-filter-drawer', 'aria-label': '高级筛选' }, [
        h('label', { class: 'ig-filter-field' }, [
          h('span', { class: 'ig-filter-label' }, '模型'),
          h('select', {
            class: 'ig-select',
            value: filterProvider.value,
            onChange: event => { filterProvider.value = event.target.value; void loadList(1); },
          }, [
            h('option', { value: '' }, '全部模型'),
            ...facets.value.providers.map(p => h('option', { key: p, value: p }, formatProviderLabel(p))),
          ]),
        ]),
        h('label', { class: 'ig-filter-field' }, [
          h('span', { class: 'ig-filter-label' }, '来源'),
          h('select', {
            class: 'ig-select',
            value: filterSource.value,
            onChange: event => { filterSource.value = event.target.value; void loadList(1); },
          }, [
            h('option', { value: '' }, '全部来源'),
            ...facets.value.sources.map(s => h('option', { key: s, value: s }, formatSourceLabel(s))),
          ]),
        ]),
        h('label', { class: 'ig-filter-field' }, [
          h('span', { class: 'ig-filter-label' }, '场景'),
          h('select', {
            class: 'ig-select',
            value: filterScope.value,
            onChange: event => { filterScope.value = event.target.value; void loadList(1); },
          }, [
            h('option', { value: 'all' }, '群聊与私聊'),
            h('option', { value: 'group' }, '仅群聊'),
            h('option', { value: 'direct' }, '仅私聊'),
          ]),
        ]),
        h('label', { class: 'ig-filter-field' }, [
          h('span', { class: 'ig-filter-label' }, '频道'),
          h('select', {
            class: 'ig-select',
            value: filterChannel.value,
            onChange: event => { filterChannel.value = event.target.value; void loadList(1); },
          }, [
            h('option', { value: '' }, '全部频道'),
            ...facets.value.channels.map(c => h('option', { key: c, value: c }, c)),
          ]),
        ]),
        facets.value.tags?.length > 0 && h('label', { class: 'ig-filter-field' }, [
          h('span', { class: 'ig-filter-label' }, '标签'),
          h('select', {
            class: 'ig-select',
            value: filterTag.value,
            onChange: event => { filterTag.value = event.target.value; void loadList(1); },
          }, [
            h('option', { value: '' }, '全部标签'),
            ...facets.value.tags.map(t => h('option', { key: t, value: t }, `#${t}`)),
          ]),
        ]),
        h('label', { class: 'ig-filter-field' }, [
          h('span', { class: 'ig-filter-label' }, '时间'),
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
        ]),
        syncTargets.value.length > 0 && h('label', { class: 'ig-filter-field' }, [
          h('span', { class: 'ig-filter-label' }, '同步状态'),
          h('select', {
            class: 'ig-select',
            value: filterSyncStatus.value,
            onChange: event => { filterSyncStatus.value = event.target.value; void loadList(1); },
          }, [
            h('option', { value: '' }, '全部状态'),
            h('option', { value: 'synced' }, '已同步'),
            h('option', { value: 'pending' }, '待同步'),
            h('option', { value: 'failed' }, '同步失败'),
            h('option', { value: 'ignored' }, '已忽略'),
            h('option', { value: 'none' }, '未加入同步'),
          ]),
        ]),
        h('div', { class: 'ig-filter-field' }, [
          uiBtn('重置筛选', resetFilters, { disabled: activeFilterCount.value === 0 }),
        ]),
      ]);
    };

    const renderActiveChips = () => {
      const chips = activeFilterChips.value;
      if (!chips.length) return null;
      return h('div', { class: 'ig-active-chips' }, [
        ...chips.map(chip => h('span', { key: chip.key, class: 'ig-chip' }, [
          chip.label,
          h('button', {
            type: 'button',
            class: 'ig-chip-close',
            'aria-label': `移除筛选 ${chip.label}`,
            onClick: chip.clear,
          }, icon('close', { size: 11 })),
        ])),
        chips.length > 1 && uiBtn('重置全部', resetFilters, { type: 'ghost', size: 'small' }),
      ]);
    };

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
              icon: 'download',
              disabled: exportDisabled,
            })
            : uiBtn(exporting.value ? '打包中…' : zipLabel, () => exportZip(selectedIds.value), {
              type: 'primary',
              size: 'small',
              icon: 'download',
              disabled: exportDisabled,
            }),
          !isMacKoishiShell() && uiBtn(exporting.value ? '导出中…' : localLabel, () => exportLocal(selectedIds.value), {
            size: 'small',
            disabled: exportDisabled,
          }),
          enabledTargets.value.length > 0 && h('select', {
            class: 'ig-select',
            style: 'height: 28px; font-size: 12px;',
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
          uiBtn('批量删除', () => { confirmDeleteIds.value = [...selectedIds.value]; }, {
            type: 'danger',
            size: 'small',
            icon: 'trash',
            disabled: !selectedIds.value.length,
          }),
        ]),
      ]);
    };

    const renderCard = item => {
      const url = displayUrl(item);
      const syncBadge = imageSyncSummary(item);
      const selected = selectedSet.value.has(item.id);
      const hasText = Boolean(item.caption || item.prompt);
      const isManual = item.provider === 'manual';
      const providerLabel = formatProviderLabel(item.provider);
      return h('article', { key: item.id, class: ['ig-card', selected && 'is-selected'].filter(Boolean) }, [
        h('div', { class: 'ig-thumb-wrap', onClick: () => (batchMode.value ? toggleSelect(item.id) : openLightbox(item)) }, [
          url
            ? h('img', {
              class: ['ig-thumb', fitMode.value === 'contain' && 'is-contain'].filter(Boolean),
              src: url,
              alt: item.caption || item.prompt || `${providerLabel} 图片`,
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
            providerLabel && h('span', { class: ['ig-pill', isManual && !syncBadge && 'ig-pill--subtle'].filter(Boolean) }, providerLabel),
            syncBadge && h('span', { class: ['ig-pill', syncBadge.cls] }, syncBadge.label),
          ]),
          h('div', { class: 'ig-card-top-right' }, [
            h('button', {
              type: 'button',
              class: ['ig-icon-btn', 'ig-icon-btn--fav', item.favorite && 'is-fav'].filter(Boolean),
              title: item.favorite ? '取消收藏' : '收藏',
              'aria-label': item.favorite ? '取消收藏' : '收藏',
              onClick: event => toggleFavorite(item, event),
            }, icon('star', { size: 13.5, filled: item.favorite })),
          ]),
          h('div', { class: 'ig-card-quick' }, [
            item.prompt && h('button', {
              type: 'button',
              class: 'ig-icon-btn',
              title: '复制提示词',
              'aria-label': '复制提示词',
              onClick: event => handleCopy(item.prompt, '提示词', event),
            }, icon('copy', { size: 13 })),
            h('button', {
              type: 'button',
              class: 'ig-icon-btn',
              title: '下载原图',
              'aria-label': '下载原图',
              onClick: event => downloadImage(item, event),
            }, icon('download', { size: 13.5 })),
          ]),
        ]),
        h('div', { class: 'ig-card-body' }, [
          hasText && h('div', { class: 'ig-card-caption', title: item.caption || item.prompt },
            item.caption || item.prompt),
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
            }, icon('chevronLeft', { size: 20 })),
            items.value.length > 1 && h('button', {
              type: 'button',
              class: 'ig-nav-btn ig-nav-btn--next',
              'aria-label': '下一张',
              onClick: () => stepLightbox(1),
            }, icon('chevronRight', { size: 20 })),
            h('span', { class: 'ig-modal-counter' }, `${activeIndex.value + 1} / ${items.value.length}`),
          ]),
          h('aside', { class: 'ig-modal-side' }, [
            h('div', { class: 'ig-modal-head' }, [
              h('h2', { class: 'ig-modal-title' }, `图片详情 · ${item.id}`),
              uiBtn('关闭', closeLightbox, { type: 'ghost', size: 'small', icon: 'close', iconOnly: true }),
            ]),
            h('div', { class: 'ig-header-actions' }, [
              uiBtn('下载原图', () => downloadImage(item), { size: 'small', type: 'primary', icon: 'download' }),
              uiBtn(item.favorite ? '已收藏' : '收藏', () => toggleFavorite(item), {
                size: 'small',
                icon: 'star',
                active: item.favorite,
              }),
            ]),
            h('div', { class: 'ig-detail-grid' }, [
              h('div', { class: 'ig-detail-row' }, [h('span', { class: 'ig-detail-label' }, '模型 / 来源'), h('span', { class: 'ig-detail-value' }, `${formatProviderLabel(item.provider)} · ${formatSourceLabel(item.source)}`)]),
              h('div', { class: 'ig-detail-row' }, [h('span', { class: 'ig-detail-label' }, '场景'), h('span', { class: 'ig-detail-value' }, item.isDirect ? '私聊' : `群聊 ${item.channelId || ''}`)]),
              h('div', { class: 'ig-detail-row' }, [h('span', { class: 'ig-detail-label' }, '尺寸 / 大小'), h('span', { class: 'ig-detail-value' }, `${item.width}×${item.height} · ${formatBytes(item.size)}`)]),
              h('div', { class: 'ig-detail-row' }, [h('span', { class: 'ig-detail-label' }, '采集时间'), h('span', { class: 'ig-detail-value' }, formatTime(item.createdAt))]),
              item.jobId && h('div', { class: 'ig-detail-row' }, [h('span', { class: 'ig-detail-label' }, '任务编号'), h('code', item.jobId)]),
            ]),
            item.prompt && h('div', [
              h('div', { class: 'ig-modal-head', style: 'margin-bottom: 6px;' }, [
                h('span', { class: 'ig-section-title', style: 'margin: 0;' }, '提示词'),
                uiBtn('复制提示词', () => handleCopy(item.prompt, '提示词'), { type: 'ghost', size: 'small', icon: 'copy' }),
              ]),
              h('div', { class: 'ig-text-box' }, item.prompt),
            ]),
            h('div', [
              h('div', { class: 'ig-modal-head', style: 'margin-bottom: 6px;' }, [
                h('span', { class: 'ig-section-title', style: 'margin: 0;' }, '说明'),
                item.caption && uiBtn('复制说明', () => handleCopy(item.caption, '说明'), { type: 'ghost', size: 'small', icon: 'copy' }),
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
              (item.tags || []).length > 0 && h('div', { class: 'ig-tags', style: 'margin-bottom: 8px;' },
                (item.tags || []).map(tag => h('span', { key: tag, class: 'ig-tag' }, [
                  `#${tag}`,
                  h('button', {
                    type: 'button',
                    class: 'ig-chip-close',
                    'aria-label': `删除标签 ${tag}`,
                    onClick: () => removeTag(item, tag),
                  }, icon('close', { size: 10 })),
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
                    h('div', { class: 'ig-modal-head' }, [
                      h('strong', target?.name || record.targetId),
                      uiTag(SYNC_STATUS_LABELS[record.status] || record.status, SYNC_STATUS_TYPES[record.status] || 'info'),
                    ]),
                    record.remoteUrl && h('a', { href: record.remoteUrl, target: '_blank', rel: 'noopener noreferrer', class: 'ig-link' }, [
                      record.remoteUrl,
                      icon('externalLink', { size: 11.5 }),
                    ]),
                    record.lastError && h('div', { class: 'ig-target-error' }, record.lastError),
                    (record.status === 'failed' || record.status === 'ignored') && h('div', { class: 'ig-header-actions' }, [
                      uiBtn('重试', () => runSyncAction({ action: 'retry', syncId: record.id }, '已重新加入同步队列。'), { size: 'small' }),
                      record.status === 'failed' && uiBtn('忽略', () => runSyncAction({ action: 'ignore', syncId: record.id }, '已忽略该条失败记录。'), { size: 'small' }),
                    ]),
                  ]);
                }),
                enabledTargets.value.length > 0 && h('div', { class: 'ig-header-actions' },
                  enabledTargets.value
                    .filter(t => !syncs.some(s => s.targetId === t.id && s.status !== 'ignored'))
                    .map(t => uiBtn(`推送至 ${t.name}`, () =>
                      runSyncAction({ action: 'sync-images', imageIds: [item.id], targetId: t.id }, `已加入「${t.name}」同步队列。`), { size: 'small' }))),
              ]),
            ]),
            h('div', { style: 'margin-top: auto; padding-top: 10px; border-top: 1px solid var(--ig-border);' }, [
              !activeDeleteConfirm.value
                ? uiBtn('删除图片', () => { activeDeleteConfirm.value = true; }, { type: 'danger', size: 'small', icon: 'trash' })
                : uiAlert('warning', '确认删除此图片及本地文件？此操作不可撤销。', {
                  actions: [
                    uiBtn('确认删除', () => executeDelete([item.id]), { type: 'danger', size: 'small' }),
                    uiBtn('取消', () => { activeDeleteConfirm.value = false; }, { size: 'small' }),
                  ],
                }),
              h('div', { class: 'ig-shortcuts' }, [
                h('span', [h('kbd', { class: 'ig-kbd' }, '←'), ' ', h('kbd', { class: 'ig-kbd' }, '→'), ' 切换']),
                h('span', [h('kbd', { class: 'ig-kbd' }, 'F'), ' 收藏']),
                h('span', [h('kbd', { class: 'ig-kbd' }, 'Esc'), ' 关闭']),
              ]),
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
          h('div', { class: 'ig-modal-head' }, [
            h('h2', { class: 'ig-upload-title' }, '上传图片到画廊'),
            uiBtn('关闭', () => { uploadDialogOpen.value = false; }, { type: 'ghost', size: 'small', icon: 'close', iconOnly: true }),
          ]),
          h('div', { class: 'ig-upload-dropzone' }, [
            icon('upload', { size: 22 }),
            h('span', '将图片从访达拖到此处，或截图后按 ⌘V / Ctrl+V 粘贴上传'),
          ]),
          h('p', { class: 'ig-upload-hint' },
            'macOS 版 Koishi 桌面端内置 WebView 不支持系统文件选择框。支持直接批量拖入或粘贴图片，也可复制页面地址在浏览器打开选文件。'),
          h('div', { class: 'ig-upload-footer' }, [
            pageUrl && uiBtn('复制页面地址', () => handleCopy(pageUrl, '页面地址'), { size: 'small', icon: 'copy' }),
            uiBtn('关闭', () => { uploadDialogOpen.value = false; }, { type: 'primary', size: 'small' }),
          ]),
        ]),
      ]);
    };

    const renderSkeleton = () => h('section', {
      class: 'ig-grid',
      style: `--ig-card-min: ${DENSITY_MIN_WIDTH[density.value] || '232px'};`,
      'aria-label': '正在加载画廊',
    }, Array.from({ length: 8 }, (_, idx) => h('div', { key: idx, class: 'ig-skeleton-card' }, [
      h('div', { class: 'ig-skeleton-thumb' }),
      h('div', { class: 'ig-skeleton-meta' }, [h('div', { class: 'ig-skeleton-line' })]),
    ])));

    const renderEmpty = () => {
      if (loading.value) return renderSkeleton();
      if (activeFilterCount.value > 0) {
        return h('section', { class: 'ig-empty' }, [
          h('div', { class: 'ig-empty-icon' }, icon('search', { size: 22 })),
          h('p', { class: 'ig-empty-title' }, '没有符合当前筛选条件的图片。'),
          h('p', { class: 'ig-empty-desc' }, '尝试放宽关键词或移除部分筛选条件。'),
          uiBtn('清空筛选', resetFilters, { type: 'primary' }),
        ]);
      }
      return h('section', { class: 'ig-empty' }, [
        h('div', { class: 'ig-empty-icon' }, icon('image', { size: 22 })),
        h('p', { class: 'ig-empty-title' }, '画廊还是空的'),
        h('p', { class: 'ig-empty-desc' }, '启用 chatgpt-bridge 生成图片后会自动归档到这里，也可以点击、批量拖入或按 ⌘V 粘贴图片上传。'),
        uiBtn('上传图片', triggerFilePick, { type: 'primary', icon: 'upload', disabled: uploading.value }),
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

      const syncActionBadge = failedTotal.value > 0 ? failedTotal.value : (pendingTotal.value > 0 ? pendingTotal.value : null);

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
              h('div', { class: 'ig-header-left' }, [
                h('h1', { class: 'ig-title' }, '图片画廊'),
                h('span', { class: 'ig-stats-inline' },
                  `${stats.value.totalImages} 张 · ${formatBytes(stats.value.totalBytes)}${stats.value.favoriteCount > 0 ? ` · 收藏 ${stats.value.favoriteCount}` : ''}`),
                renderSyncPill(),
              ]),
              h('div', { class: 'ig-header-actions' }, [
                uiBtn('刷新', () => loadList(page.value), {
                  icon: 'refresh',
                  iconOnly: true,
                  spin: loading.value,
                  disabled: loading.value,
                  title: '刷新画廊',
                }),
                retentionConfigured.value && uiBtn('清理过期', runPrune, { icon: 'broom', disabled: loading.value }),
                uiBtn(batchMode.value ? '退出批量' : '批量操作', () => {
                  batchMode.value = !batchMode.value;
                  if (!batchMode.value) { selectedIds.value = []; confirmDeleteIds.value = []; }
                }, { icon: 'checkSquare', active: batchMode.value }),
                enabledTargets.value.length > 0 && uiBtn('立即同步', () => runSyncAction({ action: 'flush' }, '已触发外部同步。'), {
                  icon: 'sync',
                  badge: syncActionBadge,
                  badgeType: failedTotal.value > 0 ? 'danger' : 'warn',
                }),
                uiBtn(uploading.value ? '上传中…' : '上传图片', triggerFilePick, {
                  type: 'primary',
                  icon: 'upload',
                  disabled: uploading.value,
                }),
              ]),
            ]),
            alerts.length > 0 && h('div', { class: 'ig-alerts' }, alerts),
            renderSyncDrawer(),
            renderToolbar(),
            renderFilterDrawer(),
            renderActiveChips(),
            renderBatchBar(),
            items.value.length > 0
              ? h('section', {
                class: 'ig-grid',
                style: `--ig-card-min: ${DENSITY_MIN_WIDTH[density.value] || '232px'};`,
              }, items.value.map(renderCard))
              : renderEmpty(),
            total.value > pageSize.value && h('nav', { class: 'ig-pagination' }, [
              uiBtn('上一页', () => loadList(page.value - 1), { disabled: page.value <= 1 || loading.value, size: 'small', icon: 'chevronLeft' }),
              h('span', `第 ${page.value} / ${totalPages.value} 页（共 ${total.value} 张）`),
              uiBtn('下一页', () => loadList(page.value + 1), { disabled: page.value >= totalPages.value || loading.value, size: 'small', icon: 'chevronRight' }),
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
