#!/usr/bin/env node
// One scripted check for the UI miss classes Draftwise has shipped before:
//   1. contrast: text colour tokens on their background tokens must clear WCAG AA (4.5:1)
//      in both the light and the dark theme
//   2. hard-coded colours: colours live in app/globals.css tokens, never in components
//   3. unmounted screens: every component under components/draftwise must be reachable
//      from app/page.tsx or app/layout.tsx
// Run with: node scripts/check-miss-classes.mjs

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, dirname, resolve } from "node:path";

const root = process.cwd();
const failures = [];
const note = (message) => failures.push(message);

function walk(dir, suffix) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full, suffix));
    else if (full.endsWith(suffix)) out.push(full);
  }
  return out;
}

function hexToRgb(value) {
  const hex = value.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) return [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16));
  if (/^[0-9a-f]{6}$/i.test(hex)) return [0, 1, 2].map((i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  return null;
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function parseTokens(block) {
  const tokens = {};
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-f]{3,8})/gi)) {
    tokens[match[1]] = match[2];
  }
  return tokens;
}

const css = readFileSync(join(root, "app/globals.css"), "utf8");
const rootBlock = css.match(/:root\s*\{([^}]*)\}/)?.[1] ?? "";
const light = parseTokens(rootBlock);
const darkBlocks = [...css.matchAll(/\[data-theme="dark"\][^{]*\{([^}]*)\}/g)].map((m) => m[1]).join(";");
const dark = { ...light, ...parseTokens(darkBlocks) };

const pairs = [
  ["--ink", "--card"],
  ["--ink", "--background"],
  ["--ink-soft", "--card"],
  ["--ink-soft", "--background"],
  ["--card-foreground", "--card"],
  ["--foreground", "--background"],
  ["--primary-foreground", "--primary"],
  ["--ink", "--muted"],
  ["--ink-soft", "--muted"],
];

for (const [theme, tokens] of [["light", light], ["dark", dark]]) {
  for (const [fg, bg] of pairs) {
    const fgHex = tokens[fg];
    const bgHex = tokens[bg];
    if (!fgHex || !bgHex) continue;
    const fgRgb = hexToRgb(fgHex);
    const bgRgb = hexToRgb(bgHex);
    if (!fgRgb || !bgRgb) continue;
    const ratio = contrast(fgRgb, bgRgb);
    if (ratio < 4.5) note(`contrast ${theme}: ${fg} (${fgHex}) on ${bg} (${bgHex}) = ${ratio.toFixed(2)}:1, below 4.5:1`);
  }
}

const componentFiles = [...walk(join(root, "components"), ".tsx"), ...walk(join(root, "app"), ".tsx")];
const colourLiteral = /#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\(\s*\d/gi;
for (const file of componentFiles) {
  // The Open Graph image is a generated social card, not themed UI.
  if (file.endsWith("opengraph-image.tsx")) continue;
  const source = readFileSync(file, "utf8");
  const matches = source.match(colourLiteral);
  if (matches) note(`hard-coded colour in ${relative(root, file)}: ${matches.slice(0, 3).join(", ")}`);
}

const roots = [join(root, "app/page.tsx"), join(root, "app/layout.tsx")].filter(existsSync);
const seen = new Set();
const queue = [...roots];
while (queue.length) {
  const file = queue.pop();
  if (!file || seen.has(file)) continue;
  seen.add(file);
  const source = existsSync(file) ? readFileSync(file, "utf8") : "";
  for (const match of source.matchAll(/from\s+["']([^"']+)["']/g)) {
    const specifier = match[1];
    if (!specifier.startsWith(".") && !specifier.startsWith("@/")) continue;
    const base = specifier.startsWith("@/") ? join(root, specifier.slice(2)) : resolve(dirname(file), specifier);
    for (const candidate of [base, base + ".tsx", base + ".ts", join(base, "index.tsx"), join(base, "index.ts")]) {
      if (existsSync(candidate) && !statSync(candidate).isDirectory()) { queue.push(candidate); break; }
    }
  }
}
for (const file of walk(join(root, "components/draftwise"), ".tsx")) {
  if (!seen.has(file)) note(`component never imported from app/page.tsx or app/layout.tsx: ${relative(root, file)}`);
}

if (failures.length) {
  console.error(`miss-class check: ${failures.length} problem(s)`);
  for (const failure of failures) console.error("  - " + failure);
  process.exit(1);
}
console.log("miss-class check: clean");
