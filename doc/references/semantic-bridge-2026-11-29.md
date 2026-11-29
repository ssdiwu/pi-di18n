# 语义层桥验证（2026-11-29）

## 范围与基准

- 独立 detached worktree，基准 `bec9a362081355692ca247da75b7f1537ec3f8db`。
- 实现单份 `semantic-bridge.json`、13 条 P0 模板、exact/legacy 优先关系、KEY 拆段、缺 key 回落与编译缓存。
- 独审后修复首尾 ANSI 包裹失配：整行 CSI 前后缀先去色匹配、再套回译文；中间 ANSI 明确保持 exact 兜底。en fallback 用去色后的原文比较，避免把带 ANSI 的英文行误判为译文并剥掉着色。
- KEY 占位符在编译期只匹配合法键名段，避免把 `Type to filter · Enter` 等句子前缀吞进按键参数。
- 第二批新增会话目录为空、命名会话为空、设置子菜单选择/返回三条模板；从 8 个维护语言 exact 包删除 Pi 1.7 已无 UI 消费者的 ` to change` 与 `Enter/Space to change`。
- 按主树已整合的 locale 复制 `key.*` 基线；未提交、推送或发布。

## 自动验证

`npm test`：

```text
Test Files  35 passed (35)
Tests       238 passed (238)
```

`node scripts/verify-core-hacks-locales.mjs --check`：

```text
de: 408 entries, missing-vs-zh-CN=0, legacy-extra=2, empty=0, self-translated=3 -> OK
es: 408 entries, missing-vs-zh-CN=0, legacy-extra=2, empty=0, self-translated=8 -> OK
fr: 408 entries, missing-vs-zh-CN=0, legacy-extra=2, empty=0, self-translated=9 -> OK
ja: 408 entries, missing-vs-zh-CN=0, legacy-extra=2, empty=0, self-translated=0 -> OK
ko: 408 entries, missing-vs-zh-CN=0, legacy-extra=2, empty=0, self-translated=0 -> OK
pt-BR: 408 entries, missing-vs-zh-CN=0, legacy-extra=2, empty=0, self-translated=8 -> OK
zh-TW: 406 entries, missing-vs-zh-CN=0, legacy-extra=0, empty=0, self-translated=0 -> OK
```

## 真实 dist 探针

`.artifacts/probe-semantic.mjs` 用 Vite 将当前源码构建到 `.artifacts/semantic-dist/`，把 `core-hacks-locales/` 复制到产物旁，再从构建后的 `translateUiLineForTest` 导入执行。宿主包版本为 `@earendil-works/pi-coding-agent@1.6.0`。

```text
pi-coding-agent=1.6.0
"Error: boom" -> "错误：boom"
"Warning: careful" -> "警告：careful"
"Running... (escape to cancel)" -> "执行中…（Esc 可取消）"
"Compacting context... (ctrl+r to cancel)" -> "正在压缩上下文...（ctrl+r 可取消）"
"Auto-compacting... (shift+tab to cancel)" -> "自动压缩中...（shift+tab 可取消）"
"Context overflow detected, Auto-compacting... (alt+left to cancel)" -> "检测到上下文溢出，自动压缩中...（alt+← 可取消）"
"(exit 17)" -> "（结束码 17）"
"Press ctrl+shift+p to show full startup help and loaded resources." -> "按 ctrl+shift+p 显示完整启动帮助与已加载资源。"
"ctrl+s to save · escape to cancel" -> "ctrl+s 保存 · Esc 取消"
"Output truncated. Full output: /tmp/output.log" -> "输出已截断。完整输出：/tmp/output.log"
"\u001b[2menter to save · escape/ctrl+c to cancel\u001b[22m" -> "\u001b[2menter 保存 · Esc/ctrl+c 取消\u001b[22m"
"\u001b[38;5;102mRunning... (escape to cancel)\u001b[39m" -> "\u001b[38;5;102m执行中…（Esc 可取消）\u001b[39m"
"No sessions in current folder. Press tab to view all." -> "当前文件夹中没有会话。按 tab 查看全部。"
"\u001b[2mNo named sessions in current folder. Press ctrl+n to show all, or tab to view all.\u001b[22m" -> "\u001b[2m当前文件夹中没有已命名会话。按 ctrl+n 显示全部，或按 tab 查看全部。\u001b[22m"
"\u001b[38;5;102menter to select · escape to go back\u001b[39m" -> "\u001b[38;5;102menter 选择 · Esc 返回\u001b[39m"
en "\u001b[38;5;102mRunning... (escape to cancel)\u001b[39m" -> "\u001b[38;5;102mRunning... (escape to cancel)\u001b[39m"
compile={"templates":13,"compiled":13,"compileCount":1}
```

`escape` 与方向键已由复制来的 `key.*` 基线翻译；`tab`、`ctrl+n` 等未映射键名按设计保留原文。单测在内存 bundle 中注入完整 KEY 映射，已验证 `Tab`、`Ctrl+N` 等逐段翻译。

## 类型检查与未覆盖

- 仓库没有 `tsconfig.json`，裸 `npx tsc --noEmit` 在修改前即打印编译器帮助并退出 1。
- 使用 `--module esnext --moduleResolution bundler --strict --skipLibCheck` 对相关文件做 focused 检查，剩 2 个基线已有错误（`src/core-hacks.ts` `slashDescs` 索引 TS7053、`src/ui-localize/localize.ts` 的 `.ts` 导入 TS5097）；同一检查在 HEAD 基线上复现，无新增错误。
- 独审发现 ANSI 缺陷后已修复；主树整合后在真实 Pi 1.7.0 TUI 执行 `/lang probe`：12 个 probe 点全部 matched、零 unsafe，`semantic-bridge`（13 templates）与 `theme.fg` 各命中并翻译 1 次。真实 TUI 又暴露前导缩进失配（session-selector 的 `  No sessions…`），已修复并复验为 `当前文件夹中没有会话。按 tab 查看全部。`。Pi 1.6.0 dist 布局的真实 TUI 仍未验。
