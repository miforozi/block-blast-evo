// build-gas.mjs — GAS自動更新用単一HTML（public/gas-bundle.html）生成
//
// index.html の構成（CSS/JS）を min 版でインライン化した単一HTMLを作る。
// 遅延読込は使わず全モジュールを同期読込する（GAS iframe 内で確実に動かすため）。
//
// 注意: 従来の生成はピクル側 build_gas.py。出力形式が従来と一致するか
// ピクル確認が済むまでは、生成結果で gas-bundle.html を上書き push しないこと。
// 使い方: node scripts/build-gas.mjs [--out <path>]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');
const CSS = ['style', 'features', 'buropasu', 'modes2', 'polish', 'anim'];
const JS = ['data', 'audio', 'engine', 'icons', 'tickets', 'app', 'features', 'buropasu', 'modes2', 'gacha-fx', 'anim'];

function readMin(rel) {
  return readFileSync(join(pub, rel), 'utf8');
}

export function buildGasBundle() {
  const index = readFileSync(join(pub, 'index.html'), 'utf8');
  const head = index.slice(index.indexOf('<head>') + 6, index.indexOf('</head>'))
    .replace(/<link[^>]*rel="stylesheet"[^>]*>\s*/g, '')
    .replace(/<link[^>]*rel="manifest"[^>]*>\s*/g, '')
    .replace(/<link[^>]*rel="apple-touch-icon"[^>]*>\s*/g, '');
  const bodyInner = index.slice(index.indexOf('<body>') + 6, index.indexOf('<script'))
    .trim();
  const css = CSS.map((n) => `/* ${n}.min.css */\n` + readMin(`${n}.min.css`)).join('\n');
  const js = JS.map((n) => `/* ${n}.min.js */\n` +
    readMin(join('js', `${n}.min.js`)).replace(/<\/script/gi, '<\\/script')).join('\n;\n');
  return '<!DOCTYPE html>\n<html lang="ja">\n<head>' + head +
    '<style>\n' + css + '\n</style>\n</head>\n<body>\n' + bodyInner +
    '\n<script>\n' + js + '\n</script>\n</body>\n</html>\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const outIdx = process.argv.indexOf('--out');
  const out = outIdx >= 0 ? process.argv[outIdx + 1] : join(pub, 'gas-bundle.html');
  const bundle = buildGasBundle();
  writeFileSync(out, bundle);
  console.log(`gas-bundle: ${Buffer.byteLength(bundle)} bytes -> ${out}`);
}
