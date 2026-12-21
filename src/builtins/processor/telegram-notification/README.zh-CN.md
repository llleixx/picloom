# Telegram 通知

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/telegram-notification/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/telegram-notification/README.zh-CN.md)

## 用途

在保存后处理链中，当累计处置状态匹配所选状态时向 Telegram 发送文字通知。

`builtin.telegram-notification` · `processor` · `post_save`

## 配置

| 字段             | 含义             | 必填 | 默认值                | 约束                                  |
| ---------------- | ---------------- | ---- | --------------------- | ------------------------------------- |
| `botToken`       | 机器人令牌       | 是   | —                     | 敏感                                  |
| `chatId`         | 聊天 ID          | 是   | —                     | 数字字符串，可为负数                  |
| `statuses`       | 通知状态         | 是   | `["block", "delete"]` | `pass`、`block`、`delete` 中选 1–3 项 |
| `includeDetails` | 附带前序步骤详情 | 是   | `false`               | —                                     |
| `timeoutMs`      | 超时（毫秒）     | 是   | `10000`               | ≥ 100；≤ 120000；高级                 |

## 使用示例

先为机器人开通目标聊天的发言权限，再在 **配置 → 处理链** 中将 **Telegram 通知** 步骤放在保存后处理链末尾（审核步骤之后）。

```json
{
  "statuses": ["block", "delete"],
  "includeDetails": true,
  "timeoutMs": 10000,
  "botToken": "123456:YOUR_BOT_TOKEN",
  "chatId": "-1001234567890"
}
```

## 行为与限制

通知包含当前累计处置状态、文件 ID 与图片链接（后台任务生成完整链接需在站点设置中填写站点地址或图片公开地址），默认关闭链接预览且不发送图片文件。启用 `includeDetails` 时会附带 `previousResults` 中的 `details`，超长文本自动截断为单条消息（4096 字符以内）。

未命中 `statuses` 时返回 `pass` 与 `{ "sent": false }`；发送成功返回 `pass` 与消息 ID，不覆盖前序步骤的 `block` 或 `delete` 决定。通知中的 `delete` 表示处理链决定删除，不代表存储副本已完成清理。请求结果未知的网络中断标记为不可自动重试以避免立即重发，但整条保存后处理链手动重跑时仍会再次发送通知。
