# 更新记录

本页记录影响安装、配置与插件联动的变化。版本以安装包 `package.json` 和对应 Git 标签为准。

## 0.1.0 · 2026-12-31

### 首个公开版本

- **零部署本地画廊**：基于 Koishi `database` 存储图片元数据与同步状态（`image_gallery_item`、`image_gallery_sync`），独立落盘 `<dataDir>/images/YYYY-MM/`，内置并发 SHA-256 去重、空月目录清理及保留策略自动清理（收藏图可豁免）。
- **Koishi 基础设施原生复用**：
  - 通过 Koishi 插件过滤器（`$filter`）控制采集的平台、群聊/私聊与频道范围；
  - 可选复用 `ctx.http`（继承宿主代理、超时与卸载取消，无 `http` 服务时回退至原生 `fetch`）；
  - 使用 Minato 字段投影降低统计、清理与同步摘要查询开销；
  - 注册 `ctx.imageGallery` 服务供其他插件直接入库与管理。
- **控制台可视化画廊**（`/image-gallery`）：自适应深浅色主题、人像友好裁剪与原图切换、三档网格密度、多维筛选与标签点击筛选、灯箱快捷键（`←`/`→`、`F` 收藏、`Esc`）、手动上传与拖拽入库、批量操作及外部同步健康面板。
- **安全媒体访问**：不暴露公开静态图片目录；启用 `server` 时使用窗口分桶短期 HMAC 签名 URL（支持 `ETag`/`304` 与 `?download=1` 附件下载，过期自动重签），无 `server` 时自动降级 RPC base64 预览。
- **多目标外部同步队列**：支持 `koishi-gallery`（兼容 `/api/koishi/publish`、`gallery-upload.json` 与 `gallery-outbox/` 无损迁移，默认限定单 QQ 群防泄露）、通用 `webhook`（`multipart`/`binary`）与 `local-dir` 本地/NAS 导出；支持 `Retry-After`、指数退避与 4xx 持久失败状态。
