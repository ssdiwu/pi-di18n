# pi-di18n

[English](./README.md) | [简体中文](./README-zh.md) | [日本語](./README-ja.md) | [한국어](./README-ko.md)

`pi-di18n` 是 [pi](https://github.com/earendil-works/pi-coding-agent) 的本地化扩展。它接续 `pi-i18n` 的完整 TUI i18n 与 `core-hacks` 路线，整合 `pi-compaction-i18n` 的摘要本地化能力，并新增 `/lang think`：让发给 LLM 的工具/参数说明跟随当前语言。

## 本地化范围

`pi-di18n` 分三条线：

| 线 | 给谁看 | 覆盖范围 |
|---|---|---|
| A 线：TUI 本地化 | 用户 | 按钮、selector、状态/警告/错误、slash 命令描述、session selector 文案 |
| B 线：思考语言本地化 | LLM | provider payload 里的 tool / parameter `description` |
| C 线：摘要本地化 | 用户 | `/compact` 与 `/tree` 摘要 |

## 功能

- **完整 TUI 本地化**：保留 `core-hacks`，运行时 patch pi 内部渲染路径，覆盖按钮、selector、状态消息和内置 slash 命令描述。Pi 1.8.0 的会话预览、可编辑文字及扩展提供的对话框与通知正文按原文显示。内置会话标签和 `/import` 确认框使用所选语言。
- **语义层 TUI 模板**：稳定的英文模板先经 locale bundle key 翻译，再走 exact 包；新增状态与帮助文案不再需要复制到每份 exact 包。
- **slash 命令描述**：为 Pi 内置 slash 命令提供 `pi.slash.<name>.description` 译文。
- **session selector 翻译**：覆盖 `Resume Session`、`Threaded`、`Recent`、`Fuzzy`、删除提示等可见文案。
- **不侵入状态栏**：不替换 pi 原生 footer/status bar，保留模型、目录、token、git、worktree 等状态信息。
- **runtime UI description 本地化**：异步本地化扩展、提示词模板、skill 命令在 autocomplete UI 里的说明，并写入本地缓存，不阻塞渲染。
- **LLM 思考语言本地化**：`/lang think on` 会替换 provider request payload 里的工具/参数说明，让模型读到当前 `/lang` 语言。
- **真实 provider payload 覆盖**：支持 OpenAI-style、Anthropic、Google/Gemini 三种工具 schema：
  - OpenAI-style：`tools[].function.description` 与 `function.parameters.properties.*.description`
  - Anthropic：`tools[].description` 与 `input_schema.properties.*.description`
  - Google/Gemini：`tools[].functionDeclarations[].description` 与 `parametersJsonSchema.properties.*.description`
- **12 语言预制 baseline**：内置 `zh-CN`、`zh-TW`、`ja`、`ko`、`ru`、`vi`、`es`、`pt-BR`、`de`、`fr`、`id`、`hi` 的离线翻译。
- **运行时兜底与缓存**：baseline 没覆盖的新工具会用当前 session 模型翻译，并缓存到 `~/.pi/agent/state/pi-di18n/think.json`；缓存按英文原文失效。
- **摘要本地化**：接管 `session_before_compact` 和 `session_before_tree`，让压缩摘要与分支摘要跟随 `/lang`。
- **扩展 i18n API 兼容**：保留 `pi-i18n/requestApi` 与 `pi-core/i18n/requestApi` 事件，供其他扩展请求翻译。

## 安装

发布后：

```bash
pi install npm:pi-di18n
```

本地开发：

```bash
pi install /absolute/path/to/pi-di18n
```

然后重启 pi。`/reload` 可重新加载扩展资源；但修改 `core-hacks` 后必须重启 pi，因为其 monkeypatch（猴子补丁）保留在当前进程中。

只测试当前 checkout、且不加载已安装扩展：

```bash
pi -ne -e /absolute/path/to/pi-di18n/index.ts --offline
```

## 使用

基础语言设置：

```text
/lang setup beginner
/lang zh-CN
/lang debug
/lang probe
```

开启 LLM 思考语言本地化：

```text
/lang think on
/lang think doctor
```

关闭：

```text
/lang think off
```

清理运行时翻译缓存：

```text
/lang think clear      # 清当前 locale
/lang think clear-all  # 清全部 locale
```

摘要本地化不需要额外命令。触发 `/compact` 或 `/tree` 分支摘要时，它会自动跟随当前 `/lang`。

## `/lang think` 行为

`/lang think` 不维护第二个语言设置，它只跟随当前 `/lang` locale。

```text
/lang zh-CN
/lang think on
```

该功能默认开启，全局默认记录在 `think.json` 的 `enabled`；`/lang think off` 只关闭当前会话。开启后按三层查询：

1. 随包预制 baseline；
2. 带英文原文失效比对的本地缓存；
3. 使用当前 session 模型的运行时 LLM 兜底。

安全边界：只翻译 prose `description`。工具名、参数名、`type`、`enum`、默认值、取值和 schema 结构都不翻译。

## 诊断

```text
/lang debug
/lang probe
/lang think doctor
```

`/lang think doctor` 会报告：

- 当前 locale 与开关状态；
- session 工具/参数数量；
- baseline 覆盖数量；
- 缓存数量；
- 英文原文变化导致的过期条目；
- 仍需运行时翻译的 pending 条目。

## 开发

测试命令和词典契约入口见[贡献指南](https://github.com/ssdiwu/pi-di18n/blob/HEAD/doc/README.md)。

```bash
npm install
npm test
npm pack --dry-run
```

词包对齐与终端界面冒烟检查：

```bash
node scripts/verify-core-hacks-locales.mjs --check
python3 scripts/tui-smoke.py
```

历史验证记录与各版本适配流水见 [`doc/references/`](https://github.com/ssdiwu/pi-di18n/tree/HEAD/doc/references/)。

## 目录结构

| 路径 | 说明 |
|---|---|
| `index.ts` | 扩展入口；注册 `/lang`、`core-hacks`、思考语言本地化与摘要本地化 hook |
| `src/core-hacks.ts` | TUI 本地化运行时 patch |
| `src/pi-ui.ts` | 工具渲染、按钮等 UI surface 的本地化 |
| `src/compaction/` | `/compact` 与 `/tree` 摘要本地化 |
| `src/think/` | B 线：LLM 思考语言本地化 |
| `src/think-locales/` | 预制 baseline：`en` 源基准 + 12 目标语言 |
| `scripts/export-think-baseline.mjs` | 导出 pi 内置工具英文说明；pi 升级时可重跑 |
| `locales/` | i18n bundle |
| `src/core-hacks-locales/` | `core-hacks` 的 exact / substring 翻译包，以及单份语义层桥模板表 |
| `tests/` | vitest 回归测试 |
| `AGENTS.md` | 工程约定与契约边界 |
| `PROGRESS.md` | 当前执行状态与接续位置（唯一正文） |
| `doc/架构/` | 当前机制正文：三线结构、数据流、patch 边界 |
| `doc/规格/` | 词典包键集契约（本项目的规格） |
| `doc/references/` | 证据、验证记录与归档的历史版本适配流水 |
| `doc/决策档案/` | ADR（难逆转决策刻碑） |
| `doc/术语表.md`、`doc/经验笔记.md` | 术语表；可复用做法与避坑经验 |
| `.artifacts/` | 本机原始现场（截图、抓包）；Git 忽略，不随仓库分发 |

## 兼容性

当前唯一受支持的基线是 `@earendil-works/pi-coding-agent` 1.8.0。

Pi 终端界面通过 `core-hacks` 补丁翻译内部渲染文案。使用 `/lang hacks` 可在当前 Pi 进程关闭或重新启用补丁。每次 Pi 升级后请运行以下命令。

```text
/lang debug
/lang probe
```

以及：

```bash
npm test
npm pack --dry-run
```

## 变更记录

已发布版本与用户可感知变化见 [`CHANGELOG.md`](./CHANGELOG.md)。

## License

MIT
