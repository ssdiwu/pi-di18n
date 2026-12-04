// Inventory Pi's shipped JavaScript text. Dynamic rendering and extension-owned
// strings require checking the producer separately. See doc/references/pi-1.8.0.md.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";

const [piRoot, acornPath, baseline] = process.argv.slice(2);
if (!piRoot || !acornPath) {
	console.error("Usage: node scripts/audit-pi-ui.mjs <pi-package-root> <acorn-module-path> [baseline-ref]");
	process.exit(1);
}
const require = createRequire(import.meta.url);
const { parse } = require(acornPath);
const dist = join(piRoot, "dist");
const version = JSON.parse(readFileSync(join(piRoot, "package.json"), "utf8")).version;
function readSource(path) {
	return baseline
		? require("node:child_process").execFileSync("git", ["show", `${baseline}:${relative(process.cwd(), path)}`], { encoding: "utf8" })
		: readFileSync(path, "utf8");
}
const packDir = "src/core-hacks-locales";
const textFiles = readdirSync(dist, { recursive: true }).filter((file) => file.endsWith(".js")).sort();
const literals = new Map();
const files = new Map();
function record(value, file, line) {
	if (!value || !/[A-Za-z]/.test(value)) return;
	const hits = literals.get(value) ?? [];
	if (!hits.some((hit) => hit.file === file)) hits.push({ file, line });
	literals.set(value, hits);
}
function visit(node, file) {
	if (node.type === "Literal" && typeof node.value === "string") record(node.value, file, node.loc.start.line);
	if (node.type === "TemplateLiteral") {
		record(node.quasis.map((part) => part.value.cooked ?? part.value.raw).join("{…}"), file, node.loc.start.line);
		for (const part of node.quasis) record(part.value.cooked ?? part.value.raw, file, part.loc.start.line);
	}
	for (const child of Object.values(node)) {
		if (child?.type) visit(child, file);
		else if (Array.isArray(child)) child.forEach((item) => { if (item?.type) visit(item, file); });
	}
}
for (const file of textFiles) {
	const source = readFileSync(join(dist, file), "utf8");
	files.set(file, source);
	visit(parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true }), file);
}
const packs = Object.fromEntries(readdirSync(packDir)
	.filter((file) => file.endsWith(".json") && file !== "semantic-bridge.json")
	.map((file) => {
		const path = join(packDir, file);
		const { locale, exact } = JSON.parse(readSource(path));
		return [locale, Object.keys(exact)];
	}));
const keys = [...new Set(Object.values(packs).flat())];
const zhKeys = packs["zh-CN"];
const bridges = JSON.parse(readSource(join(packDir, "semantic-bridge.json"))).templates;
const enBundle = JSON.parse(readSource("locales/en.json")).messages;
function normalized(value) {
	return value.replace(/\{[^{}]+\}/g, "{…}");
}
const bridgePatterns = new Set(bridges.map(({ pattern }) => normalized(pattern)));
const bundleSources = new Set(Object.entries(enBundle).filter(([key]) => key.startsWith("pi.slash.")).map(([, value]) => value));
const match = new Map(keys.map((key) => [key, [...files.values()].some((source) => source.includes(key))
	|| [...literals.keys()].some((value) => value.includes(key))]));
const unmatchedExact = Object.fromEntries(Object.entries(packs).map(([locale, entries]) => [locale, entries.filter((key) => !match.get(key))]));
const uncovered = [...literals].flatMap(([value, hits]) => {
	const sources = hits.filter(({ file }) => /^(modes\/interactive\/|core\/(?:slash-commands|notices|auth-storage|compaction)\b|main\.js$)/.test(file));
	return sources.length && !zhKeys.includes(value) && !bridgePatterns.has(normalized(value)) && !bundleSources.has(value)
		? [{ value, sources, partial: zhKeys.filter((key) => value.includes(key)) }] : [];
});
console.log(JSON.stringify({ version, files: textFiles.length, unmatchedExact, uncovered }, null, 2));
