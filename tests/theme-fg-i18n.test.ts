import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { I18nRegistry } from "../src/registry.ts";
import { patchThemeFgForTest } from "../src/core-hacks.ts";

function loadBundle(locale: string) {
	const path = join(process.cwd(), "locales", `${locale}.json`);
	return JSON.parse(readFileSync(path, "utf-8"));
}

function makeI18n(locale: string) {
	const i18n = new I18nRegistry({ locale, fallbackLocale: "en" });
	i18n.registerBundle(loadBundle("en"));
	i18n.registerBundle(loadBundle(locale));
	return i18n;
}

// Plain object stands in for Pi's theme proxy: same method surface, no TUI needed.
function makeTheme() {
	const wrap = (text: unknown) => `\u001b[38;5;102m${String(text)}\u001b[39m`;
	return {
		fg: (_color: string, text: unknown) => wrap(text),
		bg: (_color: string, text: unknown) => wrap(text),
		bold: (text: unknown) => wrap(text),
		italic: (text: unknown) => wrap(text),
	};
}

const wrap = (text: unknown) => `\u001b[38;5;102m${String(text)}\u001b[39m`;

describe("theme.fg key-name i18n", () => {
	it("纯键名 escape 在源头翻成译文，保留 ANSI 包裹", () => {
		const theme = makeTheme();
		expect(patchThemeFgForTest(theme, makeI18n("zh-CN") as any)).toBe(true);
		expect(theme.fg("dim", "escape")).toBe(wrap("Esc"));
		// 无真实译文的键（如 tab）保持原文
		expect(theme.fg("dim", "tab")).toBe(wrap("tab"));
	});

	it("复合键名按 + / 逐段翻译，缺译段保留原文", () => {
		const theme = makeTheme();
		patchThemeFgForTest(theme, makeI18n("zh-CN") as any);
		expect(theme.fg("dim", "escape/ctrl+c")).toBe(wrap("Esc/ctrl+c"));
		expect(theme.fg("dim", "up+enter")).toBe(wrap("↑+enter"));
	});

	it("混合句子整句不动，留给 exact 替换", () => {
		const theme = makeTheme();
		patchThemeFgForTest(theme, makeI18n("zh-CN") as any);
		const text = "Running... (escape to cancel)";
		expect(theme.fg("dim", text)).toBe(wrap(text));
	});

	it("en locale 不翻译", () => {
		const theme = makeTheme();
		patchThemeFgForTest(theme, makeI18n("en") as any);
		expect(theme.fg("dim", "tab")).toBe(wrap("tab"));
		expect(theme.fg("dim", "escape/ctrl+c")).toBe(wrap("escape/ctrl+c"));
	});

	it("text 非 string 直接透传 orig", () => {
		const theme = makeTheme();
		patchThemeFgForTest(theme, makeI18n("zh-CN") as any);
		expect(theme.fg("dim", 42 as any)).toBe(wrap(42));
		expect(theme.fg("dim", undefined as any)).toBe(wrap(undefined));
	});

	it("muted 等非 dim 色不翻译键名（bash 输出通路）", () => {
		const theme = makeTheme();
		patchThemeFgForTest(theme, makeI18n("zh-CN") as any);
		expect(theme.fg("muted", "escape")).toBe(wrap("escape"));
	});

	it("toolOutput 等非 dim 色不翻译复合键名（工具输出通路）", () => {
		const theme = makeTheme();
		patchThemeFgForTest(theme, makeI18n("zh-CN") as any);
		expect(theme.fg("toolOutput", "escape/ctrl+c")).toBe(wrap("escape/ctrl+c"));
	});

	it("dim 色复合键名仍逐段翻译（回归）", () => {
		const theme = makeTheme();
		patchThemeFgForTest(theme, makeI18n("zh-CN") as any);
		expect(theme.fg("dim", "escape/ctrl+c")).toBe(wrap("Esc/ctrl+c"));
	});

	it("dim 色非键名片段原样", () => {
		const theme = makeTheme();
		patchThemeFgForTest(theme, makeI18n("zh-CN") as any);
		expect(theme.fg("dim", "Branch summary (")).toBe(wrap("Branch summary ("));
	});

	it("二次 patch 不双包（幂等）", () => {
		const theme = makeTheme();
		const original = theme.fg;
		const zh = makeI18n("zh-CN") as any;
		expect(patchThemeFgForTest(theme, zh)).toBe(true);
		const firstPatched = theme.fg;
		expect(patchThemeFgForTest(theme, zh)).toBe(true);
		expect(theme.fg).toBe(firstPatched);
		expect((theme.fg as any).__pi_i18n_original__).toBe(original);
		expect(theme.fg("dim", "escape")).toBe(wrap("Esc"));
	});
});
