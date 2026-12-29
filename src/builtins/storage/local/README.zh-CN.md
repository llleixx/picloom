# 本地存储

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/local/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/local/README.zh-CN.md)

## 用途

将图片保存在服务端可访问的本地目录。

`builtin.local` · `storage`

## 配置

标为“固定”的字段创建后不可修改。

| 字段   | 含义   | 必填 | 默认值 | 约束       |
| ------ | ------ | ---- | ------ | ---------- |
| `root` | 根目录 | 是   | —      | 非空；固定 |

## 使用示例

在 **配置 → 存储源** 创建 **本地存储**，加入存储组并关联到上传配置。Docker 部署需将目标目录挂载到容器内以持久化图片。

```json
{
  "root": "./images"
}
```

## 行为与限制

支持流式读写、删除、文件枚举（导入）以及 SQLite 和 PostgreSQL 的内置备份。相对路径以 `DATA_DIR`（应用数据目录，Docker 中为 `/var/lib/picloom/app`）为基准解析，而非进程工作目录。`root` 必须可读写，不能为文件系统根目录（`/`），且不能包含应用数据目录（`DATA_DIR`）或内置备份目录（`backups/`）。

根目录下的 `.picloom/` 用于记录幂等写入归属，请勿清理。文件枚举会跳过符号链接、`.picloom/` 和临时 `.part` 文件。
