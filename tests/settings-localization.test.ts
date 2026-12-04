import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => { process.env.PI_DI18N_STATE_DIR = "/dev/null"; });
import { I18nRegistry } from "../src/registry.ts";
import { translateUiLineForTest } from "../src/core-hacks.ts";

const PACK_DIR = join(process.cwd(), "src/core-hacks-locales");
const NOTICE_COPY = [
	["Notices", "通知", "通知"],
	["Cache misses", "缓存未命中", "快取未命中"],
	["Cache warming", "缓存预热", "快取預熱"],
	["Compaction costs", "压缩费用", "壓縮費用"],
	["Reasoning drops", "推理丢弃", "推理捨棄"],
	["Notices about cache misses, cache warming, compaction costs and dropped reasoning", "缓存未命中、缓存预热、压缩费用和推理丢弃的通知", "快取未命中、快取預熱、壓縮費用及推理捨棄的通知"],
	["Show a notice when a response re-bills a significant part of the prompt cache", "响应中有大量提示词缓存被重新计费时显示通知", "回應中有大量提示詞快取被重新計費時顯示通知"],
	["Show the cost of cache warming requests", "显示缓存预热请求的费用", "顯示快取預熱請求的費用"],
	["Show the cost of compactions and branch summaries", "显示压缩和分支摘要的费用", "顯示壓縮和分支摘要的費用"],
	["Show a notice when a provider drops reasoning items from a request", "提供商从请求中丢弃推理项时显示通知", "供應商從請求中捨棄推理項目時顯示通知"],
] as const;

function api(locale: string) {
	const i18n = new I18nRegistry({ locale, fallbackLocale: "en" });
	for (const language of new Set(["en", locale])) {
		i18n.registerBundle(JSON.parse(readFileSync(join(process.cwd(), "locales", language + ".json"), "utf8")));
	}
	return i18n;
}

describe("Pi 1.8 settings localization", () => {
	it("translates the notices submenu in every maintained non-English locale", () => {
		const files = readdirSync(PACK_DIR).filter((file) => file.endsWith(".json") && file !== "en.json" && file !== "semantic-bridge.json").sort();
		expect(files).toEqual(["de.json", "es.json", "fr.json", "ja.json", "ko.json", "pt-BR.json", "zh-CN.json", "zh-TW.json"]);
		for (const file of files) {
			const i18n = api(file.slice(0, -5));
			for (const [source, zhCN, zhTW] of NOTICE_COPY) {
				const output = translateUiLineForTest(i18n, source);
				expect(output, `${file}: ${source}`).not.toBe(source);
				if (file === "zh-CN.json") expect(output).toBe(zhCN);
				if (file === "zh-TW.json") expect(output).toBe(zhTW);
			}
		}
	});

	it("translates current output padding wording and preserves the value", () => {
		const zhCN = api("zh-CN");
		expect(translateUiLineForTest(zhCN, "Horizontal padding for messages, tool output, and command output")).toBe("消息、工具输出和命令输出的水平内距");
		expect(translateUiLineForTest(zhCN, "  Output padding 1")).toBe("  输出内距 1");
		const zhTW = api("zh-TW");
		expect(translateUiLineForTest(zhTW, "Output padding")).toBe("輸出內距");
		expect(translateUiLineForTest(zhTW, "Horizontal padding for messages, tool output, and command output")).toBe("訊息、工具輸出和命令輸出的水平內距");
	});

	// Pi 真实链路：activateItem() 用 values.indexOf(currentValue) 循环切换、
	// 子菜单用值相等预选，因此 currentValue 必须始终保留英文原始值；翻译只
	// 发生在 renderMainList 渲染期间（渲染后还原）。否则首次切换会从中文
	// 跳回第一项（截图问题：切换后 TUI 模式值从「全屏」变回英文 fullscreen）。
	it("renders enum values localized while keeping the stored value verbatim", async () => {
		const { patchSettingsListForTest } = await import("../src/core-hacks.ts");
		const zhCN = api("zh-CN");

		// 模拟 Pi SettingsList 的最小行为（含原始 activateItem 的 indexOf 循环）。
		class MockSettingsList {
			items = [
				{ id: "tui-mode", label: "TUI mode", currentValue: "fullscreen", values: ["regular", "fullscreen"] },
				{ id: "warnings", label: "Warnings", currentValue: "configure", submenu: () => ({}) },
				];
			renderMainList(width: number) {
				return this.items.map((i: any) => `${i.label} ${i.currentValue}`.padEnd(width));
			}
			activateItem() {
				const item = this.items[0];
				const next = item.values[(item.values.indexOf(item.currentValue) + 1) % item.values.length];
				item.currentValue = next;
			}
		}
		const list: any = new MockSettingsList();
		patchSettingsListForTest(list, zhCN);
		const lines = list.renderMainList(80);
		expect(lines[0]).toContain("TUI 模式");
		expect(lines[0]).toContain("全屏");
		expect(list.items[0].currentValue).toBe("fullscreen"); // 渲染后还原

		// 译文比原文宽的枚举值不能被宽度保护截断（all → 全…）：值不是预宽行，
		// 上游渲染会自己按剩余宽度截断，这里不该提前限宽。
		list.items[0].currentValue = "all";
		const wide = list.renderMainList(80);
		expect(wide[0]).toContain("全部");
		expect(wide[0]).not.toContain("…");
		expect(list.items[0].currentValue).toBe("all");

		list.activateItem(); // Enter 循环切换：indexOf 依赖原始值
		expect(list.items[0].currentValue).toBe("regular");
		const after = list.renderMainList(80);
		expect(after[0]).toContain("常规");
		expect(list.items[0].currentValue).toBe("regular");

		// 子菜单预选同样依赖原始值相等。
		expect(list.items[1].currentValue).toBe("configure");
		expect(typeof list.items[1].submenu()).toBe("object");
	});
});
