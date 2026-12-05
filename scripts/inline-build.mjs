/* Builds a fully self-contained single HTML file from dist/.
   Every asset (JS, CSS, fonts, favicon) is inlined and base64-encoded so the
   result makes zero network requests — useful for hosts that only accept a
   single HTML file. Run: bun run build && node scripts/inline-build.mjs

   Note: all replacements use callback functions, never replacement strings.
   Minified JS contains sequences like "$&" and "$'" which String.replace
   would expand into copies of the surrounding document. */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";

const dist = path.resolve("dist");
const read = (rel) => readFile(path.join(dist, rel));
const readDist = (rel) => readFileSync(path.join(dist, rel.replace(/^\//, "")));

let html = (await read("index.html")).toString();

const jsName = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
const cssName = html.match(/href="(\/assets\/[^"]+\.css)"/)?.[1];
if (!jsName || !cssName) throw new Error("dist/index.html has no hashed JS/CSS entry — run the build first.");

let css = (await read(cssName)).toString();
css = css.replace(/url\((\/assets\/[^)]+\.woff2)\)/g, (_, url) => {
  const b64 = readDist(url).toString("base64");
  return `url(data:font/woff2;base64,${b64})`;
});

let js = (await read(jsName)).toString();
js = js.replace(/<\/script/gi, () => "<\\/script");

const iconB64 = readDist("favicon.svg").toString("base64");

// Remove the external references first.
html = html
  .replace(/\s*<script type="module"[^>]*src="[^"]+\.js"><\/script>/, () => "")
  .replace(/\s*<link rel="stylesheet"[^>]*>/, () => "")
  .replace(/\s*<link rel="icon"[^>]*>/, () => "");

// Inject the inlined assets, again only via callbacks.
html = html.replace(
  "</head>",
  () => `    <link rel="icon" href="data:image/svg+xml;base64,${iconB64}" />\n    <style>${css}</style>\n  </head>`,
);
html = html.replace(
  '<div id="root"></div>',
  () => `<div id="root"></div>\n    <script type="module">${js}</script>`,
);

if (/\/assets\//.test(html)) throw new Error("Single-file build still references /assets — not self-contained.");
if (html.match(/<script type="module">/g)?.length !== 1) throw new Error("Expected exactly one inlined script tag.");

await mkdir("upload-this", { recursive: true });
await writeFile("upload-this/index.html", html);

const kb = (Buffer.byteLength(html) / 1024).toFixed(1);
console.log(`upload-this/index.html written — ${kb} KB, no external requests.`);
