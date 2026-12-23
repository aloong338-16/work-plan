# 工作计划与工记的数据约定

适用范围：工作计划 `v0.1.0` 开发版，联动文件 `work-link` v1。当前支持用户主动导出或发送；统一账号、持续同步和失败重试仍在[开发计划](DEVELOPMENT.md)中。

同步方向为计划 → 工记，需用户逐批勾选。发送时重新核对当前记录和授权。计划本身、工记手写记录与执行记录相互独立。

## 发送范围

| 分组 | 字段 | 用途 |
| --- | --- | --- |
| 标识 | `id`, `taskId`, `date`, `updatedAt` | 同一任务同日使用同一记录 ID；日期为本地 `YYYY-MM-DD`，修订时间为严格递增的毫秒时间戳 |
| 记录 | `project`, `category`, `content`, `durationSeconds`, `progress`, `status` | 项目名、分类、可读正文、当日实际秒数、百分比、`completed` 或 `in_progress` |
| 计划快照 | `execution.projectId`, `projectStart`, `projectDue`, `title`, `plannedDate`, `start`, `end`, `plannedMinutes` | 记录首次创建时的项目和任务安排，以后改名或改期不回写 |
| 执行详情 | `execution.work`, `output`, `blocker`, `next`, `createdAt` | 当天做了什么、成果、阻碍、下一步和创建时间 |
| 独立小记 | `category` 为 `每日小记`，`taskId` 取小记自身 ID | 仅发送勾选日期的正文，计时为零，不附加任务快照 |

任务备注、未授权的历史、私密任务、计时器状态、登录信息和接口令牌不进入记录。切换项目后，旧快照所属项目和当前项目都须允许。已删除任务的实绩仅在计划本地保留。关闭开关会停止后续发送，不撤回已经发出的副本。

## 接收方式

- 联动文件：导出 `type: "work-link"`、`version: 1`、`createdBy: "workPlan"`、`createdAt`、`linkId`、`accounts`、`workLogs` 的 JSON 快照。用工记的应用联动功能认领新文件。工记可读基础字段，成果、阻碍和下一步也以可读正文提供。此方式只下载当次所选记录，不持续更新已绑定文件，不应覆盖已认领文件。联动标识不能用于登录。
- 自定义接口：用户确认后通过 HTTPS（本机调试可用 HTTP）发送 `POST`，正文为 `{"source":"lumen-work-plan","kind":"work-link","payload":{...}}`。`payload` 与联动文件同结构。可选 Bearer 令牌仅用于本次请求。接收端须支持跨域和幂等更新。旧的逐任务、逐日记自动发送已停用。不同渠道的来源键不同，同一批记录请固定使用一个渠道。
