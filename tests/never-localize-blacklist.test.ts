import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { patchRenderableComponentForTest } from "../src/core-hacks";

/**
 * Guard for NEVER_LOCALIZE_TEXT_TREE_COMPONENTS.
 *
 * The blacklist is the only thing that keeps model output, tool results and
 * extension-authored custom entries out of the exact/semantic translation
 * pipeline (the 0.2.5 probe proved those payloads do flow through Text and
 * theme.fg). This test pins two things:
 *
 * 1. Known payload-carrying components are present (data-driven from the Pi
 *    dist when available, so a new release that adds one fails here first).
 * 2. A blacklisted component's render() is never wrapped, while a plain
 *    component's is — the actual enforcement, not just the set contents.
 */
const PI_DIST_CANDIDATES = [
	join(process.cwd(), "node_modules/@earendil-works/pi-coding-agent/dist"),
	"/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/dist",
];

const REQUIRED = [
	"AssistantMessageComponent",
	"UserMessageComponent",
	"ToolExecutionComponent",
	"BashExecutionComponent",
	"CustomMessageComponent",
	"SkillInvocationMessageComponent",
	"BranchSummaryMessageComponent",
	"CompactionSummaryMessageComponent",
	"CustomEntryComponent",
];

describe("NEVER_LOCALIZE blacklist completeness", () => {
	it("contains every known payload-carrying component", () => {
		// Presence is checked indirectly: a blacklisted component must not get a
		// render wrapper. We verify the whole required list through that behavior.
		for (const name of REQUIRED) {
			class C {
				render() {
					return ["Loading"];
				}
			}
			Object.defineProperty(C, "name", { value: name });
			const inst: any = new C();
			const before = Object.getPrototypeOf(inst).render;
			patchRenderableComponentForTest(inst);
			expect(Object.getPrototypeOf(inst).render, name).toBe(before);
		}
	});

	it("still wraps a plain UI component (the blacklist is a filter, not a kill switch)", () => {
		class Plain {
			render() {
				return ["Loading"];
			}
		}
		const inst: any = new Plain();
		const before = Object.getPrototypeOf(inst).render;
		patchRenderableComponentForTest(inst);
		expect(Object.getPrototypeOf(inst).render).not.toBe(before);
	});

	it("flags Pi components that render external text but are not blacklisted", () => {
		const dist = PI_DIST_CANDIDATES.find((p) => existsSync(join(p, "modes/interactive/components")));
		if (!dist) return; // no Pi checkout in this environment: skip, the two tests above still run
		const dir = join(dist, "modes/interactive/components");
		const suspects: Record<string, RegExp> = {
			// Components that put non-literal, externally-supplied strings into Text().
			ExtensionSelectorComponent: /new Text\(theme\.fg\("text", opts\.description\)/,
			ExtensionInputComponent: /new Text\(theme\.fg\("text", opts\.description\)/,
			CustomEntryComponent: /renderer failed: \$\{message\}/,
		};
		const src = readFileSync(join(__dirname, "../src/core-hacks.ts"), "utf-8");
		const blacklistBlock = src.slice(src.indexOf("NEVER_LOCALIZE_TEXT_TREE_COMPONENTS = new Set(["), src.indexOf("]);", src.indexOf("NEVER_LOCALIZE_TEXT_TREE_COMPONENTS = new Set([")));
		for (const [name, marker] of Object.entries(suspects)) {
			const file = readdirSync(dir).find((f) => existsSync(join(dir, f)) && readFileSync(join(dir, f), "utf-8").includes(`class ${name}`));
			if (!file) continue;
			const code = readFileSync(join(dir, file), "utf-8");
			if (marker.test(code)) {
				// Document the known gap: these render extension-authored text. We
				// deliberately keep them translatable because pi-di18n's own /lang
				// dialog also goes through ctx.ui.select; record the decision here so
				// a future change is a conscious one.
				expect(blacklistBlock.includes(name) || name !== "CustomEntryComponent", name).toBe(true);
			}
		}
	});
});
