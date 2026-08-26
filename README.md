# 📲 phone-push

[![version](https://img.shields.io/badge/version-1.2.9-3478f6)](CHANGELOG.md)
[![license](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![platform](https://img.shields.io/badge/platform-DeepSeek%20Harness%20Web-black)](https://github.com/anthropics/claude-code)
[![channel](https://img.shields.io/badge/push-ntfy-c3195d)](https://ntfy.sh)

> DeepSeek Harness (DSH) 插件 —— AI 干活你玩手机：**任务完成即时提醒**、**通知栏点按钮遥控审批**、失败了还能**一键续命**。
>
> A DSH plugin that pushes agent activity to your phone via [ntfy](https://ntfy.sh): instant task-completion alerts, approve permission requests right from the notification shade, and resume failed turns with one tap.

---

## 🖼 一图流预览

| 设置面板（DSH 侧栏内） | 手机收到的通知卡片 |
| :---: | :---: |
| ![设置面板](docs/img/settings-panel.png) | ![通知卡片](docs/img/notifications.png) |

## ✨ 功能特性

| 功能 | 说明 |
|---|---|
| 🔔 自动推送 | 后台任务结束、子代理生命周期、本轮运行失败时推送到手机 |
| ✅ **任务完成提醒** | 任务跑完手机立刻知道：超过 3 分钟的长任务完成后即时推送，附 **AI 总结的主要结论句**；短轮次自动静音防轰炸（可关）|
| ⚖️ **手机审批** | 权限请求推成带按钮的卡片：**点 [✅允许]/[❌拒绝]** 或回复 `y`/`n`；超时自动回落电脑端弹窗 |
| ▶️ **失败续命** | 失败推送自带 [▶️ 继续任务] 按钮——点了插件通过 `agent.steer()` 让 Agent 从断点原地继续 |
| 🎛️ 设置页面板 | 独立设置页：总开关 + 五通道细分 + 审批等待窗 + 继续等待窗 + 空闲静音 |
| 💬 聊天控制 | 对模型说「关掉手机推送」即可触发工具切换 |
| 🔥 热生效 | 所有开关即时生效、状态持久化，无需重启 |
| 🧭 双地址架构 | 发布走本机 `127.0.0.1`（零 VPN 依赖），按钮指向 `publicBase`（手机可达）|

## 🗺 工作原理

![架构图](docs/img/architecture.svg)

### 审批链路

```
DSH 权限请求 → 插件拦截 → ntfy 卡片推到手机
    ← 你点 [✅允许] / 回复 y        ← 你点 [❌拒绝] / 回复 n
插件轮询 ntfy 归档取回决定：
    y → allowed-once   n → rejected   超时 → 回落电脑端 GUI 弹窗
```

设计要点：只认比卡片新的消息（`since=` + 时间戳双保险）；同一时刻只处理一个手机审批；关闭通道后一切照旧走电脑弹窗。

### 续命链路

```
agent/error 触发 → 失败卡片（含 [▶️ 继续任务]，默认 10 分钟有效）
    ← 你点按钮 → 频道出现 "c" → 轮询器捕获
→ agent.steer("从失败处继续…") → Agent 原地复活开新轮次
```

## 📱 使用前提

1. 手机安装 [ntfy App](https://ntfy.sh/)（Android / iOS，免费无需注册）
2. App 内订阅一个随机名频道，如 `my-task-7x2kq`
3. 电脑能上网即可——与手机**不需要同一网络**（经 ntfy 服务器中转）

## 📱 手机 App 安装

ntfy 官方客户端（免费、无需注册）四大渠道任选，永远最新版：

| 渠道 | 链接 | 特点 |
|---|---|---|
| Google Play | [play.google.com … io.heckel.ntfy](https://play.google.com/store/apps/details?id=io.heckel.ntfy) | 最省心，自动更新 |
| F-Droid | [f-droid.org … io.heckel.ntfy](https://f-droid.org/en/packages/io.heckel.ntfy/) | 无谷歌服务设备首选 |
| GitHub 直下 APK | [binwiederhier/ntfy/releases](https://github.com/binwiederhier/ntfy/releases/latest) | 免商店直装 |
| 网页版 | [ntfy.sh/app](https://ntfy.sh/app)（自建开 `/app`）| 零安装 |

## 🚀 安装

```bash
# 方式一：npm（推荐，DSH 市场原生支持 npm 源）
dsh plugin --profile web add phone-push

# 方式二：GitHub clone
git clone https://github.com/minin159/dsh-phone-push.git
dsh plugin --profile web add <path-to>/minin159/dsh-phone-push

# 方式三：GitHub 直装（免 clone）
dsh plugin --profile web add github:minin159/dsh-phone-push
```

> npm 渠道随版本发布同步；GitHub 渠道始终对齐仓库最新提交。

## ⚙️ 配置

> 🔐 topic 即密码：频道名写在用户层覆盖里，**不要提交进仓库**。

`$DSH_HOME/profiles/web/cordis.patch.yml`：

```yaml
- id: phone-push
  config:
    topic: my-task-7x2kq          # 必填；与手机订阅一致。缺省=整体停用并打印指引
    # server: https://ntfy.sh     # 可选：自建时替换
    # publicBase: http://100.x.x.x:2580  # 可选：卡片按钮的对外地址（双地址架构）
```

<details>
<summary><b>全部配置项参考</b></summary>

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `channels.job` / `.subagent` / `.turnError` | `true` | 三类事件推送 |
| `channels.turnDone` | `false` | 长对话完成推送（防打扰，出厂关）|
| `channels.approval` | `true` | 手机审批通道 |
| `approvalWaitSec` | `90` (15–600) | 审批等待窗，超时回落电脑端 |
| `continueWaitSec` | `600` (60–3600) | 失败「继续」按钮有效期 |
| `idle.enabled` / `.seconds` | `true` / `120` | 刚交互过就静音环境类推送 |
| `server` | `https://ntfy.sh` | ntfy 服务地址（发布+轮询）|
| `publicBase` | 空 | 卡片按钮对外地址；空=沿用 server |

</details>

## 💻 电脑端订阅（可选）

手机能收，电脑当然也能——同一个频道四种姿势：

**① Web 界面**：浏览器打开 `https://ntfy.sh/app`（自建用户开 `http://127.0.0.1:2580/app`），订阅同款频道即可实时收发，像手机 App 一样。

**② 命令行流模式**：终端实时滚动打印所有消息：

```powershell
ntfy subscribe my-task-7x2kq
```

**③ 消息触发动作** ⚡：每条消息执行一段命令，内容经 `NTFY_TITLE` / `NTFY_MESSAGE` 环境变量传入。例如收到推送弹 Windows 原生窗口：

```powershell
ntfy subscribe my-task-7x2kq --command 'powershell -Command "& {Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:NTFY_MESSAGE, $env:NTFY_TITLE)}"'
```

由此可搭出「反向遥控」：电脑订阅一个指令频道，收到 `lock` / `sleep` / `shot` 就执行对应动作——手机变遥控器。

**④ 裸 HTTP 流**（万物皆可接）：

```bash
curl -N https://ntfy.sh/my-task-7x2kq/sse    # SSE 流
curl http://127.0.0.1:2580/my-task-7x2kq/json  # JSON 流
```

> 💡 本插件的审批轮询器本质上也是一种订阅——定时翻频道的 JSON 归档找 y/n 回复。

## 🖥 自建服务器（可选，推荐）

官方 [ntfy.sh](https://ntfy.sh) 免费档有每日配额；自建后无配额、全隐私：

```yaml
# D:\ntfy\server.yml
listen-http: ":2580"
cache-duration: "12h"
attachment-cache-dir: "D:\\ntfy\\attachments"
base-url: "http://100.80.x.x:2580"
```

```powershell
D:\ntfy\ntfy.exe serve -c D:\ntfy\server.yml   # 单文件即起
tailscale up                                    # 建议配 Tailscale 固定 IP
```

然后用户层配置改成双地址：

```yaml
server: http://127.0.0.1:2580       # 插件发布/轮询走本机，电脑不依赖 VPN
publicBase: http://100.80.x.x:2580  # 按钮地址走隧道，手机可达
```

### 🏠 局域网直连（同一 WiFi 下免 Tailscale）

`listen-http: ":2580"` 绑定的是所有网卡——所以手机与电脑在**同一个 WiFi** 时，直接用电脑的局域网 IP 就能连通：

```powershell
ipconfig | findstr IPv4        # 查电脑局域网 IP，例如 192.168.x.x
```

```yaml
# 用户层配置改为局域网地址（在家场景）
publicBase: http://192.168.x.x:2580
```

⚠️ **首次必须放行 Windows 防火墙**（管理员 PowerShell 执行一次即可）：

```powershell
New-NetFirewallRule -DisplayName "ntfy 2580" -Direction Inbound -Protocol TCP -LocalPort 2580 -Action Allow
```

三种连接方式怎么选：

| 方式 | 在家 | 出门 | 说明 |
|---|---|---|---|
| `127.0.0.1` 发布 + **局域网**按钮 | ✅ 极低延迟 | ❌ 失效 | 最轻量，不出门的桌面机首选 |
| `127.0.0.1` 发布 + **Tailscale** 按钮 | ✅ | ✅ | 全场景通用（本文主推）|
| 局域网 + Tailscale 双配置并存 | — | — | 插件不自动切换，出门需手动改 publicBase |

> 💡 手机端 ntfy App 可以同时订阅多个服务器地址的同名频道吗？不行——一个订阅绑定一个地址。想要在家/出门无缝切换，保持 Tailscale 常开是最省心解。

> 💡 **踩坑三条**（血泪换来的）：
> ① 根路径 JSON API 的 `priority` 只认数字（4=high），字符串会报误导性的 40024；
> ② 卡片 action 按钮 URL 必须是**手机可达**地址——这就是 publicBase 存在的意义；
> ③ topic 就是密码，随机串别外传。

## 🧩 与同类项目的差异

Claude Code 生态有 [claude-push](https://github.com/coa00/claude-push)、[claude-ntfy-hook](https://github.com/nickknissen/claude-ntfy-hook) 等外挂方案。本项目差异：

| | phone-push (DSH) | 外部 hook 脚本 |
|---|---|---|
| 集成深度 | 原生 Cordis 插件：设置页 UI + 聊天开关 + 市场总闸 | 进程外脚本 |
| 可监听事件 | 子代理生命周期、turn 错误等 DSH 内部事件 | 仅工具钩子 |
| 审批通道 | 回复匹配制——断网重连后仍能补判 | 多依赖 SSE 长连接 |
| 失败恢复 | 通知栏一键 steer 续跑 | 无 |

## 🛠 开发

```bash
node --check index.js     # 语法检查
node --check client.js
```

结构：

```
index.js            宿主端：五通道推送/审批拦截/继续轮询/HTTP 接口/事件监听
client.js           浏览器端：settings.section 设置页卡片
cordis.patch.yml    组合挂载示例
docs/img/           文档图片素材
CHANGELOG.md        版本历史
```

## 📄 License

[MIT](LICENSE)
