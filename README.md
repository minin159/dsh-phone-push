# phone-push

DeepSeek Harness (DSH) 插件 —— 把电脑上的 AI 工作进度推到手机，并用**通知栏回复 y/n 直接遥控审批**。

A DeepSeek Harness plugin that pushes agent activity to your phone via [ntfy](https://ntfy.sh), and lets you **approve or reject permission requests by replying y/n right from the notification bar**.

---

## ✨ 功能特性 / Features

| 功能 | 说明 |
|---|---|
| 🔔 自动推送 | 后台任务结束、子代理生命周期、本轮运行失败时推送到手机 |
| 💬 长对话完成 | 整轮超过 3 分钟才提醒，并附上**回答的主要结论句** |
| ⚖️ **手机审批** | 权限请求（写文件/执行命令等）推卡片到手机，通知栏回复 `y` 放行、`n` 拒绝；90 秒无回应自动回落电脑端弹窗 |
| 🎛️ 设置页面板 | DSH 设置侧栏独立「手机推送」页：总开关 + 五通道细分开关 + 在场时间窗 |
| 💬 聊天控制 | 对模型说「关掉手机推送」即可触发 `phone_push_toggle` 工具 |
| 🔥 热生效 | 所有开关即时生效，状态持久化，无需重启 |

## 📱 使用前提 / Prerequisites

1. 手机安装 [ntfy App](https://ntfy.sh/)（Android / iOS，免费无需注册）
2. App 内订阅一个你自己的频道（topic），名字请用随机字符串，例如 `my-task-7x2kq`
3. 电脑能访问互联网（与手机**不需要**同一网络——全程经 ntfy 服务器中转）

## 🚀 安装 / Install

### 方式一：从本地目录安装
```bash
git clone https://github.com/<you>/phone-push.git
dsh plugin --profile web add <path-to>/phone-push
```

### 方式二：GitHub 直装
```bash
dsh plugin --profile web add github:<you>/phone-push
```

## ⚙️ 配置 / Configure

在个人补丁层（如 `cordis.patch.yml`）中填入你自己的频道：

```yaml
plugins:
  - insert:
      - id: phone-push
        config:
          topic: my-task-7x2kq      # 必填：与你手机订阅的频道一致
          # server: https://ntfy.sh # 可选：自建 ntfy 时替换
          # timeoutMs: 20000        # 可选：单次推送超时
```

> ⚠️ 不配置 topic 则推送整体停用并打印指引——避免把陌生安装的通知发进别人的频道。

## ⚖️ 手机审批工作原理

```
DSH 权限请求 → 插件拦截 → ntfy 卡片推送到手机
    ← 你在通知栏回复 y / n（90 秒内）
插件轮询 ntfy 归档拿回决定：
    y → allowed-once   n → rejected   超时 → 回落电脑端 GUI 弹窗
```

设计要点：

- 只认比卡片更新的消息（`since=` + 时间戳双保险），旧消息不会误触发
- 同一时刻只处理一个手机审批，并发请求直接走电脑端
- 关闭「手机审批」通道后，一切照旧走电脑弹窗，其他推送不受影响

## 🧩 与同类项目的差异

Claude Code 生态有 [claude-push](https://github.com/coa00/claude-push)、[claude-ntfy-hook](https://github.com/nickknissen/claude-ntfy-hook) 等优秀外挂方案。本项目差异：

| | phone-push (DSH) | 外部 hook 脚本 |
|---|---|---|
| 集成深度 | 原生 Cordis 插件：设置页 UI + 聊天开关 + 市场总闸 | 进程外脚本 |
| 可监听事件 | 子代理生命周期、turn 错误等 DSH 内部事件 | 仅工具钩子 |
| 审批通道 | 回复匹配制——断网重连后仍能补判 | 多依赖 SSE 长连接 |

## 🛠️ 开发

```bash
node --check index.js     # 语法检查
node --check client.js
```

结构：

```
index.js         宿主端：推送/审批/工具/HTTP 接口/事件监听
client.js        浏览器端：settings.section 设置页卡片
cordis.patch.yml 组合补丁示例
```

## 📄 License

MIT
