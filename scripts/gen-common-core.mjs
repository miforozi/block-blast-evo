// gen-common-core.mjs — GAS / Cloudflare 共通コアの生成足場（依存ゼロ）
//
// src/index.js（Cloudflare版）から、ストレージに依存しない定数と純粋関数だけを
// 名前で抽出し、共通コアとして出力する。GAS版 Code.gs はリポジトリ外にあるため、
// このスクリプトは GAS 側を一切変更しない。生成物も自動では組み込まない
// （組み込み手順は docs/COMMON-CORE.md）。
//
// 使い方:
//   node scripts/gen-common-core.mjs           ESM形式を標準出力へ
//   node scripts/gen-common-core.mjs --gas     exportなし（Code.gs貼り付け用）
//   node scripts/gen-common-core.mjs --check   抽出と構文だけ検証して終了
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// 共通化の対象。ここに足すのは「env / D1 / Sheets / Response に触らない」ものだけ。
const CORE_CONSTS = [
  'APP_VERSION', 'ROOM_TTL_MS', 'TRANSFER_TTL_MS', 'PROFILE_MAX_BYTES',
  'BODY_MAX_BYTES', 'SMALL_BODY_MAX_BYTES', 'DISCONNECT_MS', 'BOTH_GONE_MS',
  'MATCH_START_DELAY_MS', 'MATCH_START_LEAD_MS', 'CODE_CHARS', 'ACTION_TYPES',
];
const CORE_FUNCTIONS = [
  'clampInt', 'isPlainObject', 'normalizeName',
  'validPlayerId', 'playerStats', 'sanitizeCard', 'jstDateStr',
  'rankRewardForRank', 'parseRewards', 'makePlayer', 'makeRoomState',
  'roleOf', 'armMatchStart', 'maybeConfirmMatchStart',
  // validateActionPayload は HttpError に依存するため第2段階（docs/COMMON-CORE.md）
];
// 抽出したコードに含まれていたら共通化できない依存
const FORBIDDEN = ['env.', 'HttpError', 'jsonResponse', 'errorResponse', 'SpreadsheetApp', 'CacheService'];

// 文字列・コメント・正規表現を飛ばしながら、宣言の終端（対応する } または ;）を探す
function scanDeclaration(src, start) {
  let i = start;
  let depth = 0;
  let seenBrace = false;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1] || '';
    if (ch === '/' && next === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      i++;
      while (i < src.length && src[i] !== ch) { if (src[i] === '\\') i++; i++; }
      i++;
      continue;
    }
    if (ch === '{' || ch === '[' || ch === '(') { depth++; if (ch === '{') seenBrace = true; }
    else if (ch === '}' || ch === ']' || ch === ')') {
      depth--;
      if (seenBrace && depth === 0 && ch === '}') return i + 1;
    } else if (ch === ';' && depth === 0) {
      return i + 1;
    }
    i++;
  }
  return i;
}

function extract(src, kind, name) {
  const pattern = kind === 'const'
    ? new RegExp(`^const\\s+${name}\\s*=`, 'm')
    : new RegExp(`^function\\s+${name}\\s*\\(`, 'm');
  const match = pattern.exec(src);
  if (!match) throw new Error(`共通コア対象が見つかりません: ${kind} ${name}（src/index.js 側で改名・削除された可能性）`);
  const end = scanDeclaration(src, match.index);
  return src.slice(match.index, end);
}

export function buildCommonCore(src, { gas = false } = {}) {
  const chunks = [];
  for (const name of CORE_CONSTS) chunks.push(extract(src, 'const', name));
  for (const name of CORE_FUNCTIONS) chunks.push(extract(src, 'function', name));
  const body = chunks.join('\n\n');
  for (const bad of FORBIDDEN) {
    if (body.includes(bad)) {
      throw new Error(`共通コアにプラットフォーム依存が混入しています: ${bad}`);
    }
  }
  const header = [
    '// 自動生成: scripts/gen-common-core.mjs（手で編集しない）',
    '// 元: src/index.js の定数・純粋関数。手順は docs/COMMON-CORE.md。',
    '',
  ].join('\n');
  if (gas) return header + body + '\n';
  const names = [...CORE_CONSTS, ...CORE_FUNCTIONS].join(', ');
  return `${header}${body}\n\nexport { ${names} };\n`;
}

function main() {
  const args = process.argv.slice(2);
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const src = readFileSync(join(root, 'src', 'index.js'), 'utf8');
  const gas = args.includes('--gas');
  const out = buildCommonCore(src, { gas });
  // 生成物が構文として正しいことを確認する（export行は除いてコンパイル）
  new vm.Script(out.replace(/^export\s*\{[^}]*\};?$/m, ''), { filename: 'common-core.generated.js' });
  if (args.includes('--check')) {
    console.log(`common-core: 抽出OK（定数${CORE_CONSTS.length}件・関数${CORE_FUNCTIONS.length}件、${Buffer.byteLength(out)} bytes）`);
    return;
  }
  process.stdout.write(out);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
