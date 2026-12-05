/* Generates the PWA icon set from one vector master.
 *
 * Run: node scripts/generate-icons.mjs
 * Output is committed, so builds never need this script or its dependency.
 *
 * The mark is a bowl with steam on an indigo field. Two variants are produced:
 *  - "any"      art fills the canvas, visually centred
 *  - "maskable" art is inset to the safe zone so Android can crop to a circle
 */
import sharp from "sharp";
import { mkdir, writeFile } from "node:fs/promises";

const OUT = "public/icons";

const BG = `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#6d63f5"/>
      <stop offset="1" stop-color="#4338ca"/>
    </linearGradient>`;

/** The artwork on a 512 canvas, drawn at the origin. */
const ART = `
  <rect x="96" y="236" width="320" height="30" rx="15" fill="#ffffff" opacity="0.45"/>
  <path d="M112 266h288c0 80-64 144-144 144s-144-64-144-144z" fill="#ffffff"/>
  <path d="M188 300h136c0 38-30 68-68 68s-68-30-68-68z" fill="#e9e6ff"/>
  <g stroke="#ffffff" stroke-width="20" stroke-linecap="round" fill="none" opacity="0.9">
    <path d="M188 196c0-26 26-30 26-56"/>
    <path d="M256 188c0-30 26-34 26-60"/>
    <path d="M324 196c0-26-26-30-26-56"/>
  </g>`;

function svg({ rounded = false, scale = 1 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>${BG}
    <clipPath id="round"><rect width="512" height="512" rx="112"/></clipPath>
  </defs>
  <g ${rounded ? 'clip-path="url(#round)"' : ""}>
    <rect width="512" height="512" fill="url(#bg)"/>
    <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${ART}</g>
  </g>
</svg>`;
}

const png = (source, size) => sharp(Buffer.from(source)).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

await mkdir(OUT, { recursive: true });

const plain = svg();
const maskable = svg({ scale: 0.78 });

const files = [
  ["icon-192.png", await png(plain, 192)],
  ["icon-512.png", await png(plain, 512)],
  ["icon-maskable-512.png", await png(maskable, 512)],
  ["apple-touch-icon.png", await png(plain, 180)],
  ["favicon-32.png", await png(svg({ rounded: true }), 32)],
  ["favicon-16.png", await png(svg({ rounded: true }), 16)],
];

for (const [name, buffer] of files) {
  await writeFile(`${OUT}/${name}`, buffer);
  console.log(`${OUT}/${name} — ${(buffer.length / 1024).toFixed(1)} KB`);
}

// Vector master for the browser tab and for anyone who wants the source.
await writeFile("public/icon.svg", svg({ rounded: true }));

// Maskable art must keep its content inside the safe circle.
console.log("icon.svg written");
