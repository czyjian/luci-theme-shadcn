import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(process.argv[2] || path.join(import.meta.dirname, ".."));
const staticRoot = path.join(root, "htdocs/luci-static");
const namespaced = root.endsWith("luci-theme-shadcn-shane");
const theme = namespaced ? "shadcn-shane" : "shadcn";
const read = (name) => fs.readFile(path.join(staticRoot, name), "utf8");
const sidebar = await read(`resources/sidebar-${theme}.js`);
const chart = await read(`resources/view/${theme}/cpe.js`);
const mainCss = await read(`${theme}/main.css`);
const chartCss = await read(`${theme}/cpe.css`);
assert(sidebar.includes("sidebar-stats"), "Missing sidebar traffic widget");
assert(sidebar.includes("下载速度") && sidebar.includes("上传速度"), "Missing sidebar rate labels");
assert(chart.includes("cpe-chart-area"), "Missing chart area rendering");
assert(chart.includes("requestAnimationFrame"), "Missing animated chart updates");
assert(chartCss.includes("cpe-chart-area"), "Missing chart area styles");
assert(mainCss.includes('"MiSans-VF"'), "Missing MiSans primary font");
const fontCss = await read("misans/MiSans-VF.css");
const urls = [...fontCss.matchAll(/url\(["']?([^\s)"']+)["']?\)/g)];
assert(urls.length > 0, "Missing offline font references");
for (const [, url] of urls) {
  assert(!/^(https?:)?\/\//.test(url), "Font must be bundled locally");
  const file = path.resolve(staticRoot, "misans", url);
  assert(file.startsWith(path.resolve(staticRoot, "misans") + path.sep));
  assert((await fs.stat(file)).size > 0, `Missing font: ${url}`);
}
console.log(`Verified sidebar rates, animated area chart, MiSans and ${urls.length} offline font files.`);
