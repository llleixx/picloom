# Telegram Notification

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/telegram-notification/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/telegram-notification/README.zh-CN.md)

## Purpose

Send post-save text notifications to Telegram when the accumulated pipeline disposition matches selected statuses.

`builtin.telegram-notification` · `processor` · `post_save`

## Configuration

| Field            | Meaning                       | Required | Default               | Constraints                      |
| ---------------- | ----------------------------- | -------- | --------------------- | -------------------------------- |
| `botToken`       | Bot token                     | Yes      | —                     | secret                           |
| `chatId`         | Chat ID                       | Yes      | —                     | numeric string, may be negative  |
| `statuses`       | Notify on statuses            | Yes      | `["block", "delete"]` | 1–3 of `pass`, `block`, `delete` |
| `includeDetails` | Include previous step details | Yes      | `false`               | —                                |
| `timeoutMs`      | Timeout (ms)                  | Yes      | `10000`               | ≥ 100; ≤ 120000; advanced        |

## Usage example

Grant the bot permission to post in the target chat, then add a **Telegram Notification** step at the end of a post-save pipeline (after moderation steps) in **Configuration → Pipelines**.

```json
{
  "statuses": ["block", "delete"],
  "includeDetails": true,
  "timeoutMs": 10000,
  "botToken": "123456:YOUR_BOT_TOKEN",
  "chatId": "-1001234567890"
}
```

## Behavior and limitations

Messages include the current accumulated disposition, file ID and image URL (configure site or image origin so background tasks produce full URLs), with link previews disabled and no image attachment. When `includeDetails` is `true`, `details` from `previousResults` are appended and truncated to fit within a single 4096-character Telegram message.

Unmatched dispositions return `pass` with `{ "sent": false }`; sent messages return `pass` with the Telegram message ID, preserving prior `block` or `delete` decisions. A `delete` notification reflects the pipeline decision rather than completed replica deletion. Ambiguous network failures are marked non-retryable to avoid immediate resend, though re-running the post-save pipeline can still send another message.
