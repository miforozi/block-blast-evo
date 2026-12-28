// minify.mjs — 依存ゼロの保守的 minify（Node 標準ライブラリのみ）
//
// 方針: 変数名の短縮や式の書き換えは一切しない。コメント除去と、
// 意味が変わらないと判断できる空白の除去だけを行う。
// 文字列 / テンプレートリテラル / 正規表現リテラルはトークンとして
// そのまま保持する。ASI（セミコロン自動挿入）に影響する改行は残す。
//
// 使い方: node scripts/minify.mjs [--check]
//   public/js/*.js  -> public/js/*.min.js
//   public/*.css    -> public/*.min.css
// index.html / sw.js は .min 版を参照する。ソースを直したら必ず再生成すること。
// --check は生成結果とコミット済み .min の一致だけ確認し、ズレたら終了コード1
// （古い .min が配信される事故を防ぐ。npm test でも同じ確認をする）。
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/* ------------------------------------------------------------------ */
/* JavaScript                                                          */
/* ------------------------------------------------------------------ */

const JS_KEYWORDS_REGEX_ALLOWED = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void',
  'instanceof', 'yield', 'await', 'do', 'else', 'throw',
]);

function isIdStart(ch) {
  return /[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}
function isIdChar(ch) {
  return /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}

// テンプレートリテラル全体（${...} の入れ子含む）を読み切って終端位置を返す
function scanTemplate(src, start) {
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '`') return i + 1;
    if (ch === '$' && src[i + 1] === '{') {
      i = scanTemplateExpr(src, i + 2);
      continue;
    }
    i++;
  }
  return i;
}
function scanTemplateExpr(src, start) {
  let i = start;
  let depth = 1;
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    else if (ch === "'" || ch === '"') { i = scanString(src, i); continue; }
    else if (ch === '`') { i = scanTemplate(src, i); continue; }
    else if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    } else if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    i++;
  }
  return i;
}
function scanString(src, start) {
  const quote = src[start];
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === '\\') { i += 2; continue; }
    if (src[i] === quote) return i + 1;
    if (src[i] === '\n') return i; // 不正な文字列はここで止める
    i++;
  }
  return i;
}
function scanRegex(src, start) {
  let i = start + 1;
  let inClass = false;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) {
      i++;
      while (i < src.length && /[a-z]/i.test(src[i])) i++; // フラグ
      return i;
    } else if (ch === '\n') return i;
    i++;
  }
  return i;
}

const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '>>>', '**',
];

function tokenizeJs(src) {
  const tokens = []; // {type, value, newlineBefore}
  let i = 0;
  let newlineBefore = false;
  let prev = null; // 直前の有意トークン
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v' || ch === ' ') { i++; continue; }
    if (ch === '\n') { newlineBefore = true; i++; continue; }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue; // 改行自体は次のループで newlineBefore になる
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const body = src.slice(i, end === -1 ? src.length : end + 2);
      if (body.includes('\n')) newlineBefore = true;
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    let type;
    let end;
    if (ch === "'" || ch === '"') { type = 'string'; end = scanString(src, i); }
    else if (ch === '`') { type = 'template'; end = scanTemplate(src, i); }
    else if (ch === '/' && regexAllowedAfter(prev)) { type = 'regex'; end = scanRegex(src, i); }
    else if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      type = 'number';
      end = i;
      // 数値リテラル（16進・指数・区切り _ ・BigInt n を含む）を緩く読む
      while (end < src.length && /[0-9A-Za-z._]/.test(src[end])) {
        if ((src[end] === 'e' || src[end] === 'E') && (src[end + 1] === '+' || src[end + 1] === '-')) end++;
        end++;
      }
    } else if (isIdStart(ch)) {
      type = 'name';
      end = i + 1;
      while (end < src.length && isIdChar(src[end])) end++;
    } else {
      type = 'punct';
      const matched = PUNCTUATORS.find((p) => src.startsWith(p, i));
      end = i + (matched ? matched.length : 1);
    }
    const tok = { type, value: src.slice(i, end), newlineBefore };
    tokens.push(tok);
    prev = tok;
    newlineBefore = false;
    i = end;
  }
  return tokens;
}

function regexAllowedAfter(prev) {
  if (!prev) return true;
  if (prev.type === 'name') return JS_KEYWORDS_REGEX_ALLOWED.has(prev.value);
  if (prev.type === 'number' || prev.type === 'string' || prev.type === 'template' || prev.type === 'regex') return false;
  // punct: ) ] } ++ -- の後は除算。それ以外は正規表現が来てよい位置
  return ![')', ']', '}', '++', '--'].includes(prev.value);
}

const CONTINUATION_PUNCT = new Set([
  '.', '?.', ',', ';', ':', ')', ']', '}', '?',
  '+', '-', '*', '/', '%', '**', '=', '==', '===', '!=', '!==',
  '<', '>', '<=', '>=', '&&', '||', '??', '&', '|', '^',
  '<<', '>>', '>>>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
  '**=', '<<=', '>>=', '>>>=', '&&=', '||=', '??=', '=>',
]);
const CONTINUATION_WORD = new Set(['else', 'catch', 'finally', 'while', 'in', 'instanceof']);
const ASI_KEYWORDS = new Set(['return', 'throw', 'break', 'continue', 'yield']);

function jsSeparator(prev, tok) {
  if (!prev) return '';
  // return / throw / break / continue / yield の直後の改行は ASI で意味が変わる
  if (tok.newlineBefore && prev.type === 'name' && ASI_KEYWORDS.has(prev.value)) return '\n';
  // a <改行> ++b は a; ++b（後置にならない）。改行を残す
  if (tok.newlineBefore && (tok.value === '++' || tok.value === '--')) return '\n';
  const prevEndsValue =
    prev.type === 'name' || prev.type === 'number' || prev.type === 'string' ||
    prev.type === 'template' || prev.type === 'regex' ||
    [')', ']', '}', '++', '--'].includes(prev.value);
  const tokContinues =
    (tok.type === 'punct' && CONTINUATION_PUNCT.has(tok.value)) ||
    (tok.type === 'name' && CONTINUATION_WORD.has(tok.value));
  // 文が終わりうる位置で改行があり、次が継続でないなら ASI の可能性があるので残す
  if (tok.newlineBefore && prevEndsValue && !tokContinues) return '\n';
  // 単語同士・数値と名前など、くっつけると別トークンになる組み合わせ
  const prevWord = prev.type === 'name' || prev.type === 'number';
  const tokWord = tok.type === 'name' || tok.type === 'number';
  if (prevWord && tokWord) return ' ';
  if (prev.type === 'number' && tok.value === '.') return ' ';
  if (prev.value.endsWith('+') && tok.value.startsWith('+')) return ' ';
  if (prev.value.endsWith('-') && tok.value.startsWith('-')) return ' ';
  if (prev.value.endsWith('/') && (tok.value.startsWith('/') || tok.value.startsWith('*'))) return ' ';
  if (prev.type === 'name' && (tok.type === 'string' || tok.type === 'regex' || tok.type === 'template')) return ' ';
  if ((prev.type === 'string' || prev.type === 'regex' || prev.type === 'template') && tokWord) return ' ';
  return '';
}

export function minifyJs(src) {
  const tokens = tokenizeJs(src);
  let out = '';
  let prev = null;
  for (const tok of tokens) {
    out += jsSeparator(prev, tok) + tok.value;
    prev = tok;
  }
  return out + '\n';
}

/* ------------------------------------------------------------------ */
/* CSS                                                                 */
/* ------------------------------------------------------------------ */

// 文字列と url(...) はそのまま保持し、コメント除去＋空白の圧縮だけ行う。
// calc() の中では + と - の前後の空白が必須なので残す。
// セレクタの子孫結合子（空白）や : の前の空白は意味を持つので残す。
export function minifyCss(src) {
  // 1) 文字列・コメントを切り分ける
  const parts = []; // {raw:boolean, text}
  let i = 0;
  let buf = '';
  const flush = () => { if (buf) { parts.push({ raw: false, text: buf }); buf = ''; } };
  while (i < src.length) {
    const ch = src[i];
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const body = src.slice(i, end === -1 ? src.length : end + 2);
      if (body.startsWith('/*!')) { flush(); parts.push({ raw: true, text: body }); }
      else buf += ' ';
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      flush();
      const end = scanString(src, i);
      parts.push({ raw: true, text: src.slice(i, end) });
      i = end;
      continue;
    }
    buf += ch;
    i++;
  }
  flush();

  // 2) 非raw部分の空白を圧縮する。calc の入れ子を追跡する
  let out = '';
  const parenStack = []; // true = calc( の中
  for (const part of parts) {
    if (part.raw) { out += part.text; continue; }
    let text = part.text.replace(/\s+/g, ' ');
    // 文字単位で処理し、calc 文脈で + - の扱いを変える
    let res = '';
    for (let j = 0; j < text.length; j++) {
      const ch = text[j];
      if (ch === '(') {
        const before = (res + text.slice(0, j)).slice(-8).toLowerCase();
        parenStack.push(/(^|[^a-z-])calc$/.test(before.trimEnd()) || before.trimEnd().endsWith('calc'));
        // 直前の空白: 関数名と ( の間は除去、media query の and ( は残す
        if (res.endsWith(' ') && /[a-z-]$/i.test(res.slice(0, -1)) &&
            !/\b(and|or|not|only) $/i.test(res) &&
            !/@(media|supports|layer|container|import) $/i.test(res)) res = res.slice(0, -1);
        res += ch;
        continue;
      }
      if (ch === ')') {
        parenStack.pop();
        if (res.endsWith(' ')) res = res.slice(0, -1);
        res += ch;
        continue;
      }
      const inCalc = parenStack.includes(true);
      if (ch === ' ') {
        const next = text[j + 1] || '';
        const prevCh = res[res.length - 1] || '';
        if (!prevCh) continue; // 先頭
        if ('{};,>~'.includes(prevCh)) continue;
        if ('{};,>~)'.includes(next)) continue;
        if (prevCh === ':') continue; // 宣言・media の : の後
        if (next === ':' && prevCh === '(') continue;
        if (!inCalc && (prevCh === '+' || next === '+')) continue; // 結合子 +
        if (next === '!' ) continue; // !important の前
        if (prevCh === '(') continue;
        res += ' ';
        continue;
      }
      res += ch;
    }
    out += res;
  }
  // 3) } の直前の ; は不要
  out = out.replace(/;}/g, '}').trim();
  return out + '\n';
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

function report(label, src, min) {
  const srcBytes = Buffer.byteLength(src);
  const minBytes = Buffer.byteLength(min);
  const gz = gzipSync(min).length;
  const pct = ((1 - minBytes / srcBytes) * 100).toFixed(1);
  console.log(
    `${label}: ${srcBytes} -> ${minBytes} bytes (-${pct}%, gzip ${gz})`
  );
  return { srcBytes, minBytes, gz };
}

export function minifyTargets(root) {
  const targets = [];
  const jsDir = join(root, 'public', 'js');
  for (const name of readdirSync(jsDir).sort()) {
    if (!name.endsWith('.js') || name.endsWith('.min.js')) continue;
    targets.push({ src: join(jsDir, name), out: join(jsDir, name.replace(/\.js$/, '.min.js')),
      label: `public/js/${name}`, kind: 'js' });
  }
  const pubDir = join(root, 'public');
  for (const name of readdirSync(pubDir).sort()) {
    if (!name.endsWith('.css') || name.endsWith('.min.css')) continue;
    targets.push({ src: join(pubDir, name), out: join(pubDir, name.replace(/\.css$/, '.min.css')),
      label: `public/${name}`, kind: 'css' });
  }
  return targets;
}

function main() {
  const check = process.argv.includes('--check');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  let totalSrc = 0;
  let totalMin = 0;
  let stale = 0;
  for (const t of minifyTargets(root)) {
    const src = readFileSync(t.src, 'utf8');
    const min = t.kind === 'js' ? minifyJs(src) : minifyCss(src);
    if (check) {
      const cur = existsSync(t.out) ? readFileSync(t.out, 'utf8') : null;
      if (cur !== min) { stale++; console.error(`STALE: ${t.label} の .min が古い（npm run minify で再生成）`); }
    } else {
      writeFileSync(t.out, min);
    }
    const r = report(t.label, src, min);
    totalSrc += r.srcBytes; totalMin += r.minBytes;
  }
  console.log(`合計: ${totalSrc} -> ${totalMin} bytes (-${((1 - totalMin / totalSrc) * 100).toFixed(1)}%)`);
  if (check && stale > 0) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
