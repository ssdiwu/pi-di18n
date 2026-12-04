# pi-di18n 执行进度与当前状态

> 本文件是 pi-di18n 的**当前执行状态与接续位置**唯一正文。顶部写当前状态，历史阶段向下累积，不从旧阶段表倒推现状。机制与规格分别见 [doc/架构/](doc/架构/) 与 [doc/规格/](doc/规格/)，证据见 [doc/references/](doc/references/)。

## 当前状态（2026-12-04）

**当前版本 0.3.1（已定版，待打标签与发布）。** Pi 1.8.0 适配已完成第四轮实施者复验，接续为独立复查。** 快捷键章节和表头、扩展对话框按键提示、导入通知与会话缓存字段均经本机复验。简繁的 `/lang hacks` 可在同一进程关闭并重新挂接命令、会话选择器和扩展对话框补丁。

**验证**：`npm test` 37 文件、303 用例通过。词包校验、文案复扫、思考语言基线导出、打包清单与差异检查通过。标准终端冒烟 3/3。简中、繁中、英文定向探针各 50/50，含成功导入与前后 15/15 的探针登记。其余六语的 11 条遗留语义模板、全量文案、窄终端及远程请求的验证边界见 [Pi 1.8.0 文案审计](doc/references/pi-1.8.0.md#第四轮复验2026-12-04)。

## 发布记录

**0.3.1 已定版**（待打 tag `v0.3.1` 与发布，2026-12-04）：修正两版 README 对 `/lang think` 默认态的说明（默认开启，`/lang think off` 仅关闭当前会话）；中英两份 CHANGELOG 已定版并随 npm 包发布。

**0.3.0 已发布**（tag `v0.3.0`，2026-12-04）：Pi 1.8.0 兼容基线，八种非英语界面词包补齐 Pi 1.8.0 新增文案，并保留 `/resume`、`/tree` 与扩展对话框原文；中英两份 CHANGELOG 已定版并随 npm 包发布。

**0.2.6 已发布**（tag `v0.2.6`，2026-11-29）：安全修复（原型键泄露）、扩展自定义消息隔离、翻译提速 8 倍；中英两份 CHANGELOG 已定版并随 npm 包发布。

**0.2.5 已发布**（tag `v0.2.5`，2026-11-29）。

本批（语义层桥 + 按键名源头翻译，详见 [0.2.5 段](#025-语义层桥--按键名源头翻译2026-11-29)与 [验证记录](doc/references/semantic-bridge-2026-11-29.md)）：TUI 动态文案改走「按键名源头翻译（theme.fg，仅 dim 色）→ 语义句型模板（semantic-bridge.json → `pi.tui.*` → registry.t()）」两层，exact 整句包降级为兼容层不再新增词条；随 Pi 1.7 删除 2 条无消费者片段键。架构决策见 [ADR 0005](doc/决策档案/0005-TUI文案翻译走按键名源头与语义句型两层.md)。

**验证**：`npm test` 35 文件 238/238；词典对齐 8 包通过；`npm pack` 清单核对通过；标准冒烟 `tui-smoke.py` 3/3。真实 TUI 双版本通过——Pi 1.7.0（bundle）与 Pi 1.6.0（dist，bundle/cli.js 入口）`/lang probe` 均 12 个 probe 点全部 matched、零 unsafe、`semantic-bridge`（13 templates）与 `theme.fg` 各命中翻译；自定义键位（cancel→ctrl+x）真机验证译文自动跟随（`enter 保存 · ctrl+x 取消`）。

## 0.2.5 语义层桥 + 按键名源头翻译（2026-11-29）

- **第 3 片语义层桥**：13 条英文模板（10 条 P0 + 3 条会话目录为空/命名会话为空/设置子菜单选择返回）经 `semantic-bridge.json` 映射到 `pi.tui.*`，在 exact/legacy 之前调用 registry；缺 key 与 en fallback 保留旧路径。匹配前剥离 ANSI 包裹与前导缩进，命中后重套；en 场景不剥色；KEY 型占位符只捕获合法键名段，不吞句子前缀。
- **第 1 片 `theme.fg`**：patch Pi 运行时 backing `Theme` 实例（`theme` 是 Proxy），仅 `dim` 色且整个 text 是按键名时按 `+`/`/` 逐段查 `key.<段>`；`muted`/`toolOutput`/`thinkingText` 等模型输出通路不翻。
- **第 2 片否决**：`Text`/`theme.fg` 整句出口不能替代组件黑名单——工具/bash 输出与可见思考经这两处，`Text` 无来源元数据。证据要点已抄录 ADR 0005。
- **过程**：两片独立 worktree 实现后整合，经两轮未参与者独审（第二轮零阻塞）；渲染层缺陷（ANSI 包裹、前导缩进、KEY 捕获过宽）均由真实 TUI 探针/实施者测试暴露并修复。死键盘点：exact 包 408 条中整串 1.7 零命中 98 条，其中 61 条为运行时拼装 key-hint（保留），真死键随批次清理。
- **自动验证**：`npm test` 35 文件 238/238，词典对齐检查通过，tsc 与基线一致（2 个既有），`npm pack --dry-run` 清单核对通过。

## 0.2.4 状态（2026-11-25）

按 Pi 1.6.0 准备并发布（tag `v0.2.4`）。命令补全改在创建提供器时翻译并保留来源标签，思考语言覆盖 Anthropic 会话中新增的工具。验证记录见 [Pi 1.6.0 适配](doc/references/pi-1.6.0.md)。

## 0.2.3 状态（2026-11-14）

**版本**：0.2.3（`package.json` 为唯一权威），`CHANGELOG.md` 同步定版。

**已落地**：三条本地化线全部可用——A 线 TUI（core-hacks 运行时 patch + runtime UI 描述缓存）、B 线 思考语言（baseline → 缓存 → LLM 兜底三层）、C 线 摘要（compact/tree 本地化）。兼容基线 Pi 1.5.x，词包覆盖 9 个 core-hacks 语言 + 25 个 UI locale + 12 个 think baseline 语言。

**本批完成**：设置值本地化三修复 + think 全局默认磁盘毒化修复 + 文档结构重组（Cozuo 式）。详见 [references/settings-localization-think-switch-2026-11-14.md](doc/references/settings-localization-think-switch-2026-11-14.md)。

**验证现状**：`npm test` 155/155 通过；`npm pack --dry-run` 通过；`scripts/verify-core-hacks-locales.mjs --check` 通过；`scripts/tui-smoke.py` 真实 TUI 冒烟通过。

**已完成的路线图切片**（B 线思考语言本地化，2026-11 完成）：切片 0 预制 baseline → 切片 1 核心通路 → 切片 2 baseline 接入 → 切片 3 健壮性与可观测性 → 切片 4 测试与文档。原始切片设计与风险表见 [references/roadmap-b-line-2026-11.md](doc/references/roadmap-b-line-2026-11.md)。

## 已知未覆盖

- Pi 1.8.0 的待验证界面和真实远程路径见 [本次审计](doc/references/pi-1.8.0.md#待验证及覆盖缺口)。
- 非维护语言（zh-CN 之外未列入 9 个 core-hacks 维护语言的用户）在 TUI 细节上会残留英文，属词包覆盖范围问题，不是机制缺口。
- 当前基线的真实 TUI 验证以本机 Pi 1.8.0 伪终端为准，其他终端渲染器尚未验证。
- en fallback 依赖 `locales/en.json` 的 `key.*` 为 identity 映射，已由测试钉住（`pins the en fallback precondition`）；若未来 en 词包要显示不同的键名形态，需先改 fallback 判定。

## 接续位置

新会话接手时：

1. 读 `README.md`（入口与安装）、本文件（当前状态）、`doc/README.md`（导航）。
2. 按改动范围读 `doc/架构/`（机制）、`doc/规格/`（词包契约）、`AGENTS.md`（规则）；架构决策背景读 [doc/决策档案/](doc/决策档案/)（0005 为最新）。
3. 改动后按 `AGENTS.md` 的验证分级执行；证据落 `doc/references/`，本文件更新「当前状态」段。
