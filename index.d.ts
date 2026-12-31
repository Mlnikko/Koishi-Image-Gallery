import { Context, Schema } from 'koishi';

export const name: 'image-gallery';
export const inject: { required: ['database']; optional: ['console', 'server', 'http'] };

export type GalleryScope = 'all' | 'group' | 'direct';
export type LocalDirLayout = 'flat' | 'date' | 'channel' | 'date-channel';
export type SyncStatus = 'pending' | 'synced' | 'failed' | 'ignored';

export interface SyncFilterConfig {
  scope?: GalleryScope | '';
  providers?: string[];
  platforms?: string[];
  channels?: string[];
  sources?: string[];
}

export interface SyncTargetAdvancedConfig extends SyncFilterConfig {
  id?: string;
  name?: string;
}

export interface KoishiGalleryAdvancedConfig extends SyncTargetAdvancedConfig {
  legacyDataDir?: string;
}

export interface WebhookAdvancedConfig extends SyncTargetAdvancedConfig {
  method?: 'POST' | 'PUT';
  authHeader?: string;
  urlJsonPath?: string;
  allowInsecureHttp?: boolean;
  extraHeaders?: Record<string, string>;
}

export interface KoishiGalleryTargetConfig extends SyncFilterConfig {
  type: 'koishi-gallery';
  id?: string;
  name?: string;
  enabled?: boolean;
  url?: string;
  groupId?: string;
  key?: string;
  legacyDataDir?: string;
  advanced?: KoishiGalleryAdvancedConfig;
}

export interface WebhookTargetConfig extends SyncFilterConfig {
  type: 'webhook';
  id?: string;
  name?: string;
  enabled?: boolean;
  url: string;
  allowInsecureHttp?: boolean;
  method?: 'POST' | 'PUT';
  bodyFormat?: 'multipart' | 'binary';
  authHeader?: string;
  authValue?: string;
  extraHeaders?: Record<string, string>;
  urlJsonPath?: string;
  advanced?: WebhookAdvancedConfig;
}

export interface LocalDirTargetConfig extends SyncFilterConfig {
  type: 'local-dir';
  id?: string;
  name?: string;
  enabled?: boolean;
  dir: string;
  layout?: LocalDirLayout;
  writeMetadata?: boolean;
  advanced?: SyncTargetAdvancedConfig;
}

export type SyncTargetConfig =
  | KoishiGalleryTargetConfig
  | WebhookTargetConfig
  | LocalDirTargetConfig;

export interface CaptureConfig {
  subscribeBridge?: boolean;
  providers?: string[];
  savePrompt?: boolean;
}

export interface ConsoleConfig {
  authority?: number;
  pageSize?: number;
}

export interface GalleryAdvancedConfig {
  dataDir?: string;
  exportDir?: string;
  maxImageSizeMb?: number;
  deduplicate?: boolean;
  protectFavorites?: boolean;
  subscribeBridge?: boolean;
  captureProviders?: string[];
  pageSize?: number;
}

export interface Config {
  authority?: number;
  savePrompt?: boolean;
  retentionDays?: number;
  maxStorageMb?: number;
  syncTargets?: SyncTargetConfig[];
  advanced?: GalleryAdvancedConfig;
  // Backward-compatible flat fields for programmatic callers and legacy YAML.
  dataDir?: string;
  exportDir?: string;
  maxImageSizeMb?: number;
  deduplicate?: boolean;
  protectFavorites?: boolean;
  capture?: CaptureConfig;
  console?: ConsoleConfig;
}

export const Config: Schema<Config>;

export interface GallerySyncRecord {
  id: string;
  imageId: string;
  targetId: string;
  status: SyncStatus;
  attempts: number;
  nextRetryAt: number;
  remoteUrl: string;
  lastError: string;
  httpStatus: number;
  createdAt: number;
  updatedAt: number;
}

export interface GalleryImageRecord {
  id: string;
  sha256: string;
  relPath: string;
  mime: string;
  ext: string;
  size: number;
  width: number;
  height: number;
  source: string;
  provider: string;
  platform: string;
  channelId: string;
  guildId: string;
  conversation: string;
  isDirect: boolean;
  userId: string;
  jobId: string;
  prompt: string;
  caption: string;
  tags: string[];
  favorite: boolean;
  createdAt: number;
  syncs?: GallerySyncRecord[];
}

export interface IngestImageInput {
  file?: string;
  buffer?: Buffer | Uint8Array;
  source?: string;
  provider?: string;
  platform?: string;
  channelId?: string;
  guildId?: string;
  conversation?: string;
  isDirect?: boolean;
  userId?: string;
  jobId?: string;
  prompt?: string;
  caption?: string;
  tags?: string[];
  favorite?: boolean;
  createdAt?: number;
}

export interface GalleryListQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  provider?: string;
  source?: string;
  platform?: string;
  channelId?: string;
  scope?: GalleryScope;
  tag?: string;
  since?: number;
  favorite?: boolean;
  syncStatus?: SyncStatus | 'none';
  targetId?: string;
  sort?: 'newest' | 'oldest' | 'largest';
}

export interface GalleryStats {
  totalImages: number;
  totalBytes: number;
  favoriteCount: number;
  syncCounts: Record<SyncStatus, number>;
}

export interface SyncTargetSummary {
  id: string;
  name: string;
  type: 'koishi-gallery' | 'webhook' | 'local-dir' | string;
  enabled: boolean;
  configError: string;
  endpoint: string;
  filter: Required<SyncFilterConfig>;
  filterSummary?: string;
  counts: Record<SyncStatus, number>;
  lastError: string;
  lastFailedAt: number;
}

export interface GalleryListResult {
  items: GalleryImageRecord[];
  total: number;
  page: number;
  pageSize: number;
  facets: {
    providers: string[];
    sources: string[];
    platforms: string[];
    channels: string[];
    tags: string[];
  };
  stats: GalleryStats;
}

export interface GalleryUpdatePatch {
  favorite?: boolean;
  tags?: string[];
  caption?: string;
}

export interface GalleryRemoveResult {
  deletedIds: string[];
  deletedCount: number;
  freedBytes: number;
}

export interface ImageGalleryService {
  readonly dataDir: string;
  ingest(input: IngestImageInput): Promise<{ image: GalleryImageRecord; deduplicated: boolean }>;
  list(query?: GalleryListQuery): Promise<GalleryListResult>;
  get(id: string): Promise<GalleryImageRecord | undefined>;
  update(id: string, patch: GalleryUpdatePatch): Promise<GalleryImageRecord | undefined>;
  remove(ids: string | string[]): Promise<GalleryRemoveResult>;
  syncNow(): Promise<SyncTargetSummary[]>;
  stats(): Promise<GalleryStats & { targets: SyncTargetSummary[] }>;
}

export function apply(ctx: Context, config: Config): void;

declare module '@koishijs/core' {
  interface Context {
    imageGallery: ImageGalleryService;
  }
}
