# PostgreSQL 与 MinIO 恢复演练

## 管理端备份

超管可在 `/system/backups` 保存定时策略、立即创建备份、下载归档并执行只读校验。API 容器已安装固定 Alpine 包中的 `pg_dump`、`pg_restore`、`mcli` 和 `tar`，执行参数由服务端固定构造，不接收 shell 命令。

每次备份会生成一个 `.tar.gz` 归档，内容包含：

1. PostgreSQL custom-format dump。
2. MinIO 对象镜像；默认源为 `BACKUP_MINIO_SOURCE=backup/`，可通过策略中的对象前缀缩小范围。
3. `manifest.json`，记录数据库与每个对象的相对路径、大小和 SHA-256。

备份策略支持 `local` 和 `object-storage` 两种目标。`local` 将归档保存在 Compose 的 `backup_data` 卷；`object-storage` 在本地归档完成后，将文件流式上传到“系统设置 → 对象存储”中 `purpose=backup` 的已启用配置。上传使用 S3 Signature V4，数据库只保存凭据环境变量引用，不保存明文凭据。

远程上传会记录对象键、上传时间、状态、错误摘要和当时的非敏感存储快照。上传后执行签名 HEAD 请求，确认远端对象存在且 `content-length` 与本地归档一致。只有上传和远端校验都成功，任务才会标记为 `succeeded`。远端上传失败时任务标记为 `failed`，错误信息经过脱敏，本地归档继续保留并允许超管下载或只读校验。

默认保留 7 份归档，可通过备份策略调整为 1–90 份。清理远程目标时先删除远端对象，成功后再删除本地兜底归档。远端删除失败会保留本地归档并写入失败审计，避免保留策略误删唯一可用副本。校验会重新计算归档、数据库和对象哈希，并运行 `pg_restore --list`。远程归档缺失时，受保护的下载与校验接口会按记录中的存储快照重新拉取到临时目录，完成 SHA-256 比对后自动清理临时文件。

远端传输总超时由 `BACKUP_REMOTE_TIMEOUT_MS` 控制，默认 30 分钟。对象存储端点继续使用私网白名单、DNS 固定解析和逐请求地址校验。S3 兼容对象存储可直接使用；腾讯 COS、阿里 OSS 等实现需要先提供符合现有 S3 接口的 Adapter 或网关。

管理 API 不提供生产库直接恢复入口。恢复仍应在隔离数据库和对象存储中执行，并保留维护窗口、业务校验和回滚记录。真实恢复演练继续使用下文的独立容器流程。

外部演练完成后，可将报告摘要和五个阶段的结果记录到
`POST /admin/v1/system/backups/:id/drills`。接口只接受
`temporary_write`、`read_back`、`checksum`、`target_database`、
`restore_data` 五类阶段，并通过 `GET /admin/v1/system/backups/drills`
提供历史记录。写入仅限平台超级管理员并产生审计日志。

## 独立恢复演练

在运行 Linux 容器的本地 Docker 中执行。仓库使用 PostgreSQL 16 的 pgvector 镜像和固定摘要的 MinIO 镜像，演练从本机缓存使用这两张镜像。在 Windows Docker Desktop 中，可以通过 `DOCKER_CONTEXT` 指定 Linux 引擎。

```powershell
$env:DOCKER_CONTEXT = 'desktop-linux'
node scripts/drill-restore.js
```

每次演练执行以下步骤。

1. 启动独立的 PostgreSQL 和 MinIO 容器，由 PostgreSQL 执行仓库迁移 SQL。容器仅使用各自的回环网络，凭证由脚本临时生成。
2. 创建合成应用、租户和文件记录。同时向 MinIO 写入一个 32 KiB 二进制对象，并在文件记录中保存存储桶、对象键、大小和 SHA-256。
3. 停止写入后，用 `pg_dump -Fc` 创建数据库归档，并通过 `mc cat` 导出对象字节。源容器随后移除。
4. 创建一对独立目标容器，在单事务中用 `pg_restore` 恢复数据库，并重新上传导出的对象。核对还原后的应用、租户和文件关联，验证 pgvector 扩展，并比较对象大小与 SHA-256。脚本结束时清理演练容器及其临时卷。

在 `.npm-cache/restore-drill-*` 中查看生成的 `openmole.dump`、`asset.bin` 和 `report.json`。报告记录归档和对象的 SHA-256、pgvector 版本及用时。`restoreMs` 从创建目标容器开始，包含启动、导入和校验时间。包装脚本可通过进程退出码判断结果。强制中断进程后，可用 `docker ps -a --filter label=openmole.restore-drill` 查找本次临时资源，再按本次运行标识核对容器。

## 生产恢复验收范围

本地演练使用一个静止的合成数据集。`pg_dump` 提供 PostgreSQL 内部的事务一致性快照。生产演练需要让数据库记录与对象版本共享恢复边界。可以在同一维护窗口暂停应用、队列和外部写入，再捕获数据库归档与对象清单。持续写入场景需要同时记录数据库恢复点及对应的可恢复对象版本。恢复后按清单核对记录、对象版本、大小和哈希。

生产验收还需要覆盖 Prisma 迁移历史、数据库角色和授权、MinIO 的对象版本与元数据、桶配置和策略、Redis 队列恢复，以及密钥和配置的还原。实际备份应有独立保留位置、访问控制和加密。用代表性数据规模记录可恢复的时间点、完整性结果和恢复耗时，作为 RPO 与 RTO 验收依据。
