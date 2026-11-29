# pi-di18n 执行计划与当前状态

> 本文件是 pi-di18n 的**当前执行状态与接续位置**唯一正文。顶部写当前状态，历史阶段向下累积，不从旧阶段表倒推现状。机制与规格分别见 [doc/架构/](doc/架构/) 与 [doc/规格/](doc/规格/)，证据见 [doc/references/](doc/references/)。

## 当前状态（2026-11-25）

0.2.4 已按 Pi 1.6.0 准备，等待独审和发布操作。命令补全改在创建提供器时翻译并保留来源标签，思考语言覆盖 Anthropic 会话中新增的工具。验证记录见 [Pi 1.6.0 适配](doc/references/pi-1.6.0.md)。

### 语义层桥 + 按键名源头翻译（0.2.5，2026-11-29 已定版待发布）

- **第 3 片语义层桥**：13 条英文模板（10 条 P0 + 3 条会话目录为空/命名会话为空/设置子菜单选择返回）经 `semantic-bridge.json` 映射到 `pi.tui.*`，在 exact/legacy 之前调用 registry；缺 key 与 en fallback 保留旧路径。匹配前先剥离 ANSI 包裹，命中后重套前后缀，en 场景不剥色；KEY 型占位符只捕获合法键名段，不吞句子前缀。随 Pi 1.7 删除无消费者的 ` to change`/`Enter/Space to change` 片段键（8 包同步）。
- **第 1 片 `theme.fg`**：patch Pi 运行时 backing `Theme` 实例（`theme` 是 Proxy），仅 `dim` 色且整个 text 是按键名时按 `+`/`/` 逐段查 `key.<段>`；`muted`/`toolOutput`/`thinkingText` 等模型输出通路不翻。
- **第 2 片否决**：`Text`/`theme.fg` 整句出口不能替代组件黑名单——工具/bash 输出与可见思考经这两处，`Text` 无来源元数据。证据见 `.artifacts/probe-text-sources.json`。
- 两片已整合、经未参与者独审；ANSI 锚定缺陷由真实 TUI 探针暴露并修复，KEY 捕获过宽由实施者测试发现并修复。架构决策见 ADR 0005。
- 自动验证：`npm test` 35 文件 238/238，词典对齐检查通过，tsc 与 HEAD 基线一致（2 个既有）。真实 Pi 1.7.0 TUI `/lang probe`：12 个 probe 点全部 matched、零 unsafe，`semantic-bridge` 与 `theme.fg` 各命中并翻译 1 次。
- 待办：Pi 1.6.0 dist 布局的真实 TUI 未验（本机全局为 1.7.0）；commit 待 507 授权。证据见 [语义层桥验证](doc/references/semantic-bridge-2026-11-29.md)。

## 0.2.3 状态（2026-11-14）

**版本**：0.2.3（`package.json` 为唯一权威），`CHANGELOG.md` 同步定版。

**已落地**：三条本地化线全部可用——A 线 TUI（core-hacks 运行时 patch + runtime UI 描述缓存）、B 线 思考语言（baseline → 缓存 → LLM 兜底三层）、C 线 摘要（compact/tree 本地化）。兼容基线 Pi 1.5.x，词包覆盖 9 个 core-hacks 语言 + 25 个 UI locale + 12 个 think baseline 语言。

**本批完成**：设置值本地化三修复 + think 全局默认磁盘毒化修复 + 文档结构重组（Cozuo 式）。详见 [references/settings-localization-think-switch-2026-11-14.md](doc/references/settings-localization-think-switch-2026-11-14.md)。

**验证现状**：`npm test` 155/155 通过；`npm pack --dry-run` 通过；`scripts/verify-core-hacks-locales.mjs --check` 通过；`scripts/tui-smoke.py` 真实 TUI 冒烟通过。

**待办**：无阻塞项。下一批工作的候选见「已知未覆盖」。

| 项 | 状态 | 说明 |
|---|---|---|
| 发版 0.2.3 | 已完成 | 版本号、CHANGELOG 定版、commit、tag `v0.2.3`、push、`npm publish` 均已执行（2026-11-14，registry 已可查 0.2.3） |
| 文档结构改 Cozuo 式 | 已完成 | PLAN/架构/规格/references 分层，AGENTS.md 三节，`.artifacts/` 本机现场机制 |

**已完成的路线图切片**（B 线思考语言本地化，2026-11 完成）：切片 0 预制 baseline → 切片 1 核心通路 → 切片 2 baseline 接入 → 切片 3 健壮性与可观测性 → 切片 4 测试与文档。原始切片设计与风险表见 [references/roadmap-b-line-2026-11.md](doc/references/roadmap-b-line-2026-11.md)。

## 已知未覆盖

- Pi 1.6.0 之后的 Pi 版本未做兼容探测（core-hacks 锚点依赖实际产物，升级后须重跑全套验证）。
- 非维护语言（zh-CN 之外未列入 9 个 core-hacks 维护语言的用户）在 TUI 细节上会残留英文，属词包覆盖范围问题，不是机制缺口。
- 真实 TUI 验证以本机 Pi 1.6.0 伪终端为准，未覆盖其它终端渲染器差异。

## 接续位置

新会话接手时：

1. 读 `README.md`（入口与安装）、本文件（当前状态）、`doc/README.md`（导航）。
2. 按改动范围读 `doc/架构/`（机制）、`doc/规格/`（词包契约）、`AGENTS.md`（规则）。
3. 改动后按 `AGENTS.md` 的验证分级执行；证据落 `doc/references/`，本文件更新「当前状态」段。
