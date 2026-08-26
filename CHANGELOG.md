# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/) 语义，版本号遵循 SemVer。

## [1.2.9] - 2026

### Changed
- 提取 `phoneActionBase()` 公共函数，收敛 publicBase 解析逻辑（卡片与失败推送共用）

## [1.2.8] - 2026

### Added
- `publicBase` 配置项：双地址架构——插件发布/轮询走本机地址（电脑不再依赖 VPN），卡片按钮指向手机可达的对外地址

## [1.2.7] - 2026

### Added
- 失败推送「▶️ 继续任务」按钮：点按发布 `c`，轮询器捕获后经 `agent.steer(createUserMessage(...))` 让失败的原 Agent 原地继续
- `continueWaitSec` 设置项（60–3600s）与设置页「继续等待」循环按钮

## [1.2.6] - 2026

### Removed / Fixed
- 清除调试探针；修正 base64url 穿管理论相关的过时注释

## [1.2.5] - 2026

### Fixed
- 卡片 JSON 的 `priority` 改为数字（根路径 API 拒收字符串并误报 40024）——按钮卡片自此端到端可用

## [1.2.0 ~ 1.2.4] - 2026

### Added / Fixed
- 审批卡片带 ✅允许/❌拒绝 按钮（ntfy action buttons）
- 迁移至自建 ntfy 服务器（摆脱 ntfy.sh 每日配额 429）
- 卡片载荷 base64url 穿管 + 宿主原生 fetch 直连优先、子进程回落

## [1.1.x] - 2026

### Added
- 手机审批通道（回复 y/n 制）
- DSH 设置侧栏独立「手机推送」面板（五通道开关 + 在场时间窗）
- 多轮清理与稳定化

## [1.0.0] - 2026

### Added
- 初版：job / subagent / turnError / turnDone / approval 五通道推送
- 空闲静音判定、`phone_push_toggle` 聊天开关、HTTP 补丁接口、topic 缺省安全停用
