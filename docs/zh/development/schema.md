# 配置表单与多语言

插件配置、请求参数和主题配置共用同一套精简的 JSON Schema 子集和 `messages` 多语言机制。写完 Schema，Picloom 会自动生成后台表单并做校验。

## 一个拿来就能改的综合示例

```ts
defaultLocale: "en-US",
messages: {
  "en-US": {
    "package.name": "Image resize",
    "group.basic": "Basic",
    "width.label": "Maximum width",
    "width.help": "Smaller images are kept as-is",
    "mode.fit": "Fit inside",
    "mode.cover": "Crop to fill",
  },
  "zh-CN": {
    "package.name": "图片缩放",
    "group.basic": "基础设置",
    "width.label": "最大宽度",
    "width.help": "不放大小图",
    "mode.fit": "等比缩放",
    "mode.cover": "裁剪填充",
  },
},
configSchema: {
  type: "object",
  properties: {
    enabled: { type: "boolean", default: true },
    width: {
      type: "integer",
      minimum: 1,
      default: 1280,
      "x-ui": {
        labelKey: "width.label",
        descriptionKey: "width.help",
        groupKey: "group.basic",
        order: 1,
        visibleWhen: { path: "/enabled", equals: true },
      },
    },
    mode: {
      type: "string",
      enum: ["fit", "cover"],
      default: "fit",
      "x-ui": { enumKeys: ["mode.fit", "mode.cover"] },
    },
  },
  required: ["enabled"],
  if: { properties: { enabled: { const: true } }, required: ["enabled"] },
  then: { required: ["width"] },
},
```

---

## 三类 Schema 的能力边界 {#三类-schema-的边界}

三者都可省略（省略等价于空对象 `{}`）；显式声明时根节点必须是 `type: "object"`：

| 能力                                       | 插件配置 (`configSchema`)                                                 | 请求参数 (`paramsSchema`)                          | 主题配置 (`configSchema`) |
| ------------------------------------------ | ------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------- |
| 字段类型                                   | `object` / `array` / `string` / `number` / `integer` / `boolean` / `null` | 仅一层 `string` / `number` / `integer` / `boolean` | 同插件配置                |
| 必填 (`required`)                          | 支持                                                                      | 不支持（全可选）                                   | 支持                      |
| 组合约束 (`allOf`/`if` 等)                 | 支持                                                                      | 仅单个参数内部                                     | 支持                      |
| 密钥与不可变 (`x-sensitive`/`x-immutable`) | 支持                                                                      | 不支持                                             | 不支持                    |
| 多语言文本 (`x-localized`)                 | 不支持                                                                    | 不支持                                             | 支持                      |

### 支持的关键字

| 分类         | 关键字                                                                                                                                                      |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 结构         | `$schema`、`type`、`properties`、`required`、`additionalProperties: false`、`items`                                                                         |
| 值与默认     | `enum`、`const`、`default`                                                                                                                                  |
| 数值         | `minimum`、`maximum`、`exclusiveMinimum`、`exclusiveMaximum`、`multipleOf`                                                                                  |
| 字符串       | `minLength`、`maxLength`、`pattern`、`format`（`date`/`time`/`date-time`/`duration`/`email`/`hostname`/`ipv4`/`ipv6`/`uri`/`uri-reference`/`uuid`/`regex`） |
| 数组         | `minItems`、`maxItems`、`uniqueItems`                                                                                                                       |
| 组合约束     | `allOf`、`anyOf`、`oneOf`、`not`、`if`、`then`、`else`                                                                                                      |
| Picloom 扩展 | `x-ui`、`x-sensitive`、`x-immutable`、`x-localized`                                                                                                         |

几条需要注意的硬规则：

- 每个字段必须有单一 `type`（不支持类型数组、`$ref`、开放对象或元组数组）；未声明的字段一律拒绝。
- 不要使用 JSON Schema 的 `title` / `description` 内联文案，一律用 `x-ui` 指向 `messages` 里的键。
- `allOf`/`anyOf`/`oneOf`/`not`/`if`/`then`/`else` 只能收窄已声明的字段约束，不能在分支里新增字段、`default` 或任何 `x-*` 扩展。

---

## 默认值、密钥与不可变字段 {#默认值与保存}

### 默认值（`default`）

- `default` 只用来初始化**新建表单**和**显式点击“新增一项”的数组元素**。
- 管理员清空字段后，保存和读取时都不会偷偷补回默认值；必填请用 `required` 或 `if/then` 声明。
- `""`、`false`、`0`、`[]` 都是有效的已填值，与字段缺失区分开。

### 密钥字段（`x-sensitive: true`） {#敏感字段与不可变字段}

- 仅插件配置可用。标记的字段（可以是字符串、对象或含敏感子字段的数组）会加密独立存储，不传给 `createInstance({ config })`，运行时通过 `services.readSecrets()` 读取。
- 默认值（`default`）不得包含敏感值：敏感字段本身不能声明 `default`，含敏感子字段的对象 `default` 只能填写普通兄弟字段，敏感数组不能声明 `default`。

### 不可变字段（`x-immutable: true`）

- 仅插件配置可用。创建后普通编辑不能修改或补填该字段；如果是数组，需直接标在数组节点上。
- 升级插件版本时允许初始化旧版中原本不存在的新不可变字段，但仍不能改动已有值。

---

## 表单显示提示（`x-ui`） {#表单提示}

所有 `x-ui` 字段都是可选的，只影响后台表单展示，不改变数据校验：

| 字段             | 类型                             | 作用                                                           |
| ---------------- | -------------------------------- | -------------------------------------------------------------- |
| `labelKey`       | `string`                         | 字段标签（省略时显示字段名）                                   |
| `descriptionKey` | `string`                         | 字段下方说明                                                   |
| `enumKeys`       | `string[]`                       | 与 `enum` 一一对应的选项文案                                   |
| `groupKey`       | `string`                         | 分组标题                                                       |
| `order`          | `number`                         | 排序权重（小的靠前）                                           |
| `advanced`       | `boolean`                        | 折叠进“高级选项”                                               |
| `widget`         | `"textarea" \| "password"`       | 多行文本框或密码遮罩（仅影响显示，存储密钥请用 `x-sensitive`） |
| `visibleWhen`    | `{ path: string; equals: Json }` | 当指定 JSON Pointer 的值相等时显示（隐藏不绕过校验）           |

---

## 多语言字典（`messages`） {#多语言字典}

插件和主题在顶层声明唯一的 `defaultLocale` 和 `messages`：

- 包的显示名称与可选简介使用固定键 `"package.name"`（`defaultLocale` 必填）和 `"package.description"`（可选）。
- `defaultLocale` 对应的字典必须包含**所有用到或翻译过的键**，且值非空；其他语言按需部分翻译即可。
- 语言代码使用规范 BCP 47（如 `en-US`、`zh-CN`、`ja`），不限于宿主内置语言。
- 查找顺序：**当前界面语言 → 基础语言（如 `zh`）→ 包的 `defaultLocale` → 键名本身**。

## 请求参数细节 {#请求参数}

- 上传和访问时，宿主只提取当前处理链步骤已勾选开放且请求中实际传入的参数键：未声明或未开放的查询参数会被直接忽略，未传入的参数在 `input.params` 中为 `undefined`（不会自动补入 `default`）。
- [单独处理已有图片](./processors/post-save.md)时，通过 `manual.paramsSchema` 声明参数，在 `input.manual.params` 中读取校验后的值。预设可限制按次开放的字段。
- 上传表单中的 `params` 是 JSON 字符串，值必须使用真实 JSON 类型（数值不能传 `"0"`，布尔不能传 `"false"`）。
- 访问 URL 的查询字符串（如 `?width=800&blur=false`）由宿主按声明类型解析；同一标量参数不能重复传。
- 把 Schema 抽成独立常量时，写成 `as const satisfies ConfigSchema`（从 `@picloom/plugin-sdk` 导入 `ConfigSchema` / `ParamsSchema`，或从 `@picloom/theme-sdk` 导入 `ThemeConfigSchema`）即可在 `definePlugin` / `defineTheme` 中保留完整类型推导。
