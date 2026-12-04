import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { visibleWidth } from "@earendil-works/pi-tui";
import {
	getCoreProbeDebug,
	getSemanticBridgeCompileDebugForTest,
	resetCoreProbe,
	translateUiLineForTest,
	translateUiLineWithWidthForTest,
} from "../src/core-hacks.ts";
import { I18nRegistry } from "../src/registry.ts";

const KEY_MESSAGES = {
	"key.alt": "Alt",
	"key.ctrl": "Ctrl",
	"key.escape": "Esc",
	"key.left": "Left",
	"key.n": "N",
	"key.p": "P",
	"key.r": "R",
	"key.s": "S",
	"key.shift": "Shift",
	"key.tab": "Tab",
};

function loadBundle(locale: string): any {
	return JSON.parse(readFileSync(join(process.cwd(), "locales", `${locale}.json`), "utf8"));
}

function api(locale: string, options?: { fallbackLocale?: string; messages?: Record<string, string> }): I18nRegistry {
	const fallbackLocale = options?.fallbackLocale ?? "en";
	const i18n = new I18nRegistry({ locale, fallbackLocale });
	if (fallbackLocale !== locale) i18n.registerBundle(loadBundle(fallbackLocale));
	const bundle = loadBundle(locale);
	if (options?.messages) Object.assign(bundle.messages, options.messages);
	i18n.registerBundle(bundle);
	return i18n;
}

const BATCH_TWO_CASES = [
	{
		source: "No sessions in current folder. Press tab to view all.",
		zhCN: "当前文件夹中没有会话。按 Tab 查看全部。",
		zhTW: "目前資料夾中沒有工作階段。按 Tab 檢視全部。",
	},
	{
		source: "No named sessions in current folder. Press ctrl+n to show all, or tab to view all.",
		zhCN: "当前文件夹中没有已命名会话。按 Ctrl+N 显示全部，或按 Tab 查看全部。",
		zhTW: "目前資料夾中沒有已命名工作階段。按 Ctrl+N 顯示全部，或按 Tab 檢視全部。",
	},
	{
		source: "enter to select · escape to go back",
		zhCN: "enter 选择 · Esc 返回",
		zhTW: "enter 選擇 · Esc 返回",
	},
] as const;

const CASES = [
	{
		source: "Replace current session with /tmp/test.jsonl?",
		zhCN: "将当前会话替换为 /tmp/test.jsonl？",
		zhTW: "將目前工作階段替換為 /tmp/test.jsonl？",
	},
	{
		source: "Failed to import session: File not found: /tmp/test.jsonl",
		zhCN: "导入会话失败：File not found: /tmp/test.jsonl",
		zhTW: "匯入工作階段失敗：File not found: /tmp/test.jsonl",
	},
	{
		source: "Running... (escape to cancel)",
		zhCN: "执行中…（Esc 可取消）",
		zhTW: "執行中…（Esc 可取消）",
	},
	{
		source: "Compacting context... (ctrl+r to cancel)",
		zhCN: "正在压缩上下文...（Ctrl+R 可取消）",
		zhTW: "正在壓縮上下文...（Ctrl+R 可取消）",
	},
	{
		source: "Auto-compacting... (shift+tab to cancel)",
		zhCN: "自动压缩中...（Shift+Tab 可取消）",
		zhTW: "自動壓縮中...（Shift+Tab 可取消）",
	},
	{
		source: "Context overflow detected, Auto-compacting... (alt+left to cancel)",
		zhCN: "检测到上下文溢出，自动压缩中...（Alt+Left 可取消）",
		zhTW: "偵測到上下文溢位，自動壓縮中...（Alt+Left 可取消）",
	},
	{
		source: "(exit 17)",
		zhCN: "（结束码 17）",
		zhTW: "（結束碼 17）",
	},
	{
		source: "Press ctrl+shift+p to show full startup help and loaded resources.",
		zhCN: "按 Ctrl+Shift+P 显示完整启动帮助与已加载资源。",
		zhTW: "按 Ctrl+Shift+P 顯示完整啟動說明與已載入資源。",
	},
	{
		source: "ctrl+s to save · escape to cancel",
		zhCN: "Ctrl+S 保存 · Esc 取消",
		zhTW: "Ctrl+S 儲存 · Esc 取消",
	},
	{
		source: "Output truncated. Full output: /tmp/output.log",
		zhCN: "输出已截断。完整输出：/tmp/output.log",
		zhTW: "輸出已截斷。完整輸出：/tmp/output.log",
	},
	...BATCH_TWO_CASES,
] as const;

beforeEach(() => {
	resetCoreProbe();
});

describe("semantic bridge", () => {
	it.each(CASES)("translates the whole zh-CN line: $source", ({ source, zhCN }) => {
		const i18n = api("zh-CN", { messages: KEY_MESSAGES });
		expect(translateUiLineForTest(i18n, source)).toBe(zhCN);
	});

	it.each(CASES)("translates the whole zh-TW line before legacy: $source", ({ source, zhTW }) => {
		const i18n = api("zh-TW", { messages: KEY_MESSAGES });
		expect(translateUiLineForTest(i18n, source)).toBe(zhTW);
	});

	it.each(CASES)("keeps the en baseline verbatim: $source", ({ source }) => {
		const i18n = api("en");
		expect(translateUiLineForTest(i18n, source)).toBe(source);
	});

	// The en fallback guard in translateSemanticBridge (`translated === core`) only
	// holds while every `key.*` entry in locales/en.json is an identity mapping.
	// Pin that precondition explicitly so a future en edit cannot silently turn
	// "fallback" into "re-emit English with ANSI stripped".
	it("pins the en fallback precondition: every key.* baseline value equals its own name", () => {
		const en = loadBundle("en") as { messages: Record<string, string> };
		const keyEntries = Object.entries(en.messages).filter(([k]) => k.startsWith("key."));
		expect(keyEntries.length).toBeGreaterThan(0);
		for (const [k, v] of keyEntries) expect(v, k).toBe(k.slice("key.".length));
	});

	it.each([
		"RunningX (escape to cancel)",
		"prefix Error: boom",
		"error: boom",
	])("does not hit the anchored, case-sensitive bridge for variant: %s", (source) => {
		const i18n = api("zh-CN", { messages: KEY_MESSAGES });
		const output = translateUiLineForTest(i18n, source);
		const point = getCoreProbeDebug().points.find((entry) => entry.id === "semantic-bridge");
		expect(point?.hits ?? 0).toBe(0);
		expect(output).not.toContain("pi.tui.");
	});

	it("preserves the source when the import confirmation translation is unavailable", () => {
		const source = "Replace current session with /tmp/test.jsonl?";
		const i18n = new I18nRegistry({ locale: "de", fallbackLocale: "de" });
		const bundle = loadBundle("de");
		delete bundle.messages["pi.tui.import.confirm"];
		i18n.registerBundle(bundle);
		expect(translateUiLineForTest(i18n, source)).toBe(source);
	});

	it("removes obsolete to-change fragments without polluting ordinary prose", () => {
		for (const locale of ["de", "es", "fr", "ja", "ko", "pt-BR", "zh-CN", "zh-TW"]) {
			const pack = JSON.parse(readFileSync(join(process.cwd(), "src/core-hacks-locales", `${locale}.json`), "utf8"));
			expect(pack.exact["Enter/Space to change"], locale).toBeUndefined();
			expect(pack.exact[" to change"], locale).toBeUndefined();
		}
		const source = "This feature is subject to change.";
		expect(translateUiLineForTest(api("zh-CN"), source)).toBe(source);
	});

	it.each(["zh-CN", "zh-TW"])("runs the %s semantic bridge before other layers", (locale) => {
		const i18n = api(locale, { messages: { "pi.tui.status.running": "橋接：{key}" } });
		expect(translateUiLineForTest(i18n, "Running... (escape to cancel)")).toBe("橋接：Esc");
	});

	it("preserves a whole-line dim ANSI wrapper around saveCancel", () => {
		const i18n = api("zh-CN", { messages: { "key.escape": "Esc" } });
		const source = "\x1b[2menter to save · escape/ctrl+c to cancel\x1b[22m";
		expect(translateUiLineForTest(i18n, source)).toBe("\x1b[2menter 保存 · Esc/ctrl+c 取消\x1b[22m");
	});

	it("preserves theme.fg dim ANSI and still translates KEY segments", () => {
		const i18n = api("zh-CN", { messages: KEY_MESSAGES });
		const source = "\x1b[38;5;102mRunning... (escape to cancel)\x1b[39m";
		expect(translateUiLineForTest(i18n, source)).toBe("\x1b[38;5;102m执行中…（Esc 可取消）\x1b[39m");
	});

	it("treats ANSI-wrapped en output as fallback without stripping its styling", () => {
		const i18n = api("en");
		const source = "\x1b[38;5;102mRunning... (escape to cancel)\x1b[39m";
		expect(translateUiLineForTest(i18n, source)).toBe(source);
		const point = getCoreProbeDebug().points.find((entry) => entry.id === "semantic-bridge");
		expect(point?.hits ?? 0).toBe(0);
	});

	it.each(BATCH_TWO_CASES)("translates ANSI-wrapped batch-two zh-CN line: $source", ({ source, zhCN }) => {
		const i18n = api("zh-CN", { messages: KEY_MESSAGES });
		const wrapped = `\x1b[2m${source}\x1b[22m`;
		expect(translateUiLineForTest(i18n, wrapped)).toBe(`\x1b[2m${zhCN}\x1b[22m`);
	});

	it.each(BATCH_TWO_CASES)("keeps ANSI-wrapped batch-two en fallback intact: $source", ({ source }) => {
		const i18n = api("en");
		const wrapped = `\x1b[2m${source}\x1b[22m`;
		expect(translateUiLineForTest(i18n, wrapped)).toBe(wrapped);
		const point = getCoreProbeDebug().points.find((entry) => entry.id === "semantic-bridge");
		expect(point?.hits ?? 0).toBe(0);
	});

	it("does not let a KEY placeholder swallow a prose prefix before selectBack", () => {
		const i18n = api("zh-CN", { messages: KEY_MESSAGES });
		const source = "Please press Enter to select · Esc to go back";
		expect(translateUiLineForTest(i18n, source)).toBe("Please press Enter 选择 · Esc 返回");
		const point = getCoreProbeDebug().points.find((entry) => entry.id === "semantic-bridge");
		expect(point?.hits ?? 0).toBe(0);
	});

	it("keeps middle ANSI outside the P0 bridge and falls back to exact", () => {
		const i18n = api("zh-CN", { messages: { "key.escape": "Esc" } });
		const source = "enter\x1b[0m to save · escape/ctrl+c to cancel";
		const output = translateUiLineForTest(i18n, source);
		const point = getCoreProbeDebug().points.find((entry) => entry.id === "semantic-bridge");
		expect(point?.hits ?? 0).toBe(0);
		expect(output).toContain("\x1b[0m");
		expect(output).toContain("enter");
		expect(output).toContain("保存");
		expect(output).toContain("取消");
	});

	it("keeps the ANSI-wrapped translation within tUiLine visible-width protection", () => {
		const i18n = api("zh-CN", { messages: KEY_MESSAGES });
		const source = "\x1b[38;5;102mRunning... (escape to cancel)\x1b[39m";
		const output = translateUiLineWithWidthForTest(i18n, source);
		expect(output).toBe("\x1b[38;5;102m执行中…（Esc 可取消）\x1b[39m");
		expect(visibleWidth(output)).toBeLessThanOrEqual(visibleWidth(source));
	});

	it("records a probe hit only for a successful semantic translation", () => {
		const i18n = api("zh-CN");
		translateUiLineForTest(i18n, "Failed to import session: File not found");
		const point = getCoreProbeDebug().points.find((entry) => entry.id === "semantic-bridge");
		expect(point).toMatchObject({ id: "semantic-bridge", hits: 1, translated: 1 });
	});

	it("compiles the imported template table once", () => {
		const i18n = api("zh-CN");
		const first = getSemanticBridgeCompileDebugForTest();
		for (const { source } of CASES) translateUiLineForTest(i18n, source);
		const second = getSemanticBridgeCompileDebugForTest();
		const { templates } = JSON.parse(readFileSync(join(process.cwd(), "src/core-hacks-locales/semantic-bridge.json"), "utf8"));
		expect(first).toEqual({ templates: templates.length, compiled: templates.length, compileCount: 1 });
		expect(second).toEqual(first);
	});

	it("localizes the capitalized Pi thinking shortcut while preserving the English source in en", () => {
		const source = "Shift+Tab cycles thinking levels in-session";
		expect(translateUiLineForTest(api("zh-CN"), source)).toBe("Shift+Tab 在会话内切换思考等级");
		expect(translateUiLineForTest(api("en"), source)).toBe(source);
	});

	it("keeps the provider and raw reason in the translated reasoning-drop notice", () => {
		const source = "OpenAI dropped 2 reasoning items: prefix_mismatch (details in session)";
		expect(translateUiLineForTest(api("zh-CN"), source)).toBe("OpenAI 丢弃了 2 个推理项: prefix_mismatch（详见会话）");
	});

	it("translates an unresolved stored key inside the styled login status row", () => {
		const source = "OpenAI • \x1b[31mstored key did not resolve\x1b[39m";
		expect(translateUiLineForTest(api("zh-CN"), source)).toBe("OpenAI • \x1b[31m已保存的密钥无法解析\x1b[39m");
	});

	it("ships an en baseline and matching placeholders for every template", () => {
		const bridge = JSON.parse(
			readFileSync(join(process.cwd(), "src/core-hacks-locales/semantic-bridge.json"), "utf8"),
		);
		const en = loadBundle("en");
		expect(bridge.version).toBe(1);
		for (const template of bridge.templates) {
			const baseline = en.messages[template.key];
			expect(baseline, template.key).toBeTypeOf("string");
			const placeholders = [...template.pattern.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1]);
			for (const placeholder of placeholders) {
				const target = template.params[placeholder] === "KEY" ? placeholder : template.params[placeholder];
				expect(baseline).toContain(`{${target}}`);
			}
		}
	});

	describe("leading/trailing padding (upstream renders hint lines indented)", () => {
		it("matches `  No sessions in current folder. ...` and restores the two-space indent", () => {
			const out = translateUiLineForTest(api("zh-CN"), "  No sessions in current folder. Press tab to view all.");
			expect(out).toBe("  当前文件夹中没有会话。按 tab 查看全部。");
		});

		it("padding + ANSI wrapper compose: both are restored around the translation", () => {
			const source = "\x1b[2m  No sessions in current folder. Press tab to view all.\x1b[22m";
			expect(translateUiLineForTest(api("zh-CN"), source)).toBe("\x1b[2m  当前文件夹中没有会话。按 tab 查看全部。\x1b[22m");
		});

		it("en fallback keeps padding and wrapper verbatim", () => {
			const source = "\x1b[2m  No sessions in current folder. Press tab to view all.\x1b[22m";
			expect(translateUiLineForTest(api("en"), source)).toBe(source);
		});

		// Leading/trailing whitespace is upstream indentation, not a "variant": the
		// line is matched on its trimmed body and the whitespace is restored.
		it.each([" Running... (escape to cancel)", "Running... (escape to cancel) "])(
			"single-space padding is restored around the translation: %j",
			(source) => {
				const i18n = api("zh-CN", { messages: KEY_MESSAGES });
				const out = translateUiLineForTest(i18n, source);
				// KEY_MESSAGES maps escape→Esc inside this block; padding must survive around it.
				const expected = source.startsWith(" ") ? " 执行中…（Esc 可取消）" : "执行中…（Esc 可取消） ";
				expect(out).toBe(expected);
			},
		);
	});
});
