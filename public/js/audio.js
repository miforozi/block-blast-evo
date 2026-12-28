/*
 * audio.js — ブラストパズル / WebAudio合成SFX・BGM
 *
 * window.BB_AUDIO を公開する。外部音声ファイルは一切使わない。
 *
 * 使い方:
 *   - 最初のユーザー操作（タップ等）で BB_AUDIO.init() を呼ぶ。
 *     それ以前に playBgm(scene) を呼んでおくと、init 後にその場面で開始する。
 *   - BGM はデフォルトON。setBgmEnabled(false) で停止、true で直前の場面を再開。
 *   - SFX方向性: 単発の重い銃声のみ。連射音・耳障りな持続ノイズ（サー音）は出さない。
 *     配置=ピストル〜ショットガン、消去=重い一発、掴む=スライドラック、
 *     新トレイ=リロード、置けない=空撃ちクリック。
 *   - パック（setSfxPack / setBgmPack）: data.js の SFXS / BGMS の id をそのまま渡す。
 *     id の文字列から音色・テンポの変化を決定的に導くので、未知の id でも壊れない。
 *     キーワード（cute/pop/retro/laser/bell/gun 等）を含む id はそれらしい音色になる。
 *   - previewSfx(id) / previewBgm(id) は選択を変更せずに試聴する。
 *     previewBgm は次の playBgm / setBgmPack / stopBgm まで試聴パックで鳴る。
 */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* 状態                                                                */
  /* ------------------------------------------------------------------ */

  var ctx = null;
  var masterGain = null;
  var sfxGain = null;
  var bgmGain = null;
  var sfxVolGain = null;     // SE音量（BGMとは別スライダー）
  var bgmVolGain = null;     // BGM音量（SEとは別スライダー）
  var noiseBuffer = null;

  var volume = 0.9;          // 0..1
  var sfxVolume = 1.0;       // 0..1（SE個別）
  var bgmVolume = 1.0;       // 0..1（BGM個別）
  var bgmEnabled = true;     // デフォルトON
  var sfxEnabled = true;
  var vibrationEnabled = true;
  var sfxPack = 'default';
  var bgmPack = 'default';
  var previewBgmPack = null; // 試聴中のみ有効

  var currentScene = null;   // playBgm で指定された場面（init前でも保持）
  var bgmTimer = null;
  var bgmStep = 0;
  var bgmNextTime = 0;
  var pendingScene = null;   // 小節頭で切り替える場面

  /* ------------------------------------------------------------------ */
  /* 初期化                                                              */
  /* ------------------------------------------------------------------ */

  function init() {
    if (ctx) {
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
      return ctx;
    }
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();

    // マスター: コンプレッサーで銃声のピークを抑えてから出力
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 22;
    comp.ratio.value = 10;
    comp.attack.value = 0.002;
    comp.release.value = 0.16;
    masterGain = ctx.createGain();
    masterGain.gain.value = volume;
    masterGain.connect(comp);
    comp.connect(ctx.destination);

    sfxVolGain = ctx.createGain();
    sfxVolGain.gain.value = sfxVolume;
    sfxVolGain.connect(masterGain);

    sfxGain = ctx.createGain();
    sfxGain.gain.value = 1.0;
    sfxGain.connect(sfxVolGain);

    bgmVolGain = ctx.createGain();
    bgmVolGain.gain.value = bgmVolume;
    bgmVolGain.connect(masterGain);

    bgmGain = ctx.createGain();
    bgmGain.gain.value = 0.5;
    bgmGain.connect(bgmVolGain);

    // ノイズバッファ（1秒）を1回だけ作って使い回す
    var len = ctx.sampleRate;
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = noiseBuffer.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
    if (bgmEnabled && currentScene) startSequencer();
    return ctx;
  }

  function ensure() {
    if (!ctx) return null;
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
    return ctx;
  }

  /* 自動再生ポリシー対策: 最初のユーザー操作で必ず resume し、
     BGMがONなのに鳴っていなければ（タイマーが無ければ）鳴らし直す。 */
  function resumeAudio() {
    if (!ctx) return Promise.resolve(false);
    var p = (ctx.state === 'suspended' && ctx.resume) ? ctx.resume() : null;
    return Promise.resolve(p).then(function () {
      if (bgmEnabled && currentScene && !bgmTimer) startSequencer();
      return true;
    }, function () { return false; });
  }
  function isBgmPlaying() { return !!bgmTimer; }

  function now() { return ctx ? ctx.currentTime : 0; }

  /* ------------------------------------------------------------------ */
  /* 設定                                                                */
  /* ------------------------------------------------------------------ */

  function setVolume(v) {
    if (typeof v !== 'number' || isNaN(v)) return;
    if (v > 1 && v <= 100) v = v / 100; // パーセント指定も受ける
    volume = Math.max(0, Math.min(1, v));
    if (masterGain) {
      masterGain.gain.setTargetAtTime(volume, now(), 0.02);
    }
  }

  function getVolume() { return volume; }

  /* BGM と SE の音量を個別に。0..1（100 までなら割合として受ける）。 */
  function normVol(v, fallback) {
    if (typeof v !== 'number' || isNaN(v)) return fallback;
    if (v > 1 && v <= 100) v = v / 100;
    return Math.max(0, Math.min(1, v));
  }
  function setSfxVolume(v) {
    sfxVolume = normVol(v, sfxVolume);
    if (sfxVolGain) sfxVolGain.gain.setTargetAtTime(sfxVolume, now(), 0.02);
  }
  function getSfxVolume() { return sfxVolume; }
  function setBgmVolume(v) {
    bgmVolume = normVol(v, bgmVolume);
    if (bgmVolGain) bgmVolGain.gain.setTargetAtTime(bgmVolume, now(), 0.02);
  }
  function getBgmVolume() { return bgmVolume; }

  function setSfxEnabled(on) { sfxEnabled = !!on; }

  function setBgmEnabled(on) {
    bgmEnabled = !!on;
    if (!bgmEnabled) {
      stopSequencer();
    } else if (ctx && currentScene) {
      if (ctx.state === 'suspended' && ctx.resume) { try { ctx.resume(); } catch (e) { /* noop */ } }
      startSequencer();
    }
  }

  function isBgmEnabled() { return bgmEnabled; }

  function setSfxPack(id) { sfxPack = id || 'default'; }
  function getSfxPack() { return sfxPack; }

  function setBgmPack(id) {
    bgmPack = id || 'default';
    previewBgmPack = null;
    restartBgmNow();
  }
  function restartBgmNow() {
    if (!ctx || !bgmTimer || !currentScene) return;
    bgmStep = 0;
    bgmNextTime = ctx.currentTime + 0.03;
    sequencerTick();
  }
  function getBgmPack() { return bgmPack; }

  function setVibrationEnabled(on) { vibrationEnabled = !!on; }

  function vibrate(pattern) {
    if (!vibrationEnabled) return false;
    try {
      if (global.navigator && typeof global.navigator.vibrate === 'function') {
        return !!global.navigator.vibrate(pattern);
      }
    } catch (e) { /* 対応していない環境では無視 */ }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* パックによる音色変化                                                */
  /* ------------------------------------------------------------------ */

  function hashId(id) {
    var s = String(id || 'default');
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967296; // 0..1
  }

  /* ------------------------------------------------------------------ */
  /* 効果音パック（data.js の SFXS 全25種）                              */
  /* ------------------------------------------------------------------ */
  /*
   * 25パックそれぞれに、音程・波形・長さ・明るさ・音量・ノイズの質・
   * 和音・アルペジオを別々に決めてある。どのパックを装備しても
   * 「配置・消去・UI音」のすべてが耳で聴き分けられるのが目的。
   *   pitch  音程の倍率      wave   波形
   *   decay  減衰の長さ        durMul 余韻の長さ
   *   bright フィルターの明るさ gain  音量
   *   noise  ノイズの種類      nFreq ノイズの周波数倍率  q ノイズの鋭さ
   *   chord  和音（半音の配列） arp    アルペジオ（半音の配列、0=基音）
   * すべての組が重複しない値になっている（build/verify.py で検査）。
   */
  var SFX_PACKS = {
    'default':          { pitch: 1.00, wave: 'triangle', decay: 1.00, durMul: 1.00, bright: 1.00, gain: 1.00, noise: 'bandpass', nFreq: 1.00, q: 1.0, chord: null,            arp: null },
    'sfx_gun':          { pitch: 0.72, wave: 'sawtooth', decay: 1.30, durMul: 1.25, bright: 0.85, gain: 1.15, noise: 'lowpass',  nFreq: 0.75, q: 0.6, chord: [-12],         arp: [0, -12] },
    'sfx_poyon':        { pitch: 1.42, wave: 'sine',     decay: 0.68, durMul: 0.80, bright: 0.65, gain: 1.00, noise: 'bandpass', nFreq: 2.20, q: 1.8, chord: [7],           arp: [0, 7, 12] },
    'sfx_bell':         { pitch: 1.26, wave: 'sine',     decay: 1.75, durMul: 1.70, bright: 1.15, gain: 0.95, noise: 'highpass', nFreq: 1.60, q: 4.0, chord: [12],          arp: [0, 12, 19] },
    'sfx_laser':        { pitch: 1.62, wave: 'sawtooth', decay: 0.72, durMul: 0.70, bright: 1.45, gain: 1.05, noise: 'highpass', nFreq: 2.60, q: 6.0, chord: [5],           arp: [0, 5, 12] },
    'sfx_drum':         { pitch: 0.62, wave: 'triangle', decay: 0.95, durMul: 0.90, bright: 0.50, gain: 1.25, noise: 'lowpass',  nFreq: 0.45, q: 0.9, chord: [-12, 0],      arp: [0, -5] },
    'sfx_coin':         { pitch: 1.50, wave: 'square',   decay: 0.80, durMul: 0.85, bright: 1.30, gain: 1.00, noise: 'bandpass', nFreq: 3.00, q: 3.0, chord: [12, 19],       arp: [0, 12, 24] },
    'sfx_magic':        { pitch: 1.34, wave: 'triangle', decay: 1.50, durMul: 1.50, bright: 1.25, gain: 0.90, noise: 'highpass', nFreq: 2.40, q: 2.2, chord: [7, 12],        arp: [0, 4, 7, 12] },
    'sfx_explosion':    { pitch: 0.55, wave: 'sawtooth', decay: 1.60, durMul: 1.60, bright: 0.70, gain: 1.30, noise: 'lowpass',  nFreq: 0.60, q: 0.5, chord: [-12, 6],      arp: [0, -7] },
    'sfx_robot':        { pitch: 1.18, wave: 'square',   decay: 0.60, durMul: 0.60, bright: 1.10, gain: 0.95, noise: 'bandpass', nFreq: 1.80, q: 8.0, chord: [0, 3, 7],      arp: [0, 3, 7, 3] },
    'sfx_wadaiko':      { pitch: 0.68, wave: 'sine',     decay: 1.15, durMul: 1.20, bright: 0.42, gain: 1.20, noise: 'lowpass',  nFreq: 0.50, q: 1.2, chord: [0, -5],       arp: [0, 0, -5] },
    'sfx_piano':        { pitch: 1.00, wave: 'sine',     decay: 1.90, durMul: 1.90, bright: 0.95, gain: 0.90, noise: 'highpass', nFreq: 1.20, q: 1.0, chord: [4, 7],        arp: [0, 4, 7, 12] },
    'sfx_space':        { pitch: 0.62, wave: 'sine',     decay: 2.20, durMul: 2.40, bright: 0.55, gain: 0.85, noise: 'lowpass',  nFreq: 0.35, q: 2.5, chord: [0, 7, 14],     arp: [0, 7, 14] },
    'sfx_gacha_god':    { pitch: 1.05, wave: 'triangle', decay: 2.60, durMul: 2.80, bright: 1.05, gain: 0.95, noise: 'highpass', nFreq: 1.40, q: 1.4, chord: [0, 7, 12, 19], arp: [0, 7, 12, 19, 24] },
    'sfx_8bit_jump':    { pitch: 1.55, wave: 'square',   decay: 0.50, durMul: 0.50, bright: 1.25, gain: 0.95, noise: 'bandpass', nFreq: 2.80, q: 9.0, chord: [12],          arp: [0, 7, 12] },
    'sfx_crystal':      { pitch: 1.40, wave: 'sine',     decay: 1.60, durMul: 1.55, bright: 1.35, gain: 0.85, noise: 'highpass', nFreq: 3.20, q: 5.0, chord: [12, 16],       arp: [0, 12, 16, 19] },
    'sfx_mecha_on':     { pitch: 1.08, wave: 'sawtooth', decay: 0.90, durMul: 1.10, bright: 1.20, gain: 1.05, noise: 'bandpass', nFreq: 1.05, q: 7.0, chord: [0, 6],        arp: [0, 6, 12] },
    'sfx_awa':          { pitch: 1.60, wave: 'sine',     decay: 0.55, durMul: 0.62, bright: 0.75, gain: 0.90, noise: 'lowpass',  nFreq: 2.05, q: 3.5, chord: [9],           arp: [0, 2, 9] },
    'sfx_taiko_roll':   { pitch: 0.58, wave: 'triangle', decay: 1.05, durMul: 1.00, bright: 0.38, gain: 1.25, noise: 'lowpass',  nFreq: 0.40, q: 1.6, chord: [-5],          arp: [0, -5, -12] },
    'sfx_laser_beam':   { pitch: 1.75, wave: 'sawtooth', decay: 1.10, durMul: 1.05, bright: 1.50, gain: 1.00, noise: 'highpass', nFreq: 3.40, q: 4.5, chord: [0, 7],        arp: [0, 7, 12, 19] },
    'sfx_piano_high':   { pitch: 1.32, wave: 'sine',     decay: 1.70, durMul: 1.75, bright: 1.05, gain: 0.85, noise: 'highpass', nFreq: 1.50, q: 0.8, chord: [0, 5, 9],      arp: [0, 5, 9, 12] },
    'sfx_gold_bell':    { pitch: 1.14, wave: 'triangle', decay: 2.00, durMul: 2.10, bright: 1.40, gain: 1.00, noise: 'highpass', nFreq: 1.90, q: 6.0, chord: [7, 12],       arp: [0, 7, 12, 16] },
    'sfx_glass_break':  { pitch: 1.45, wave: 'square',   decay: 0.90, durMul: 0.92, bright: 1.55, gain: 1.10, noise: 'highpass', nFreq: 4.00, q: 2.8, chord: [11],          arp: [0, 11, 17] },
    'sfx_thunder':      { pitch: 0.50, wave: 'sawtooth', decay: 1.80, durMul: 1.90, bright: 0.65, gain: 1.35, noise: 'lowpass',  nFreq: 0.55, q: 0.4, chord: [-12, 7],      arp: [0, -12, 7] },
    'sfx_coin_rain':    { pitch: 1.38, wave: 'square',   decay: 0.70, durMul: 0.75, bright: 1.45, gain: 1.00, noise: 'bandpass', nFreq: 3.60, q: 5.0, chord: [12, 16],       arp: [0, 12, 16, 19, 24] },
    'sfx_orchestra_hit':{ pitch: 0.88, wave: 'triangle', decay: 2.30, durMul: 2.45, bright: 0.90, gain: 1.25, noise: 'bandpass', nFreq: 0.80, q: 0.9, chord: [0, 4, 7],      arp: [0, 4, 7, 12] },
    /* スキン連動の効果音（v21）: ぷに・和紙・ホロ・ネオン・闇 */
    'sfx_soft':         { pitch: 1.30, wave: 'sine',     decay: 0.75, durMul: 0.85, bright: 0.55, gain: 0.95, noise: 'lowpass',  nFreq: 1.30, q: 1.5, chord: [5],           arp: [0, 5] },
    'sfx_washi':        { pitch: 0.92, wave: 'triangle', decay: 1.10, durMul: 1.15, bright: 0.60, gain: 1.05, noise: 'bandpass', nFreq: 0.95, q: 1.1, chord: [2],           arp: [0, 2, 7] },
    'sfx_holo':         { pitch: 1.48, wave: 'triangle', decay: 1.40, durMul: 1.35, bright: 1.38, gain: 0.90, noise: 'highpass', nFreq: 2.10, q: 3.2, chord: [7, 14],       arp: [0, 7, 14, 21] },
    'sfx_neon':         { pitch: 1.22, wave: 'square',   decay: 0.66, durMul: 0.68, bright: 1.42, gain: 1.02, noise: 'highpass', nFreq: 2.30, q: 7.5, chord: [0, 7],        arp: [0, 7, 12] },
    'sfx_dark':         { pitch: 0.46, wave: 'sine',     decay: 2.05, durMul: 2.15, bright: 0.32, gain: 1.10, noise: 'lowpass',  nFreq: 0.30, q: 1.8, chord: [-12, 0, 6],  arp: [0, -12] }
  };
  var _sfxChCache = {};
  function sfxCharacter(id) {
    var key = String(id || 'default').toLowerCase();
    if (_sfxChCache[key]) return _sfxChCache[key];
    var ch = SFX_PACKS[key];
    if (!ch) {
      /* 将来パックが増えても壊れないよう、文字列から決定的に作る */
      var h = hashId(key);
      ch = {
        pitch: 0.9 + h * 0.5,
        wave: ['sine', 'square', 'triangle', 'sawtooth'][Math.floor(h * 4) % 4],
        decay: 0.8 + h * 0.8, durMul: 0.8 + ((h * 5) % 1) * 0.8,
        bright: 0.7 + ((h * 7) % 1) * 0.8, gain: 1,
        noise: 'bandpass', nFreq: 0.8 + ((h * 3) % 1) * 1.6, q: 1 + ((h * 11) % 1) * 4,
        chord: h > 0.5 ? [7] : null, arp: null
      };
    }
    var out = {
      pitch: ch.pitch, wave: ch.wave, decay: ch.decay, durMul: ch.durMul,
      bright: ch.bright, gain: ch.gain || 1, noise: ch.noise || 'bandpass',
      nFreq: ch.nFreq || 1, q: ch.q || 1,
      chord: ch.chord || null, arp: ch.arp || null,
      soft: ch.wave === 'sine' || ch.pitch >= 1.3
    };
    _sfxChCache[key] = out;
    return out;
  }

  // BGMパックの性格: tempo倍率, transpose（半音）, wave, bassWave
  function bgmCharacter(id) {
    var s = String(id || 'default').toLowerCase();
    /* 'bgm_pop' は初期装備＝「デフォルト」。画面別BGMをそのまま鳴らす */
    if (s === 'default' || s === 'bgm_pop') {
      return { tempo: 1, transpose: 0, wave: 'triangle', bassWave: 'triangle' };
    }
    var h = hashId(s);
    var waves = ['triangle', 'square', 'sine', 'sawtooth'];
    var ch = {
      tempo: 0.92 + h * 0.2,
      transpose: Math.floor(((h * 11) % 1) * 5) - 2,
      wave: waves[Math.floor(((h * 17) % 1) * waves.length)],
      bassWave: 'triangle'
    };
    if (/cute|kawaii|pop|festival|かわいい|祭/.test(s)) {
      ch.tempo = 1.08; ch.transpose = 3; ch.wave = 'square';
    } else if (/retro|8bit|chip|レトロ/.test(s)) {
      ch.wave = 'square'; ch.bassWave = 'square'; ch.tempo = 1.05;
    } else if (/cyber|neon|電脳|サイバー/.test(s)) {
      ch.tempo = 1.16; ch.transpose = -1; ch.wave = 'sawtooth'; ch.bassWave = 'square';
    } else if (/edm|rave|techno|dance/.test(s)) {
      ch.tempo = 1.2; ch.transpose = 2; ch.wave = 'square'; ch.bassWave = 'sawtooth';
    } else if (/ambient|space|宇宙|drone/.test(s)) {
      ch.tempo = 0.78; ch.transpose = -3; ch.wave = 'sine'; ch.bassWave = 'sine';
    } else if (/battle|metal|heavy|戦|バトル/.test(s)) {
      ch.tempo = 1.12; ch.transpose = -2; ch.wave = 'sawtooth'; ch.bassWave = 'sawtooth';
    } else if (/funk|groove|hiphop/.test(s)) {
      ch.tempo = 1.0; ch.transpose = -1; ch.wave = 'triangle'; ch.bassWave = 'square';
    } else if (/tropical|summer|南国/.test(s)) {
      ch.tempo = 1.06; ch.transpose = 2; ch.wave = 'triangle';
    } else if (/dark|boss|heavy|ダーク/.test(s)) {
      ch.tempo = 0.9; ch.transpose = -3; ch.wave = 'sawtooth'; ch.bassWave = 'sawtooth';
    } else if (/chill|lofi|calm|cafe|jazz|piano|ゆったり/.test(s)) {
      ch.tempo = 0.85; ch.wave = 'sine'; ch.transpose = -2;
    } else if (/rock|dance|synth/.test(s)) {
      ch.tempo = 1.12; ch.wave = 'sawtooth'; ch.transpose = 1;
    } else if (/japanese|orchestra|gacha|和/.test(s)) {
      ch.tempo = 1.0; ch.wave = 'triangle'; ch.transpose = 2;
    } else if (/default|normal|standard|通常/.test(s)) {
      ch.tempo = 1; ch.transpose = 0; ch.wave = 'triangle';
    }
    return ch;
  }

  /* ------------------------------------------------------------------ */
  /* 合成プリミティブ                                                    */
  /* ------------------------------------------------------------------ */

  /* いま装備中の効果音パックの性格（毎回キャッシュから引くだけ） */
  function packCh() { return sfxCharacter(sfxPack); }

  /* ノードチェーン定型の共通化: 音源（osc/noise）→[filter]→gain（指数減衰）→dest。
     tone/noiseBurst/thump/bgmNote/bgmHat/スネア/ドローンの7か所で共用する。
     終了時に onended で全ノードを disconnect して明示的に解放する。
     o: { t, dur, dest, peak, attack, immediate(peakから開始), stopPad,
          osc:{type,freq,freqEnd} | noise:{rate},
          filter:{type,freq,freqEnd,q} } */
  function voice(o) {
    var t = o.t;
    var src;
    if (o.noise) {
      src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      src.loop = true;
      if (o.noise.rate) src.playbackRate.value = o.noise.rate;
    } else {
      src = ctx.createOscillator();
      src.type = o.osc.type || 'sine';
      src.frequency.setValueAtTime(o.osc.freq, t);
      if (o.osc.freqEnd) src.frequency.exponentialRampToValueAtTime(o.osc.freqEnd, t + o.dur);
    }
    var g = ctx.createGain();
    if (o.immediate) {
      g.gain.setValueAtTime(o.peak, t);
    } else {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(o.peak, t + (o.attack || 0.005));
    }
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    var head = src;
    var filter = null;
    if (o.filter) {
      filter = ctx.createBiquadFilter();
      filter.type = o.filter.type || 'lowpass';
      filter.frequency.setValueAtTime(o.filter.freq, t);
      if (o.filter.freqEnd) filter.frequency.exponentialRampToValueAtTime(o.filter.freqEnd, t + o.dur);
      if (o.filter.q != null) filter.Q.value = o.filter.q;
      src.connect(filter);
      head = filter;
    }
    head.connect(g);
    g.connect(o.dest);
    src.onended = function () {
      try { src.disconnect(); } catch (e) { /* noop */ }
      if (filter) { try { filter.disconnect(); } catch (e2) { /* noop */ } }
      try { g.disconnect(); } catch (e3) { /* noop */ }
    };
    if (o.noise) src.start(t, Math.random() * 0.5);
    else src.start(t);
    src.stop(t + o.dur + (o.stopPad != null ? o.stopPad : 0.05));
  }

  // 短いノイズバースト（フィルタ＋指数減衰）。持続ノイズにはならない。
  /* パックごとの「ノイズの質・明るさ・鋭さ・長さ・音量」をここで反映する。
     どのパックを装備しても、同じ配置音が別物に聞こえるのはこの層のおかげ。 */
  function noiseBurst(t, opts) {
    var ch = packCh();
    var dur = Math.max(0.01, (opts.dur || 0.1) * (ch.durMul || 1));
    voice({
      t: t, dur: dur, dest: sfxGain,
      peak: Math.max(0.0002, (opts.gain || 0.2) * (ch.gain || 1)),
      attack: opts.attack || 0.002,
      noise: { rate: opts.rate || 1 },
      filter: {
        type: ch.noise || opts.filterType || 'lowpass',
        freq: Math.min(14000, (opts.freq || 1200) * (ch.nFreq || 1)),
        freqEnd: opts.freqEnd ? Math.max(40, opts.freqEnd * (ch.nFreq || 1)) : null,
        q: Math.max(opts.q || 0.7, ch.q || 0.7)
      }
    });
  }

  // 音程が落ちる低音のうなり（銃声の腹・爆発の芯）
  function thump(t, opts) {
    var ch = packCh();
    var dur = Math.max(0.02, (opts.dur || 0.2) * (ch.durMul || 1));
    voice({
      t: t, dur: dur, dest: sfxGain,
      peak: Math.max(0.0002, (opts.gain || 0.3) * (ch.gain || 1)),
      attack: 0.004,
      osc: { type: 'sine', freq: opts.from || 150, freqEnd: opts.to || 42 }
    });
  }

  /* メロディックな単音（UI・コイン・きらめき用）。
     パックの「長さ・音量・フィルター・和音」をここで足す。
     和音は opts.noChord を立てた音（低音の芯など）には付けない。 */
  function tone(t, freq, dur, opts) {
    opts = opts || {};
    var ch = packCh();
    var d = Math.max(0.012, (dur || 0.1) * (ch.durMul || 1));
    var peak = Math.max(0.0005, (opts.gain || 0.18) * (ch.gain || 1));
    voice({
      t: t, dur: d, dest: sfxGain, peak: peak, attack: opts.attack || 0.005,
      osc: { type: opts.wave || ch.wave || 'sine', freq: freq, freqEnd: opts.freqEnd || null },
      filter: opts.lowpass ? {
        type: 'lowpass',
        freq: Math.min(14000, opts.lowpass * (ch.bright || 1))
      } : null
    });
    /* パック固有の和音（3度・5度・オクターブなど）。音量が小さい音には付けない。 */
    if (!opts.noChord && ch.chord && peak >= 0.045 && d >= 0.03) {
      for (var i = 0; i < ch.chord.length && i < 2; i++) {
        tone(t, freq * Math.pow(2, ch.chord[i] / 12), d * 0.9,
          { wave: ch.wave, gain: peak * (i === 0 ? 0.42 : 0.26), lowpass: opts.lowpass, noChord: true, attack: opts.attack });
      }
    }
  }

  // 金属的なクリック（スライドラック・リロード・空撃ち）
  function metalClick(t, freq, gain, ch) {
    noiseBurst(t, {
      filterType: 'bandpass', freq: freq * ch.bright, q: 6,
      dur: 0.045 * ch.decay, gain: gain, attack: 0.001
    });
    tone(t, freq * 1.7 * ch.pitch, 0.05 * ch.decay, {
      wave: 'square', gain: gain * 0.25, lowpass: 5200
    });
  }

  /*
   * 単発の重い銃声。weight: 0（ピストル）〜1（ショットガン／大砲）。
   * 構成: 鋭い破裂音（高域ノイズ、短い）＋胴鳴り（低域ノイズ）＋低音のうなり。
   * 連射はしない。減衰は最長でも約0.55秒で、サーという持続音にはならない。
   */
  function gunshot(t, weight, ch, gainScale, pitchScale) {
    var w = Math.max(0, Math.min(1, weight));
    var ps = (typeof pitchScale === 'number' && pitchScale > 0) ? pitchScale : 1;
    var gain = (gainScale || 1) * (ch.soft ? 0.75 : 1);
    // 破裂音
    noiseBurst(t, {
      filterType: 'highpass',
      freq: Math.min(9000, (2600 - w * 1400) * ch.bright * ps),
      dur: (0.07 + w * 0.06) * ch.decay,
      gain: 0.55 * gain, attack: 0.001, rate: 1.1 - w * 0.25
    });
    // 胴鳴り
    noiseBurst(t, {
      filterType: 'lowpass',
      freq: Math.min(9000, (1500 - w * 800) * ch.bright * ch.pitch * ps),
      freqEnd: 160 * ps,
      dur: (0.18 + w * 0.30) * ch.decay,
      gain: (0.65 + w * 0.3) * gain, attack: 0.002, rate: 0.9 - w * 0.2
    });
    // 低音の芯
    thump(t, {
      from: (170 - w * 60) * ch.pitch * ps,
      to: 40 * ps,
      dur: (0.20 + w * 0.30) * ch.decay,
      gain: (0.55 + w * 0.4) * gain
    });
    if (ch.wave !== 'sine') {
      // レトロ／レーザー系パックは電子音を少し混ぜる
      tone(t, 720 * ch.pitch * ps, 0.12 * ch.decay, {
        wave: ch.wave, freqEnd: 180 * ch.pitch * ps,
        gain: 0.10 * gain, lowpass: 3600
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /* SFX                                                                 */
  /* ------------------------------------------------------------------ */

  function ready() {
    return sfxEnabled && !!ensure();
  }

  // ピースを掴む: スライドを引く「ガシャッ」
  function grab() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    noiseBurst(t, {
      filterType: 'bandpass', freq: 900 * ch.bright, freqEnd: 2400 * ch.bright,
      q: 2.5, dur: 0.07 * ch.decay, gain: 0.16, attack: 0.004
    });
    metalClick(t + 0.045, 2100, 0.30, ch);
    metalClick(t + 0.095, 1500, 0.22, ch);
  }

  // 配置: 小さいピース=ピストル、大きいピース=ショットガンの単発
  function place(sizeCells) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var size = (typeof sizeCells === 'number' && sizeCells > 0) ? sizeCells : 3;
    var weight = Math.max(0, Math.min(1, (size - 1) / 7)); // 1マス→0, 8マス以上→1
    var t = now();
    gunshot(t, weight, ch, 0.9);
    /* パック固有のアルペジオを重ねて、装備を変えたことがその場で分かるようにする */
    packArp(t + 0.02, ch, 523.25 * ch.pitch, 0.035);
  }

  // ライン消去: 重い一発（連射音なし）。コンボとライン数で基音が半音ずつ上がる。
  function clear(lines, combo) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var l = Math.max(1, lines | 0);
    var c = Math.max(0, combo | 0);
    var weight = Math.min(1, 0.45 + l * 0.16 + Math.min(c, 6) * 0.03);
    /* 半音エスカレート: コンボ1ごとに+1半音、2ライン目以降は1ラインごとに+2半音（上限+12半音） */
    var semis = Math.min(12, c + Math.max(0, l - 1) * 2);
    var ps = Math.pow(2, semis / 12);
    var t = now();
    gunshot(t, weight, ch, 1.05, ps);
    packArp(t + 0.03, ch, 659.25 * ch.pitch * ps, l >= 2 ? 0.05 : 0.03);
    if (l >= 2) {
      // 複数ラインは金属的な余韻を少しだけ
      tone(t + 0.02, 1560 * ch.pitch * ps, 0.22 * ch.decay, {
        wave: 'triangle', gain: 0.07
      });
    }
    if (c >= 3) {
      // コンボ中はキラキラした上昇アルペジオを重ねる（音程はコンボに追従）
      var sparkle = [1046.5, 1318.5, 1568, 2093];
      var n = Math.min(4, 1 + Math.floor(c / 3));
      for (var i = 0; i < n; i++) {
        tone(t + 0.05 + i * 0.055, sparkle[i] * ch.pitch * ps, 0.18 * ch.decay, {
          wave: ch.soft ? 'sine' : 'triangle', gain: 0.055
        });
      }
    }
  }

  // 全消し: 大きな一発＋きらめく上昇音
  function allClear() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    gunshot(t, 1, ch, 1.15);
    var notes = [880, 1174.7, 1568, 2093];
    notes.forEach(function (f, i) {
      tone(t + 0.06 + i * 0.07, f * ch.pitch, 0.34 * ch.decay, {
        wave: ch.soft ? 'sine' : 'triangle', gain: 0.13
      });
    });
  }

  // 新しいトレイ: リロード「カチャ・カチャッ」
  function newTray() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    metalClick(t, 1700, 0.26, ch);
    noiseBurst(t + 0.05, {
      filterType: 'bandpass', freq: 700 * ch.bright, freqEnd: 1600 * ch.bright,
      q: 2, dur: 0.06 * ch.decay, gain: 0.13, attack: 0.003
    });
    metalClick(t + 0.12, 2300, 0.32, ch);
  }

  // 置けないピースを掴んだ等: 空撃ちクリック
  function dryFire() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    metalClick(now(), 2600, 0.20, ch);
  }

  // ガチャの星・レア度演出。rarity: "N"|"R"|"SR"|"SSR"|"UR"（数値0..4も可）
  function gachaStar(rarity) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var rank = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };
    var r = (typeof rarity === 'number')
      ? Math.max(0, Math.min(4, rarity | 0))
      : (rank[String(rarity || 'N').toUpperCase()] || 0);
    var t = now();
    var base = 1046.5 * ch.pitch; // C6
    var steps = [0, 4, 7, 12, 16, 19, 24];
    var count = 2 + r; // N=2音 … UR=6音
    for (var i = 0; i < count; i++) {
      var semi = steps[Math.min(i, steps.length - 1)];
      tone(t + i * 0.075, base * Math.pow(2, semi / 12), 0.4 * ch.decay, {
        wave: 'triangle', gain: 0.11 + r * 0.015
      });
    }
    if (r >= 3) {
      // SSR以上は低音のドン＋紙吹雪的なきらめき
      thump(t, { from: 130, to: 45, dur: 0.4, gain: 0.5 });
      for (var j = 0; j < 5; j++) {
        tone(t + 0.1 + j * 0.05, base * 2 * (1 + Math.random() * 0.5),
          0.18, { wave: 'sine', gain: 0.05 });
      }
    }
  }

  // 購入・コイン
  function buy() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    tone(t, 1318.5 * ch.pitch, 0.10 * ch.decay, { wave: 'square', gain: 0.07, lowpass: 6000 });
    tone(t + 0.07, 1975.5 * ch.pitch, 0.26 * ch.decay, { wave: 'square', gain: 0.07, lowpass: 6000 });
  }

  // エラー・買えない
  function error() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    tone(t, 196 * ch.pitch, 0.14, { wave: 'square', gain: 0.10, lowpass: 1400 });
    tone(t + 0.13, 147 * ch.pitch, 0.20, { wave: 'square', gain: 0.10, lowpass: 1200 });
  }

  // UIタップ
  function uiTap() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    tone(now(), 840 * ch.pitch, 0.06 * ch.decay, {
      wave: ch.wave === 'sine' ? 'triangle' : ch.wave,
      freqEnd: 620 * ch.pitch, gain: 0.09
    });
  }

  /* パック固有の聴き分けアルペジオ（配置・消去・UI確認に重ねる）。
     パックによって音程の並びがまったく違うので、これだけで別物に聞こえる。 */
  function packArp(t, ch, baseFreq, gain) {
    if (!ch || !ch.arp || !ch.arp.length) return;
    var step = 0.05 * (ch.durMul || 1);
    var n = Math.min(ch.arp.length, 5);
    for (var i = 0; i < n; i++) {
      tone(t + i * step, baseFreq * Math.pow(2, ch.arp[i] / 12),
        0.1 * (ch.decay || 1),
        { wave: ch.wave, gain: (gain || 0.05) * (i === 0 ? 1 : 0.82), lowpass: 9000, noChord: true });
    }
  }

  /* SFXパック試聴（装備は変えない）。
     配置 → 消去 → パック固有のアルペジオ → 余韻、の4音で
     「どのパックか」がひと聴きで分かるように鳴らす。 */
  function previewSfx(id) {
    if (!ensure()) return;
    var savedPack = sfxPack;
    var savedEnabled = sfxEnabled;
    sfxEnabled = true;
    sfxPack = id || 'default';
    var ch = sfxCharacter(sfxPack);
    var t0 = now() + 0.02;
    gunshot(t0, 0.3, ch, 0.95);                                  /* 小さい配置音 */
    gunshot(t0 + 0.55, 0.95, ch, 1.05);                           /* ライン消去音 */
    packArp(t0 + 1.05, ch, 784 * ch.pitch, 0.075);                /* パック固有のアルペジオ */
    tone(t0 + 1.55, 1046.5 * ch.pitch, 0.30 * ch.decay, { wave: ch.wave, gain: 0.09, lowpass: 9000 });
    tone(t0 + 1.85, 1568 * ch.pitch, 0.42 * ch.decay, { wave: ch.wave, gain: 0.06, lowpass: 9000 });
    sfxPack = savedPack;
    sfxEnabled = savedEnabled;
  }

  /* ------------------------------------------------------------------ */
  /* ガチャ演出用の音（溜め・無音ブレイク・爆発ファンファーレ）          */
  /* ------------------------------------------------------------------ */

  // 溜め: 上がっていくドローン＋加速するアルペジオ＋ドラムロール。
  // totalMs は演出全体の長さ。音は無音ブレイクの直前（68%）で終わる。
  function gachaBuild(totalMs) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var pitch = ch.pitch || 1;
    var total = Math.max(4000, Number(totalMs) || 12000) / 1000;
    var buildDur = total * 0.68;
    var t0 = now() + 0.03;

    // 低いドローン（じわじわ上がる）
    voice({
      t: t0, dur: buildDur, dest: sfxGain, peak: 0.085,
      attack: buildDur * 0.75, stopPad: 0.1,
      osc: { type: 'sine', freq: 58, freqEnd: 132 }
    });

    // 上昇アルペジオ（だんだん速く・高く）
    var seq = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24, 27];
    var t = t0 + 0.10;
    var iv = 0.24;
    var i = 0;
    while (t < t0 + buildDur - 0.25 && i < 120) {
      var semi = seq[Math.min(seq.length - 1, Math.floor(i / 2.2))];
      tone(t, 523.25 * Math.pow(2, semi / 12) * pitch, Math.max(0.07, iv * 1.1), {
        wave: 'triangle', gain: 0.035 + 0.02 * Math.min(1, i / 30)
      });
      t += iv;
      iv = Math.max(0.06, iv * 0.945);
      i++;
    }

    // ドラムロール（加速しながら大きくなる）
    var td = t0 + 0.55;
    var div = 0.17;
    while (td < t0 + buildDur - 0.06) {
      var amp = 0.05 + 0.16 * Math.min(1, (td - t0) / buildDur);
      thump(td, { from: 190, to: 92, dur: 0.10, gain: amp });
      noiseBurst(td, {
        filterType: 'bandpass', freq: 1900 * (ch.bright || 1), q: 0.8,
        dur: 0.05, gain: amp * 0.55, attack: 0.001
      });
      td += div;
      div = Math.max(0.048, div * 0.955);
    }

    // 最後のライザー（無音ブレイクの直前で切れる）
    tone(t0 + buildDur - 0.85, 240 * pitch, 0.85, {
      wave: 'sawtooth', freqEnd: 1900 * pitch, gain: 0.09, lowpass: 4200
    });
  }

  // 無音ブレイク明け: 爆発＋レア度に応じたファンファーレ
  function gachaBurst(rarity) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var rank = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };
    var r = (typeof rarity === 'number')
      ? Math.max(0, Math.min(4, rarity | 0))
      : (rank[String(rarity || 'N').toUpperCase()] || 0);
    var t = now();
    var base = 523.25 * (ch.pitch || 1);
    noiseBurst(t, { filterType: 'lowpass', freq: 5200, freqEnd: 380, dur: 0.55, gain: 0.5, attack: 0.001, rate: 1.15 });
    thump(t, { from: 140, to: 34, dur: 0.6, gain: 0.6 });
    if (r >= 2) thump(t + 0.02, { from: 90, to: 40, dur: 0.9, gain: 0.35 });

    // ファンファーレ
    var chord = r >= 3 ? [0, 4, 7, 12, 16, 19, 24] : r === 2 ? [0, 4, 7, 12, 16] : [0, 7, 12];
    chord.forEach(function (semi, i) {
      tone(t + 0.04 + i * 0.075, base * Math.pow(2, semi / 12), 0.9, {
        wave: 'triangle', gain: 0.10 + r * 0.012
      });
    });
    // 高いきらめき
    if (r >= 2) {
      var n = 6 + r * 2;
      for (var j = 0; j < n; j++) {
        tone(t + 0.25 + j * 0.085, base * 2 * (1 + Math.random() * 0.6), 0.28, {
          wave: 'sine', gain: 0.035
        });
      }
    }
    // 余韻の和音
    if (r >= 3) {
      [0, 7, 12, 19].forEach(function (semi) {
        tone(t + 0.55, base * Math.pow(2, semi / 12), 1.6, { wave: 'sine', gain: 0.06 });
      });
      thump(t + 0.55, { from: 80, to: 40, dur: 1.2, gain: 0.3 });
    }
  }

  // 結果カードが1枚めくれる音
  function gachaCardFlip(index) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var i = Math.max(0, Math.min(20, Number(index) || 0));
    var t = now();
    tone(t, 880 * Math.pow(2, (i % 7) / 12) * (ch.pitch || 1), 0.18, {
      wave: 'triangle', gain: 0.06
    });
    noiseBurst(t, { filterType: 'highpass', freq: 4200, dur: 0.05, gain: 0.10, attack: 0.001 });
  }

  /* ---- v5 追加: もっといろんな音 ---- */

  // 重低音インパクト（溜めの途中の着弾・衝撃波）。power 0..1
  function gachaImpact(power) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var p = Math.max(0, Math.min(1, Number(power) || 0.5));
    var t = now();
    thump(t, { from: 150 + 70 * p, to: 32, dur: 0.45 + 0.3 * p, gain: 0.28 + 0.32 * p });
    noiseBurst(t, {
      filterType: 'lowpass', freq: 2200 + 2400 * p, freqEnd: 220,
      dur: 0.28 + 0.26 * p, gain: 0.15 + 0.18 * p, attack: 0.001
    });
    tone(t + 0.02, 68 * (ch.pitch || 1), 0.75, { wave: 'sine', gain: 0.07 + 0.05 * p });
  }

  // 雷撃クラック（昇格の「バチッ」）。高域の冲击＋短いクラックの連打
  function gachaCrack() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    noiseBurst(t, { filterType: 'highpass', freq: 2400, dur: 0.10, gain: 0.32, attack: 0.001, rate: 1.35 });
    noiseBurst(t + 0.02, {
      filterType: 'bandpass', freq: 1500 * (ch.bright || 1), q: 1.3,
      dur: 0.24, gain: 0.22, attack: 0.001
    });
    thump(t, { from: 190, to: 44, dur: 0.4, gain: 0.5 });
    for (var i = 0; i < 5; i++) {
      var tt = t + 0.05 + Math.random() * 0.34;
      noiseBurst(tt, { filterType: 'highpass', freq: 3600, dur: 0.03, gain: 0.11, attack: 0.001 });
    }
    for (var j = 0; j < 3; j++) {
      tone(t + 0.08 + j * 0.09, (1600 + j * 520) * (ch.pitch || 1), 0.12, { wave: 'square', gain: 0.035, lowpass: 7000 });
    }
  }

  // 昇格ファンファーレ（雷のあとに虹の和音が脈け上がる）
  function gachaPromote() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var base = 523.25 * (ch.pitch || 1);
    var t = now() + 0.06;
    var steps = [0, 4, 7, 11, 12, 16, 19, 23, 24];
    steps.forEach(function (semi, i) {
      tone(t + i * 0.075, base * Math.pow(2, semi / 12), 0.55, {
        wave: 'triangle', gain: 0.085 + i * 0.004
      });
    });
    [0, 4, 7, 12, 16, 19, 24].forEach(function (semi) {
      tone(t + 0.62, base * Math.pow(2, semi / 12), 1.5, { wave: 'sine', gain: 0.055 });
    });
    thump(t + 0.6, { from: 110, to: 38, dur: 1.1, gain: 0.38 });
  }

  // カードが光って開くきら音（レア度で音数・音程が上がる）
  function gachaShine(rarity) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var rank = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };
    var r = (typeof rarity === 'number')
      ? Math.max(0, Math.min(4, rarity | 0))
      : (rank[String(rarity || 'N').toUpperCase()] || 0);
    var base = 1318.5 * (ch.pitch || 1);
    var t = now() + 0.02;
    for (var i = 0; i <= r; i++) {
      tone(t + i * 0.045, base * Math.pow(2, [0, 3, 7, 10, 12][i] / 12), 0.22, {
        wave: 'sine', gain: 0.05 + r * 0.006
      });
    }
    if (r >= 3) {
      tone(t + 0.1, base / 2, 0.35, { wave: 'triangle', gain: 0.05 });
      noiseBurst(t + 0.06, { filterType: 'highpass', freq: 5200, dur: 0.08, gain: 0.06, attack: 0.001 });
    }
  }


  /* ------------------------------------------------------------------ */
  /* 追加の効果音（VS・勝敗・リザルト・カオス・ルーレット）             */
  /* ------------------------------------------------------------------ */
  function comboUp(combo) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var base = 660 + Math.min(14, Number(combo) || 1) * 46;
    tone(t, base * ch.pitch, 0.09 * ch.decay, { wave: 'triangle', gain: 0.11, lowpass: 6000 });
    tone(t + 0.06, base * 1.5 * ch.pitch, 0.14 * ch.decay, { wave: 'triangle', gain: 0.09, lowpass: 7000 });
  }
  function countTick(n) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var step = Math.max(0, 3 - (Number(n) || 1));
    tone(t, (520 + step * 90) * ch.pitch, 0.09, { wave: 'square', gain: 0.10, lowpass: 4200 });
    thump(t, { from: 150, to: 80, dur: 0.09, gain: 0.12 });
  }
  function reviveAsk() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    [784, 988, 1319].forEach(function (f, i) {
      tone(t + i * 0.09, f * ch.pitch, 0.24, { wave: 'triangle', gain: 0.09, lowpass: 7200 });
    });
  }
  function expGauge() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    tone(t, 320 * ch.pitch, 0.55, { wave: 'sawtooth', freqEnd: 1500 * ch.pitch, gain: 0.05, lowpass: 3200 });
    tone(t + 0.5, 1320 * ch.pitch, 0.16, { wave: 'triangle', gain: 0.07, lowpass: 7000 });
  }
  function vsStart() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    thump(t, { from: 120, to: 40, dur: 0.5, gain: 0.45 });
    noiseBurst(t, { filterType: 'lowpass', freq: 900, freqEnd: 200, dur: 0.4, gain: 0.22 });
    [392, 523, 659].forEach(function (f, i) {
      tone(t + 0.06 + i * 0.07, f * ch.pitch, 0.3, { wave: 'triangle', gain: 0.07, lowpass: 6000 });
    });
  }
  function vsClash() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    noiseBurst(t, { filterType: 'highpass', freq: 2400, dur: 0.28, gain: 0.5, attack: 0.001 });
    noiseBurst(t, { filterType: 'lowpass', freq: 1400, freqEnd: 120, dur: 0.5, gain: 0.45 });
    thump(t, { from: 190, to: 38, dur: 0.55, gain: 0.5 });
    tone(t, 1046 * ch.pitch, 0.4, { wave: 'square', gain: 0.06, lowpass: 5200 });
  }
  function winJingle() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    [523, 659, 784, 1047].forEach(function (f, i) {
      tone(t + i * 0.11, f * ch.pitch, 0.34, { wave: 'triangle', gain: 0.11, lowpass: 8000 });
    });
    tone(t + 0.46, 1568 * ch.pitch, 0.5, { wave: 'triangle', gain: 0.08, lowpass: 9000 });
  }
  function loseSting() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    [392, 330, 262, 196].forEach(function (f, i) {
      tone(t + i * 0.13, f * ch.pitch, 0.32, { wave: 'sawtooth', gain: 0.07, lowpass: 2400 });
    });
    thump(t + 0.42, { from: 110, to: 40, dur: 0.6, gain: 0.28 });
  }
  /* ---- UIタップ音（ナビ／決定／戻る／トグル） ---- */
  function uiNav() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    tone(t, 660 * ch.pitch, 0.055, { wave: 'triangle', freqEnd: 880 * ch.pitch, gain: 0.06, lowpass: 6000 });
    noiseBurst(t, { filterType: 'highpass', freq: 3200, dur: 0.03, gain: 0.06 });
  }
  function uiConfirm() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    tone(t, 784 * ch.pitch, 0.07, { wave: ch.wave, gain: 0.07, lowpass: 7000 });
    tone(t + 0.06, 1175 * ch.pitch, 0.13, { wave: ch.wave, gain: 0.07, lowpass: 8000 });
    packArp(t + 0.13, ch, 1568 * ch.pitch, 0.03);
  }
  function uiBack() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    tone(t, 523 * ch.pitch, 0.07, { wave: 'triangle', gain: 0.055, lowpass: 5000 });
    tone(t + 0.05, 392 * ch.pitch, 0.11, { wave: 'triangle', gain: 0.055, lowpass: 4400 });
  }
  function uiToggle(on) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var f = on === false ? 420 : 720;
    tone(t, f * ch.pitch, 0.045, { wave: 'square', gain: 0.05, lowpass: 4200 });
  }

  /* ---- WIN / LOSE 専用の決着音（フルスクリーン演出用） ---- */
  function verdictWin() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    thump(t, { from: 190, to: 46, dur: 0.42, gain: 0.5 });
    noiseBurst(t, { filterType: 'lowpass', freq: 2600, freqEnd: 320, dur: 0.45, gain: 0.3 });
    [523, 659, 784, 1047, 1319].forEach(function (f, i) {
      tone(t + 0.09 + i * 0.075, f * ch.pitch, 0.36, { wave: 'triangle', gain: 0.1, lowpass: 9000 });
    });
    tone(t + 0.5, 1568 * ch.pitch, 0.75, { wave: 'triangle', gain: 0.075, lowpass: 10000 });
    tone(t + 0.5, 2093 * ch.pitch, 0.6, { wave: 'sine', gain: 0.05 });
  }
  function verdictLose() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    thump(t, { from: 120, to: 34, dur: 0.7, gain: 0.48 });
    noiseBurst(t, { filterType: 'lowpass', freq: 700, freqEnd: 90, dur: 0.7, gain: 0.24 });
    [349, 311, 262, 196].forEach(function (f, i) {
      tone(t + 0.05 + i * 0.15, f * ch.pitch, 0.42, { wave: 'sawtooth', gain: 0.075, lowpass: 2000 });
    });
  }
  function verdictDraw() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    [440, 440].forEach(function (f, i) {
      tone(t + i * 0.17, f * ch.pitch, 0.28, { wave: 'square', gain: 0.07, lowpass: 3200 });
    });
    thump(t + 0.34, { from: 120, to: 60, dur: 0.4, gain: 0.3 });
  }

  /* ---- 虹色ドパドパ用: チャージ→加速→爆発→ファンファーレ ---- */
  function rainbowCharge(totalMs) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var total = Math.max(600, Number(totalMs) || 2000) / 1000;
    var t0 = now() + 0.02;
    // 上昇ドローン
    tone(t0, 90 * ch.pitch, total, { wave: 'sawtooth', freqEnd: 900 * ch.pitch, gain: 0.075, lowpass: 3400 });
    tone(t0, 135 * ch.pitch, total, { wave: 'square', freqEnd: 1350 * ch.pitch, gain: 0.03, lowpass: 2600 });
    // 加速するアルペジオ（どんどん間隔が縮まる）
    var t = t0;
    var gap = total * 0.13;
    var step = 0;
    var scale = [0, 4, 7, 12, 16, 19, 24, 28];
    while (t < t0 + total * 0.94 && step < 42) {
      var f = 392 * Math.pow(2, scale[step % scale.length] / 12) * ch.pitch;
      tone(t, f, gap * 1.6, { wave: 'triangle', gain: 0.05, lowpass: 9000 });
      t += gap;
      gap *= 0.9;
      step++;
    }
    // ドラムロール
    for (var i = 0; i < 20; i++) {
      var tt = t0 + total * 0.55 + i * (total * 0.4 / 20);
      noiseBurst(tt, { filterType: 'bandpass', freq: 2400, q: 0.8, dur: 0.05, gain: 0.045 + i * 0.004 });
    }
  }
  function rainbowAccel(n) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var k = Math.max(0, Math.min(1, Number(n) || 0));
    var t = now();
    var f = 500 + 1500 * k;
    tone(t, f * ch.pitch, 0.05, { wave: 'square', gain: 0.05, lowpass: 7000 });
  }
  function rainbowBurst() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    thump(t, { from: 260, to: 32, dur: 0.75, gain: 0.7 });
    noiseBurst(t, { filterType: 'highpass', freq: 1600, dur: 0.6, gain: 0.3, attack: 0.001 });
    noiseBurst(t, { filterType: 'lowpass', freq: 3200, freqEnd: 120, dur: 0.9, gain: 0.4 });
    tone(t, 196 * ch.pitch, 0.6, { wave: 'sawtooth', freqEnd: 49 * ch.pitch, gain: 0.09, lowpass: 2400 });
    // 虹色の粒
    for (var i = 0; i < 12; i++) {
      var f = 1046 * Math.pow(2, (i % 7) / 12) * ch.pitch;
      tone(t + 0.05 + i * 0.045, f, 0.3, { wave: 'triangle', gain: 0.045, lowpass: 11000 });
    }
  }
  function rainbowFanfare(level) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var lv = Math.max(1, Math.min(5, Number(level) || 3));
    var seq = [523, 659, 784, 1047, 1319, 1568];
    for (var i = 0; i < seq.length; i++) {
      tone(t + i * 0.085, seq[i] * ch.pitch, 0.45, { wave: 'triangle', gain: 0.085, lowpass: 12000 });
      if (lv >= 3) tone(t + i * 0.085, seq[i] * 2 * ch.pitch, 0.3, { wave: 'sine', gain: 0.035 });
    }
    var end = t + seq.length * 0.085;
    tone(end, 2093 * ch.pitch, 1.1, { wave: 'sine', gain: 0.05 });
    tone(end, 1046 * ch.pitch, 1.0, { wave: 'triangle', gain: 0.06, lowpass: 12000 });
    if (lv >= 4) {
      noiseBurst(end, { filterType: 'highpass', freq: 4200, dur: 0.8, gain: 0.09 });
    }
  }
  function prismSparkle(hi) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var f = (hi ? 1760 : 1319) * ch.pitch;
    tone(t, f, 0.09, { wave: 'sine', gain: 0.045, freqEnd: f * 1.5 });
  }
  function comboCut(n) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var k = Math.min(8, Math.max(1, Number(n) || 1));
    tone(t, 440 * k / 2 * ch.pitch, 0.09, { wave: 'square', freqEnd: 880 * k / 2 * ch.pitch, gain: 0.055, lowpass: 6000 });
    noiseBurst(t, { filterType: 'highpass', freq: 2600, dur: 0.12, gain: 0.05 });
  }
  function gimmickBreak(kind) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    if (kind === 'bomb') {
      thump(t, { from: 200, to: 40, dur: 0.5, gain: 0.55 });
      noiseBurst(t, { filterType: 'lowpass', freq: 2400, freqEnd: 180, dur: 0.5, gain: 0.35 });
    } else if (kind === 'coin') {
      [1046, 1568, 2093].forEach(function (f, i) {
        tone(t + i * 0.05, f * ch.pitch, 0.16, { wave: 'triangle', gain: 0.06 });
      });
    } else {
      noiseBurst(t, { filterType: 'highpass', freq: 3000, dur: 0.16, gain: 0.14 });
      tone(t, 1400 * ch.pitch, 0.12, { wave: 'triangle', freqEnd: 2600 * ch.pitch, gain: 0.035 });
    }
  }
  function bombTick(urgent) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    tone(t, (urgent ? 1200 : 820) * ch.pitch, 0.06, { wave: 'square', gain: urgent ? 0.07 : 0.045, lowpass: 4000 });
  }

  function chaosOpen(rarity) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    noiseBurst(t, { filterType: 'bandpass', freq: 700, q: 1.2, dur: 0.5, gain: 0.22 });
    tone(t, 180 * ch.pitch, 0.7, { wave: 'sawtooth', freqEnd: 520 * ch.pitch, gain: 0.06, lowpass: 2600 });
  }
  function chaosHit(power) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var p = Math.max(0, Math.min(1, Number(power) || 0));
    tone(t, (300 + p * 700) * ch.pitch, 0.07, { wave: 'square', gain: 0.08, lowpass: 5200 });
    noiseBurst(t, { filterType: 'bandpass', freq: 1400 + p * 2200, q: 5, dur: 0.05, gain: 0.10 });
  }
  function chaosSting(kind) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var good = kind === 'good';
    var seq = good ? [659, 880, 1175] : kind === 'bad' ? [330, 247, 175] : [523, 392, 622];
    seq.forEach(function (f, i) {
      tone(t + i * 0.08, f * ch.pitch, 0.26, { wave: good ? 'triangle' : 'sawtooth', gain: 0.09, lowpass: 6200 });
    });
    noiseBurst(t, { filterType: good ? 'highpass' : 'lowpass', freq: good ? 3000 : 900, dur: 0.25, gain: 0.16 });
  }
  function chaosBurst(rarity) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    noiseBurst(t, { filterType: 'lowpass', freq: 2200, freqEnd: 120, dur: 0.7, gain: 0.5 });
    thump(t, { from: 210, to: 36, dur: 0.7, gain: 0.5 });
    [784, 988, 1319, 1568].forEach(function (f, i) {
      tone(t + 0.05 + i * 0.07, f * ch.pitch, 0.4, { wave: 'triangle', gain: 0.08, lowpass: 9000 });
    });
  }
  /* ---- UR確定ガチャ（UR3連確定）専用の超ド派手SE ---- */
  function urKakuteiCharge(totalMs) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var total = Math.max(1200, Number(totalMs) || 5600) / 1000;
    var t0 = now() + 0.02;
    /* 重低音ドローン＋上昇シンセ＋聖歌風の和音 */
    tone(t0, 55 * ch.pitch, total, { wave: 'sawtooth', freqEnd: 220 * ch.pitch, gain: 0.09, lowpass: 2600 });
    tone(t0, 110 * ch.pitch, total, { wave: 'square', freqEnd: 880 * ch.pitch, gain: 0.035, lowpass: 3200 });
    tone(t0, 220 * ch.pitch, total, { wave: 'triangle', freqEnd: 1760 * ch.pitch, gain: 0.04, lowpass: 9000 });
    [261.6, 329.6, 392.0, 523.3].forEach(function (f, i) {
      tone(t0 + 0.15, f * ch.pitch, total * 0.92, { wave: 'sine', gain: 0.03 + i * 0.004, lowpass: 5000, attack: 0.4 });
    });
    /* 加速するアルペジオ */
    var t = t0;
    var gap = total * 0.12;
    var scale = [0, 4, 7, 12, 16, 19, 24, 28, 31, 36];
    var step = 0;
    while (t < t0 + total * 0.95 && step < 56) {
      var f2 = 330 * Math.pow(2, scale[step % scale.length] / 12) * ch.pitch;
      tone(t, f2, gap * 1.7, { wave: 'triangle', gain: 0.048, lowpass: 11000 });
      tone(t, f2 * 2, gap * 1.2, { wave: 'sine', gain: 0.02 });
      t += gap;
      gap *= 0.9;
      step++;
    }
    /* 雷鳴ロール */
    for (var i = 0; i < 28; i++) {
      var tt = t0 + total * 0.5 + i * (total * 0.46 / 28);
      noiseBurst(tt, { filterType: 'bandpass', freq: 1800 + i * 90, q: 0.7, dur: 0.055, gain: 0.045 + i * 0.0042 });
    }
    /* 最後の一撃を予告する低いうなり */
    thump(t0 + total * 0.93, { from: 90, to: 40, dur: total * 0.12, gain: 0.35 });
  }
  function urKakuteiBurst() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    thump(t, { from: 320, to: 24, dur: 1.2, gain: 0.85 });
    thump(t + 0.02, { from: 110, to: 30, dur: 1.5, gain: 0.5 });
    noiseBurst(t, { filterType: 'highpass', freq: 1200, dur: 0.9, gain: 0.36, attack: 0.001 });
    noiseBurst(t, { filterType: 'lowpass', freq: 5200, freqEnd: 80, dur: 1.3, gain: 0.45 });
    [1046, 1318, 1568, 2093].forEach(function (f, i) {
      noiseBurst(t + i * 0.02, { filterType: 'bandpass', freq: f, q: 9, dur: 0.5, gain: 0.1 });
    });
    var scale = [0, 4, 7, 12, 16, 19, 24, 28, 31];
    for (var i2 = 0; i2 < scale.length; i2++) {
      var f3 = 523.3 * Math.pow(2, scale[i2] / 12) * ch.pitch;
      tone(t + 0.05 + i2 * 0.055, f3, 0.55, { wave: 'triangle', gain: 0.07, lowpass: 12000 });
      tone(t + 0.05 + i2 * 0.055, f3 * 1.5, 0.3, { wave: 'sine', gain: 0.028 });
    }
  }
  function urKakuteiReveal(index) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var i = Math.max(0, Number(index) || 0);
    var base = [523.3, 659.3, 784.0, 1046.5, 1318.5][Math.min(4, i)];
    var big = i >= 2;
    thump(t, { from: big ? 240 : 170, to: 34, dur: big ? 0.9 : 0.55, gain: big ? 0.62 : 0.42 });
    noiseBurst(t, { filterType: 'highpass', freq: 2600, dur: big ? 0.5 : 0.3, gain: big ? 0.24 : 0.15 });
    [1, 1.25, 1.5, 2, 2.5, 3].forEach(function (mul, k) {
      var f = base * mul * ch.pitch;
      tone(t + 0.02 + k * 0.045, f, big ? 0.8 : 0.5, { wave: k % 2 ? 'sine' : 'triangle', gain: 0.065, lowpass: 13000 });
    });
    if (big) {
      [196, 246.9, 293.7, 392].forEach(function (f2) {
        tone(t + 0.12, f2 * ch.pitch, 1.2, { wave: 'sawtooth', gain: 0.03, lowpass: 4200, attack: 0.02 });
      });
      for (var s = 0; s < 14; s++) {
        tone(t + 0.16 + s * 0.04, 1568 * Math.pow(2, (s % 7) / 12) * ch.pitch, 0.3, { wave: 'sine', gain: 0.028 });
      }
    }
  }
  function urKakuteiFinale() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var chord = [261.6, 329.6, 392.0, 523.3, 659.3, 784.0, 1046.5];
    chord.forEach(function (f, i) {
      tone(t + i * 0.03, f * ch.pitch, 1.9, { wave: i < 3 ? 'sawtooth' : 'triangle', gain: 0.045, lowpass: 8000, attack: 0.02 });
      tone(t + i * 0.03, f * 2 * ch.pitch, 1.3, { wave: 'sine', gain: 0.028 });
    });
    thump(t, { from: 280, to: 28, dur: 1.3, gain: 0.7 });
    noiseBurst(t, { filterType: 'highpass', freq: 3600, dur: 1.0, gain: 0.22, attack: 0.002 });
    noiseBurst(t + 0.25, { filterType: 'lowpass', freq: 4000, freqEnd: 150, dur: 1.2, gain: 0.22 });
    for (var k = 0; k < 18; k++) {
      tone(t + 0.1 + k * 0.06, 1046 * Math.pow(2, ((k * 5) % 12) / 12) * ch.pitch, 0.35, { wave: 'triangle', gain: 0.032, lowpass: 12000 });
    }
    for (var r = 0; r < 5; r++) noiseBurst(t + 0.4 + r * 0.18, { filterType: 'bandpass', freq: 240 - r * 20, q: 0.6, dur: 0.3, gain: 0.15 });
  }
  /* ---- 画面遷移・受取・保存など、UIの「気持ちいい」追加SE ---- */
  // 画面が切り替わるときの、短くてやわらかいスイープ
  function uiSwoosh() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    noiseBurst(t, { filterType: 'bandpass', freq: (900 + 500 * (ch.pitch || 1)) * (ch.bright || 1), freqEnd: 2600 * (ch.bright || 1), q: 1.4, dur: 0.11, gain: 0.055, attack: 0.004 });
    tone(t + 0.02, 523 * (ch.pitch || 1), 0.1, { wave: ch.wave, freqEnd: 784 * (ch.pitch || 1), gain: 0.035, lowpass: 7000 });
  }
  // ミッション受取: きらきら上がる3音
  function claim() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    [784, 988, 1319].forEach(function (f, i) {
      tone(t + i * 0.055, f * (ch.pitch || 1), 0.18 * (ch.decay || 1), { wave: ch.soft ? 'sine' : 'triangle', gain: 0.075, lowpass: 9000 });
    });
    noiseBurst(t, { filterType: 'highpass', freq: 4200 * (ch.bright || 1), dur: 0.16, gain: 0.10 });
  }
  // まとめて受取: 上がるアルペジオ＋余韻
  function claimAll() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    [523, 659, 784, 1046].forEach(function (f, i) {
      tone(t + i * 0.06, f * (ch.pitch || 1), 0.22 * (ch.decay || 1), { wave: ch.wave, gain: 0.07, lowpass: 9000 });
    });
    tone(t + 0.27, 1568 * (ch.pitch || 1), 0.4 * (ch.decay || 1), { wave: 'triangle', gain: 0.06, lowpass: 9000 });
    noiseBurst(t + 0.24, { filterType: 'highpass', freq: 5000 * (ch.bright || 1), dur: 0.25, gain: 0.10 });
  }
  // 相手が退出して対戦が終わったとき（残念だけど静かに）
  function rematchEnd() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    [523, 415, 311].forEach(function (f, i) {
      tone(t + i * 0.12, f * (ch.pitch || 1), 0.24 * (ch.decay || 1), { wave: 'triangle', gain: 0.06, lowpass: 5000 });
    });
  }
  // コイン・エメラルドが増えたときのチャリン
  function coinGain() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    tone(t, 1318 * (ch.pitch || 1), 0.08, { wave: 'square', gain: 0.05, lowpass: 8000 });
    tone(t + 0.05, 1760 * (ch.pitch || 1), 0.14, { wave: 'square', gain: 0.045, lowpass: 8000 });
  }
  /* v51: アーケード筐体に硬貨を入れる音（チャリン…カチャン！）。
     金属コインが落ちる高音の当たり＋内部レバーが落ちる低いカチャン。 */
  function coinInsert() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var p = ch.pitch || 1;
    /* チャリン：金属コインの連続ヒット */
    tone(t, 2637 * p, 0.07, { wave: 'triangle', gain: 0.08, lowpass: 12000, noChord: true });
    noiseBurst(t, { filterType: 'bandpass', freq: 5200, q: 5, dur: 0.05, gain: 0.16, attack: 0.001 });
    tone(t + 0.055, 3136 * p, 0.07, { wave: 'triangle', gain: 0.07, lowpass: 12000, noChord: true });
    noiseBurst(t + 0.055, { filterType: 'bandpass', freq: 6400, q: 5, dur: 0.05, gain: 0.13, attack: 0.001 });
    /* カチャン：硬貨受けの金属トレーに当たる音 */
    tone(t + 0.15, 1480 * p, 0.08, { wave: 'square', gain: 0.07, lowpass: 7000, noChord: true });
    noiseBurst(t + 0.15, { filterType: 'bandpass', freq: 2600, q: 3, dur: 0.09, gain: 0.22, attack: 0.001 });
    thump(t + 0.155, { from: 190, to: 70, dur: 0.16, gain: 0.22 });
    /* 内部レバーが落ちる余韻 */
    tone(t + 0.25, 740 * p, 0.12, { wave: 'triangle', gain: 0.05, lowpass: 4000, noChord: true });
  }
  // 記録更新
  function recordNew() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    [1046, 1318, 1568, 2093].forEach(function (f, i) {
      tone(t + i * 0.07, f * (ch.pitch || 1), 0.26 * (ch.decay || 1), { wave: ch.soft ? 'sine' : 'triangle', gain: 0.06, lowpass: 9000 });
    });
  }

  function rouletteTick(elapsed) {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    var e = Number(elapsed) || 0;
    var f = 900 + (e % 400) * 0.6;
    tone(t, f * ch.pitch, 0.035, { wave: 'square', gain: 0.05, lowpass: 6000 });
  }
  function rouletteLand() {
    if (!ready()) return;
    var ch = sfxCharacter(sfxPack);
    var t = now();
    noiseBurst(t, { filterType: 'highpass', freq: 2600, dur: 0.22, gain: 0.3 });
    thump(t, { from: 180, to: 50, dur: 0.4, gain: 0.4 });
    [659, 988, 1319].forEach(function (f, i) {
      tone(t + i * 0.07, f * ch.pitch, 0.3, { wave: 'triangle', gain: 0.10, lowpass: 8000 });
    });
  }

  /* ------------------------------------------------------------------ */
  /* BGM: 簡易ステップシーケンサ                                         */
  /* 16ステップ（1小節）をループ。場面ごとにテンポ・音階・波形・          */
  /* パターンが変わる。切替は小節頭で行い、音量をなめらかに移す。        */
  /* ------------------------------------------------------------------ */

  /* 度数を空白区切りの文字列で書けるようにする（"." は休符）。
     32ステップ（2小節）で書くと、1小節ループより曲らしく聴き分けられる。 */
  function seqStr(str) {
    return String(str).trim().split(/\s+/).map(function (t) { return t === '.' ? -1 : Number(t); });
  }

  /* ------------------------------------------------------------------ */
  /* 画面ごとのBGM（曲がはっきり違うようにテンポ・音階・波形・リズムを     */
  /* すべて別々にしてある）                                              */
  /* ------------------------------------------------------------------ */
  var SCENES = {
    /* ホーム: 明るくのんびりしたポップ */
    home: {
      bpm: 104, root: 60, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 7, 9, 12, 14, 16], hat: 1, gain: 0.42,
      melody: seqStr('4 . 2 4 7 . 4 2 5 . 4 2 0 . 2 . 7 . 5 4 7 . 9 7 5 . 4 2 4 . 2 .'),
      bass: seqStr('0 . . 2 4 . . 4 5 . . 4 2 . . 0 0 . . 4 7 . . 5 4 . . 2 0 . . .')
    },
    /* 対戦メニュー: 少し速いマーチ */
    versusMenu: {
      bpm: 122, root: 58, wave: 'square', bassWave: 'triangle',
      scale: [0, 2, 4, 5, 7, 9, 11, 12], hat: 2, gain: 0.44,
      melody: seqStr('7 . 5 7 4 . 2 4 7 8 7 5 4 . 2 . 5 . 4 5 7 . 9 7 5 4 2 . 0 . . .'),
      bass: seqStr('0 0 . 0 4 4 . 4 2 2 . 2 0 0 5 4 0 0 . 0 4 4 . 4 5 5 . 2 0 . . .')
    },
    /* ステージ: 静かな探索 */
    stage: {
      bpm: 108, root: 55, wave: 'sine', bassWave: 'triangle',
      scale: [0, 2, 3, 5, 7, 9, 10, 12], hat: 0, gain: 0.38,
      melody: seqStr('0 . 3 5 . 4 3 . 7 . 5 4 . 3 0 . 3 . 5 7 . 5 3 . 4 . 3 2 . 0 . .'),
      bass: seqStr('0 . . 3 . . 2 . 4 . . 3 . . 5 . 0 . . 3 . . 2 . 4 . . 0 . . . .')
    },
    /* ガチャ: わくわくする短いフレーズ */
    gacha: {
      bpm: 118, root: 65, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 7, 9, 12, 14, 16], hat: 1, gain: 0.40,
      melody: seqStr('0 2 4 5 4 2 4 7 5 4 2 4 1 2 0 . 4 5 7 9 7 5 7 9 5 4 2 4 5 4 2 .'),
      bass: seqStr('0 . 4 . 3 . 4 . 0 . 4 . 3 . 5 . 0 . 4 . 3 . 4 . 5 . 3 . 4 . 2 .')
    },
    /* ミッション: 落ち着いた達成感のある和音 */
    mission: {
      bpm: 92, root: 63, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 7, 9, 11, 12, 14], hat: 0, gain: 0.36,
      melody: seqStr('2 . 4 . 5 4 2 . 0 . 2 4 5 . 4 . 2 4 5 7 . 5 4 2 . 0 . 2 . . .'),
      bass: seqStr('0 . . . 4 . . . 5 . . . 2 . . . 0 . . . 4 . . . 5 . . 2 0 . . .')
    },
    /* 記録（統計）: しっとり振り返る */
    record: {
      bpm: 80, root: 57, wave: 'sine', bassWave: 'sine',
      scale: [0, 2, 3, 5, 7, 8, 10, 12], hat: 0, gain: 0.33,
      melody: seqStr('0 . . 2 . . 3 . . 4 . 3 . 2 . . 0 . 2 . 3 . 2 . 0 . . 5 . . . .'),
      bass: seqStr('0 . . . . 5 . . . 3 . . . 5 . . 0 . . . 5 . . . 3 . . 2 . . . .')
    },
    /* 設定: 静かで機械的なクリック感 */
    settings: {
      bpm: 88, root: 61, wave: 'square', bassWave: 'sine',
      scale: [0, 2, 4, 5, 7, 9, 11, 12], hat: 1, gain: 0.32,
      melody: seqStr('4 . 4 . 7 . . 4 2 . 2 . 5 . . 2 4 . 4 . 7 . 9 . 7 . . 4 2 . . .'),
      bass: seqStr('0 . 0 . 5 . 5 . 0 . 0 . 3 . 3 . 0 . 0 . 5 . 5 . 3 . 3 . 0 . . .')
    },
    /* 遊び方: やさしい説明口調 */
    help: {
      bpm: 96, root: 64, wave: 'sine', bassWave: 'triangle',
      scale: [0, 2, 4, 7, 9, 12, 14, 16], hat: 0, gain: 0.34,
      melody: seqStr('0 2 . 4 . 2 0 . . 4 5 . 4 2 . . 0 2 . 4 . 7 9 . 7 . 4 . 2 . . .'),
      bass: seqStr('0 . . . 0 . . . 3 . . . 3 . . . 0 . . . 4 . . . 2 . . . 0 . . .')
    },
    /* コレクション: きらきらしたお店の曲 */
    collection: {
      bpm: 86, root: 63, wave: 'sine', bassWave: 'sine',
      scale: [0, 2, 4, 7, 9, 11, 12, 14], hat: 0, gain: 0.34,
      melody: seqStr('0 . 4 . 2 . 5 4 . 2 . 0 . 3 . . 4 . 7 . 5 . 9 7 . 5 . 4 . . .'),
      bass: seqStr('0 . . . 3 . . . 5 . . . 3 . . . 0 . . . 4 . . . 5 . . . 0 . . .')
    },
    /* デイリーチャレンジ: 1日1問の軽快な曲 */
    daily: {
      bpm: 112, root: 62, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 6, 7, 9, 11, 12], hat: 1, gain: 0.38,
      melody: seqStr('0 2 4 2 5 . 4 2 7 . 5 4 2 . 0 . 4 . 5 7 5 . 4 2 0 . 2 4 . 2 . .'),
      bass: seqStr('0 . 2 . 4 . 2 . 5 . 4 . 2 . 0 . 0 . 2 . 4 . 5 . 2 . 4 . 0 . . .')
    },
    /* トーナメント: 開催の高揚 */
    tournament: {
      bpm: 140, root: 57, wave: 'square', bassWave: 'triangle',
      scale: [0, 2, 3, 5, 7, 9, 10, 12], hat: 2, gain: 0.43,
      melody: seqStr('4 4 5 4 2 . 4 5 7 7 5 4 2 . 0 . 5 5 7 5 4 . 5 7 9 9 7 5 4 . 2 .'),
      bass: seqStr('0 0 3 0 5 5 3 0 0 0 3 0 4 4 5 2 0 0 3 0 5 5 3 0 4 4 2 2 0 0 3 0')
    },
    /* オンライン待機: 通信の合間のループ */
    onlineWait: {
      bpm: 102, root: 59, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 5, 7, 9, 11, 12], hat: 1, gain: 0.36,
      melody: seqStr('0 . . 4 . . 2 . 0 . . 5 . . 4 . 0 . . 4 . . 7 . 5 . . 4 . . .'),
      bass: seqStr('0 . 0 . . 4 . . 0 . 0 . . 2 . . 0 . 0 . . 4 . . 5 . 5 . . 0 . .')
    },
    /* ソロ・タイムアタック: 定番のプレイ曲 */
    game: {
      bpm: 116, root: 57, wave: 'triangle', bassWave: 'triangle',
      scale: [0, 2, 3, 5, 7, 8, 10, 12], hat: 2, gain: 0.46,
      melody: seqStr('0 . 2 4 . 4 2 . 0 . 2 3 4 . 2 . 0 . 2 4 . 7 4 2 . 3 . 2 0 . . .'),
      bass: seqStr('0 . 0 . 5 . 0 . 3 . 3 . 4 . 4 . 0 . 0 . 5 . 0 . 3 . 4 . 4 . . .'),
      arpEvery: 4
    },
    /* CPU・オンライン対戦: たたみかける曲 */
    versus: {
      bpm: 134, root: 55, wave: 'square', bassWave: 'triangle',
      scale: [0, 2, 3, 5, 7, 8, 11, 12], hat: 2, gain: 0.45,
      melody: seqStr('4 . 4 3 2 . 3 4 5 . 5 4 3 2 3 . 7 . 7 5 4 . 3 2 4 . 5 4 2 . . .'),
      bass: seqStr('0 0 . 0 0 . 0 . 3 3 . 3 4 . 4 4 0 0 . 0 0 . 0 . 3 3 . 4 2 . 0 .'),
      arpEvery: 4
    },
    /* 強いCPU: 速くて攻める */
    strongCpu: {
      bpm: 146, root: 53, wave: 'sawtooth', bassWave: 'triangle',
      scale: [0, 1, 3, 5, 6, 8, 10, 12], hat: 2, gain: 0.42,
      melody: seqStr('7 6 5 . 5 3 5 6 7 . 6 5 3 2 3 . 5 3 2 . 3 5 6 5 3 . 2 1 0 . . .'),
      bass: seqStr('0 . 0 0 . 0 1 . 0 . 0 0 3 . 2 1 0 . 0 0 . 0 1 . 3 . 2 . 0 . . .')
    },
    /* ボス・鬼: 重くて不穏 */
    boss: {
      bpm: 100, root: 48, wave: 'sawtooth', bassWave: 'sawtooth',
      scale: [0, 1, 3, 5, 6, 8, 10, 12], hat: 1, gain: 0.50,
      melody: seqStr('0 . . 1 0 . 3 . 2 . . 1 0 . 6 . 0 . . 1 0 . 3 . 2 . 4 . 3 . . .'),
      bass: seqStr('0 . 0 . 0 . 1 . 0 . 0 . 6 . 5 . 0 . 0 . 0 . 1 . 6 . 5 . 0 . . .')
    },
    /* ピンチ: 追い詰められて速い */
    pinch: {
      bpm: 158, root: 59, wave: 'square', bassWave: 'triangle',
      scale: [0, 1, 3, 5, 7, 8, 10, 12], hat: 2, gain: 0.46,
      melody: seqStr('7 7 . 6 7 . 5 6 7 7 . 6 5 3 5 . 7 6 7 . 6 7 5 . 3 2 3 . 5 . . .'),
      bass: seqStr('0 0 0 . 0 0 1 . 0 0 0 . 3 3 2 2 0 0 0 . 0 0 1 . 3 3 2 2 0 . . .')
    },
    /* カオス: 変な音階で不規則 */
    chaos: {
      bpm: 160, root: 54, wave: 'square', bassWave: 'sawtooth',
      scale: [0, 1, 3, 4, 6, 8, 10, 11], hat: 2, gain: 0.42,
      melody: seqStr('7 . 6 7 3 . 4 3 7 8 7 4 3 . 1 . 6 7 . 4 3 1 . 6 7 . 3 1 . 0 . .'),
      bass: seqStr('0 0 1 0 0 3 0 1 0 0 1 0 4 4 1 0 0 0 1 0 0 3 0 1 4 4 1 0 0 . . .')
    },
    /* ワンブロック: 反復する軽い曲 */
    oneblock: {
      bpm: 126, root: 60, wave: 'triangle', bassWave: 'triangle',
      scale: [0, 2, 4, 7, 9, 11, 12, 14], hat: 1, gain: 0.40,
      melody: seqStr('0 4 2 4 7 . 4 2 0 4 5 4 2 . 0 . 4 2 4 7 9 . 7 4 2 . 4 . 2 . .'),
      bass: seqStr('0 . 0 . 4 . 4 . 2 . 2 . 5 . 3 . 0 . 0 . 4 . 4 . 2 . 5 . 3 . . .')
    },
    /* タイムアタック: 秒針のような速い曲（ソロの曲とは別） */
    time: {
      bpm: 148, root: 61, wave: 'square', bassWave: 'triangle',
      scale: [0, 2, 3, 5, 7, 8, 10, 12], hat: 2, gain: 0.44,
      melody: seqStr('0 0 0 5 0 0 5 0 0 0 0 7 0 0 5 0 3 3 3 7 3 3 7 3 3 3 3 5 3 3 0 0'),
      bass: seqStr('0 0 0 0 0 0 0 0 3 3 3 3 3 3 3 3 0 0 0 0 5 5 5 5 3 3 3 3 0 0 0 0'),
      arpEvery: 2
    },
    /* ルーレット: 回転する短いループ */
    roulette: {
      bpm: 168, root: 61, wave: 'square', bassWave: 'triangle',
      scale: [0, 2, 4, 5, 7, 9, 11, 12], hat: 2, gain: 0.42,
      melody: seqStr('0 2 4 6 7 6 4 2 0 2 4 6 7 6 4 2 1 3 5 7 8 7 5 3 1 3 5 7 8 7 5 3'),
      bass: seqStr('0 0 0 0 4 4 4 4 2 2 2 2 5 5 5 5 0 0 0 0 4 4 4 4 2 2 2 2 5 5 5 5')
    },
    /* VS演出: 短く派手に */
    versusIntro: {
      bpm: 152, root: 55, wave: 'sawtooth', bassWave: 'square',
      scale: [0, 1, 3, 5, 7, 8, 10, 12], hat: 2, gain: 0.40,
      melody: seqStr('0 0 7 0 5 0 3 0 7 7 5 3 2 0 . . 0 0 7 0 5 0 3 0 8 7 5 3 2 0 . .'),
      bass: seqStr('0 0 0 0 5 5 5 5 3 3 3 3 2 2 1 1 0 0 0 0 5 5 5 5 3 3 2 2 1 1 0 0')
    },
    /* 最初の読み込み中 */
    lobby: {
      bpm: 98, root: 60, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 7, 9, 12, 14, 16], hat: 0, gain: 0.36,
      melody: seqStr('0 . 2 . 4 . 2 . 3 . 2 . 1 . 2 . 0 . . 4 . . 2 . . 0 . . 2 . . .'),
      bass: seqStr('0 . . . 3 . . . 4 . . . 3 . . . 0 . . . 3 . . . 4 . . . 0 . . .')
    }
  };

  /* ------------------------------------------------------------------ */
  /* コレクションのBGM 25曲（data.js の BGMS 全25種）                    */
  /* ------------------------------------------------------------------ */
  /* 1曲ずつテンポ・音階・波形・メロディ・ベースが別物。
     装備／試聴すると「その曲」がそのまま鳴る。 */
  var BGM_PACKS = {
    bgm_pop: {
      bpm: 128, root: 60, wave: 'triangle', bassWave: 'square', hat: 2, gain: 0.44,
      scale: [0, 2, 4, 7, 9, 12, 14, 16],
      melody: seqStr('4 . 4 7 . 4 2 . 0 . 2 4 7 . 4 . 5 . 5 9 . 7 4 . 2 . 4 7 9 . 7 .'),
      bass: seqStr('0 . . 0 3 . . 3 4 . . 4 2 . . 2 0 . . 0 5 . . 5 4 . . 4 2 . . 2')
    },
    bgm_cafe: {
      bpm: 92, root: 57, wave: 'sine', bassWave: 'sine', hat: 0, gain: 0.34,
      scale: [0, 2, 3, 5, 7, 9, 10, 12],
      melody: seqStr('2 . . 4 . 3 . . 5 . 4 . . 2 . . 3 . . 5 . 4 . . 7 . 5 . 3 . . .'),
      bass: seqStr('0 . . . 3 . . . 5 . . . 2 . . . 0 . . . 4 . . . 3 . . . 0 . . .')
    },
    bgm_rock: {
      bpm: 150, root: 52, wave: 'sawtooth', bassWave: 'sawtooth', hat: 2, gain: 0.46,
      scale: [0, 3, 5, 7, 10, 12, 14, 15],
      melody: seqStr('0 0 3 0 5 . 3 0 7 . 5 3 0 0 3 0 0 0 3 0 5 . 7 5 3 . 0 . . . . .'),
      bass: seqStr('0 0 0 0 3 3 3 3 5 5 5 5 3 3 3 3 0 0 0 0 3 3 3 3 7 7 5 5 0 0 0 0')
    },
    bgm_chiptune: {
      bpm: 140, root: 64, wave: 'square', bassWave: 'square', hat: 1, gain: 0.40,
      scale: [0, 2, 4, 7, 9, 12, 14, 16],
      melody: seqStr('0 4 7 4 2 4 7 4 0 4 7 4 5 9 5 4 1 5 8 5 3 5 8 5 1 5 8 5 4 7 4 2'),
      bass: seqStr('0 . 0 . 4 . 4 . 2 . 2 . 5 . 5 . 0 . 0 . 4 . 4 . 2 . 5 . 4 . 2 .')
    },
    bgm_jazz: {
      bpm: 110, root: 55, wave: 'triangle', bassWave: 'sine', hat: 1, gain: 0.36,
      scale: [0, 3, 5, 6, 7, 10, 12, 14],
      melody: seqStr('0 . 5 . 3 5 . 6 7 . 5 3 . 0 . . 2 . 5 . 6 5 3 . 7 . 6 5 . 3 . .'),
      bass: seqStr('0 . . 5 . . 3 . . 6 . . 5 . . . 0 . . 5 . . 3 . . 6 . . 2 0 . .')
    },
    bgm_japanese: {
      bpm: 100, root: 62, wave: 'sine', bassWave: 'triangle', hat: 0, gain: 0.34,
      scale: [0, 1, 5, 7, 8, 10, 12, 13],
      melody: seqStr('0 . 2 . 3 . 5 . 3 . 2 . 0 . . . 5 . 3 . 2 . 0 . 2 . 3 . 5 . . .'),
      bass: seqStr('0 . . . 0 . . . 3 . . . 5 . . . 0 . . . 0 . . . 3 . . . 0 . . .')
    },
    bgm_synth: {
      bpm: 118, root: 50, wave: 'sawtooth', bassWave: 'square', hat: 2, gain: 0.42,
      scale: [0, 3, 5, 7, 10, 12, 15, 17],
      melody: seqStr('0 . . 3 . . 5 . 7 . . 5 . 3 . . 0 . . 3 . 5 . 7 10 . 7 . 5 . . .'),
      bass: seqStr('0 . 0 . 0 . 3 . 5 . 5 . 3 . 3 . 0 . 0 . 0 . 3 . 7 . 5 . 3 . . .')
    },
    bgm_piano: {
      bpm: 84, root: 60, wave: 'sine', bassWave: 'sine', hat: 0, gain: 0.32,
      scale: [0, 2, 4, 5, 7, 9, 11, 12],
      melody: seqStr('0 . 4 . 7 . 4 . 2 . 5 . 4 . 2 . 0 . 4 . 5 . 4 . 2 . 0 . . . . .'),
      bass: seqStr('0 . . . 0 . . . 5 . . . 5 . . . 3 . . . 3 . . . 4 . . . 0 . . .')
    },
    bgm_dance: {
      bpm: 132, root: 58, wave: 'square', bassWave: 'sawtooth', hat: 2, gain: 0.44,
      scale: [0, 2, 3, 5, 7, 8, 10, 12],
      melody: seqStr('0 . 0 4 . 0 7 . 0 . 0 4 . 0 5 . 0 . 0 4 . 0 8 . 7 . 5 4 0 . . .'),
      bass: seqStr('0 0 . 0 0 0 . 0 4 4 . 4 4 4 . 4 2 2 . 2 2 2 . 2 5 5 . 5 0 0 . 0'),
      arpEvery: 2
    },
    bgm_boss: {
      bpm: 160, root: 48, wave: 'sawtooth', bassWave: 'sawtooth', hat: 2, gain: 0.50,
      scale: [0, 1, 3, 5, 6, 8, 10, 12],
      melody: seqStr('0 0 1 0 3 . 1 0 6 . 3 1 0 0 1 0 0 0 1 0 3 . 5 3 1 . 0 . . . . .'),
      bass: seqStr('0 0 0 0 0 0 1 0 0 0 0 0 6 6 5 5 0 0 0 0 0 0 1 0 6 6 5 5 0 0 0 0')
    },
    bgm_festival: {
      bpm: 138, root: 60, wave: 'square', bassWave: 'triangle', hat: 2, gain: 0.42,
      scale: [0, 2, 3, 5, 7, 8, 10, 12],
      melody: seqStr('4 5 7 . 5 4 2 . 4 5 7 9 . 7 5 . 4 5 7 . 9 7 5 4 2 . 4 . 2 . . .'),
      bass: seqStr('0 . 0 . 3 . 3 . 0 . 0 . 5 . 5 . 0 . 0 . 3 . 3 . 5 . 4 . 0 . . .')
    },
    bgm_gacha_orchestra: {
      bpm: 96, root: 53, wave: 'triangle', bassWave: 'triangle', hat: 1, gain: 0.40,
      scale: [0, 2, 3, 5, 7, 8, 10, 12],
      melody: seqStr('0 . 2 . 4 5 . 4 7 . 5 4 2 . 0 . 5 . 4 . 5 7 . 9 7 . 5 4 . 2 . .'),
      bass: seqStr('0 . . . 5 . . . 3 . . . 5 . . . 0 . . . 4 . . . 3 . . . 0 . . .')
    },
    bgm_pico_cute: {
      bpm: 152, root: 67, wave: 'square', bassWave: 'triangle', hat: 1, gain: 0.38,
      scale: [0, 2, 4, 7, 9, 12, 14, 16],
      melody: seqStr('0 2 0 2 7 . 4 2 0 2 0 2 9 . 7 4 0 4 0 4 9 . 7 4 2 . 0 . 2 . . .'),
      bass: seqStr('0 . 0 . 4 . 4 . 2 . 2 . 5 . 5 . 0 . 0 . 4 . 4 . 2 . 5 . 0 . . .')
    },
    bgm_cyber_punk: {
      bpm: 126, root: 45, wave: 'sawtooth', bassWave: 'square', hat: 2, gain: 0.46,
      scale: [0, 1, 3, 5, 6, 8, 10, 12],
      melody: seqStr('0 . 0 3 . 0 6 . 0 . 0 3 . 0 5 . 0 . 0 3 . 0 8 . 6 . 5 3 0 . . .'),
      bass: seqStr('0 0 . 0 0 0 . 0 3 3 . 3 3 3 . 3 0 0 . 0 0 0 . 0 6 6 . 6 0 0 . 0')
    },
    bgm_lofi_chill: {
      bpm: 82, root: 57, wave: 'sine', bassWave: 'sine', hat: 0, gain: 0.30,
      scale: [0, 2, 3, 5, 7, 9, 10, 12],
      melody: seqStr('0 . . 3 . . 2 . . 5 . . 3 . . . 0 . . 3 . 2 . . 4 . 3 . 2 . . .'),
      bass: seqStr('0 . . . . 0 . . . 5 . . . 3 . . 0 . . . . 0 . . . 4 . . 0 . . .')
    },
    bgm_edm_rave: {
      bpm: 136, root: 59, wave: 'sawtooth', bassWave: 'square', hat: 2, gain: 0.46,
      scale: [0, 2, 3, 5, 7, 8, 10, 12],
      melody: seqStr('7 . 7 7 . 5 . 7 4 . 4 4 . 2 . 4 7 . 7 7 . 5 . 4 2 . 2 2 . 0 . .'),
      bass: seqStr('0 0 . 0 0 0 . 0 0 0 . 0 3 3 . 3 0 0 . 0 0 0 . 0 5 5 . 5 0 0 . 0'),
      arpEvery: 2
    },
    bgm_ambient_room: {
      bpm: 70, root: 55, wave: 'sine', bassWave: 'sine', hat: 0, gain: 0.26,
      scale: [0, 2, 4, 7, 9, 11, 12, 14],
      melody: seqStr('0 . . . . . . . 4 . . . . . . . 2 . . . . . . . 0 . . . . . . .'),
      bass: seqStr('0 . . . . . . . . . . . . . . . 3 . . . . . . . . . . . 0 . . .')
    },
    bgm_battle_cry: {
      bpm: 154, root: 52, wave: 'square', bassWave: 'sawtooth', hat: 2, gain: 0.46,
      scale: [0, 2, 3, 5, 7, 8, 10, 12],
      melody: seqStr('0 0 5 0 7 . 5 3 0 0 5 0 8 . 7 5 0 0 5 0 7 . 8 10 7 . 5 . 3 . . .'),
      bass: seqStr('0 0 0 . 0 0 0 . 5 5 5 . 5 5 5 . 0 0 0 . 0 0 0 . 7 7 5 5 0 0 . .')
    },
    bgm_metal_drive: {
      bpm: 168, root: 50, wave: 'sawtooth', bassWave: 'sawtooth', hat: 2, gain: 0.48,
      scale: [0, 1, 3, 5, 6, 8, 10, 12],
      melody: seqStr('0 0 3 0 0 0 3 0 5 . 3 0 0 0 1 0 0 0 3 0 0 0 3 0 6 . 5 3 0 0 0 0'),
      bass: seqStr('0 0 0 0 3 3 3 3 0 0 0 0 3 3 3 3 0 0 0 0 5 5 5 5 3 3 1 1 0 0 0 0')
    },
    bgm_funk_groove: {
      bpm: 106, root: 54, wave: 'triangle', bassWave: 'square', hat: 1, gain: 0.40,
      scale: [0, 2, 3, 5, 7, 9, 10, 12],
      melody: seqStr('0 . 3 . 5 3 . 0 . 2 . 5 . 3 2 . 0 . 3 . 5 3 . 7 . 5 . 3 . 0 . .'),
      bass: seqStr('0 . 0 3 . 0 . 5 0 . 0 3 . 2 . 0 0 . 0 3 . 0 . 7 0 . 5 3 . 0 . .')
    },
    bgm_tropical: {
      bpm: 116, root: 62, wave: 'triangle', bassWave: 'sine', hat: 1, gain: 0.40,
      scale: [0, 2, 4, 7, 9, 12, 14, 16],
      melody: seqStr('0 4 7 . 4 2 . 4 0 4 7 . 9 7 . 4 2 . 4 7 . 5 4 . 2 . 0 . 4 . . .'),
      bass: seqStr('0 . 4 . 0 . 4 . 2 . 5 . 2 . 5 . 0 . 4 . 0 . 4 . 3 . 5 . 0 . . .')
    },
    bgm_hiphop_beat: {
      bpm: 88, root: 46, wave: 'sawtooth', bassWave: 'sine', hat: 2, gain: 0.44,
      scale: [0, 2, 3, 5, 6, 8, 10, 12],
      melody: seqStr('0 . . . 3 . . . 0 . . 5 . . . . 0 . . . 3 . . . 6 . . . 0 . . .'),
      bass: seqStr('0 . . 0 . . 0 . . 3 . . 3 . . . 0 . . 0 . . 0 . . 5 . . 0 . . .')
    },
    bgm_sakura_mai: {
      bpm: 98, root: 63, wave: 'sine', bassWave: 'triangle', hat: 0, gain: 0.33,
      scale: [0, 2, 3, 5, 7, 8, 10, 12],
      melody: seqStr('0 2 . 3 . 5 . 3 2 . 0 . . 5 . . 3 . 2 . 0 . 2 3 . 5 . 3 . 0 . . .'),
      bass: seqStr('0 . . . 3 . . . 5 . . . 3 . . . 0 . . . 3 . . . 5 . . . 0 . . .')
    },
    bgm_space_float: {
      bpm: 66, root: 51, wave: 'sine', bassWave: 'sine', hat: 0, gain: 0.28,
      scale: [0, 2, 4, 7, 9, 11, 12, 14],
      melody: seqStr('0 . . . . 4 . . . . . 7 . . . . 5 . . . . . . . 0 . . . . . . .'),
      bass: seqStr('0 . . . . . . . . . . . . . . . 3 . . . . . . . . . . . . . . .')
    },
    bgm_gold_fanfare: {
      bpm: 120, root: 60, wave: 'triangle', bassWave: 'triangle', hat: 2, gain: 0.44,
      scale: [0, 2, 4, 7, 9, 12, 14, 16],
      melody: seqStr('0 4 7 12 . 7 4 . 5 9 12 16 . 12 9 . 0 4 7 12 16 . 12 7 4 . 0 . . . . .'),
      bass: seqStr('0 . 0 . 5 . 5 . 3 . 3 . 4 . 4 . 0 . 0 . 5 . 5 . 3 . 4 . 0 . . .')
    }
  };

  function sceneConfig(name) {
    if (SCENES[name]) return SCENES[name];
    if (BGM_PACKS[name]) return BGM_PACKS[name];
    return SCENES.lobby;
  }
  function isPackSong(name) { return !!BGM_PACKS[name]; }
  function bgmLoopLen(cfg) { return (cfg && cfg.melody && cfg.melody.length) || 16; }

  function midiToFreq(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  function bgmNote(t, freq, dur, wave, gain, lowpassFreq) {
    voice({
      t: t, dur: dur, dest: bgmGain, peak: gain, attack: 0.01,
      osc: { type: wave, freq: freq },
      filter: lowpassFreq ? { type: 'lowpass', freq: lowpassFreq } : null
    });
  }

  function bgmHat(t, gain) {
    voice({
      t: t, dur: 0.035, dest: bgmGain, peak: gain, immediate: true, stopPad: 0.025,
      noise: {},
      filter: { type: 'highpass', freq: 7000 }
    });
  }

  function scheduleStep(step, t) {
    var cfg = sceneConfig(currentScene);
    var packSong = isPackSong(currentScene);
    var ch = bgmCharacter(previewBgmPack || bgmPack);
    var len = bgmLoopLen(cfg);
    var i = step % len;
    /* 画面別BGMのときだけ、装備中パックのテンポ感と移調を少し借りる。
       旋律・音階・波形は曲ごとに固定なので、パックを装備しても
       画面ごとの曲の違いは消えない（試聴中・パック曲再生中は完全にその曲）。 */
    var tempoMul = packSong ? 1 : (ch.tempo || 1);
    var tr = packSong ? 0 : (ch.transpose || 0);
    var stepDur = 60 / ((cfg.bpm || 100) * tempoMul) / 4; // 16分音符
    var wave = cfg.wave;
    var bassWave = cfg.bassWave;

    var deg = cfg.melody[i];
    if (deg >= 0) {
      var semi = cfg.scale[Math.min(deg, cfg.scale.length - 1)];
      bgmNote(t, midiToFreq(cfg.root + 12 + semi + tr),
        stepDur * 1.8, wave, 0.16, wave === 'sawtooth' ? 2400 : 5200);
    }
    var bdeg = cfg.bass[i];
    if (bdeg >= 0) {
      var bsemi = cfg.scale[Math.min(bdeg, cfg.scale.length - 1)];
      bgmNote(t, midiToFreq(cfg.root - 12 + bsemi + tr),
        stepDur * 2.2, bassWave, 0.20, 900);
    }
    /* ダンス／EDM系は16分のアルペジオを重ねて、画面ごとの差を強くする */
    if (cfg.arpEvery && i % cfg.arpEvery === 0) {
      var arpDeg = cfg.melody[(i + 2) % len];
      var ad = arpDeg >= 0 ? arpDeg : (cfg.melody[i] >= 0 ? cfg.melody[i] : 0);
      bgmNote(t, midiToFreq(cfg.root + 24 + cfg.scale[Math.min(ad, cfg.scale.length - 1)] + tr),
        stepDur * 0.9, 'square', 0.06, 7000);
    }
    if (cfg.hat === 2 && i % 2 === 0) bgmHat(t, 0.05);
    else if (cfg.hat === 1 && i % 4 === 2) bgmHat(t, 0.04);
    if ((cfg.hat >= 1) && (i === 4 || i === 12 || i === 20 || i === 28)) {
      // 軽いスネア代わり（短いノイズ、持続させない）
      voice({
        t: t, dur: 0.07, dest: bgmGain, peak: 0.07, immediate: true, stopPad: 0.03,
        noise: {},
        filter: { type: 'bandpass', freq: 1800, q: 0.8 }
      });
    }
    return stepDur;
  }

  function sequencerTick() {
    if (!ctx || !currentScene) return;
    /* 非表示タブではスケジュールしない。次回時刻を現在へ寄せておき、
       復帰時に過去のステップを一気に大量生成（音バースト）しない。 */
    if (typeof document !== 'undefined' && document.hidden) {
      bgmNextTime = Math.max(bgmNextTime, ctx.currentTime + 0.06);
      return;
    }
    if (bgmNextTime < ctx.currentTime - 0.25) bgmNextTime = ctx.currentTime + 0.03;
    var ahead = 0.12;
    var guard = 0;
    while (bgmNextTime < ctx.currentTime + ahead && guard++ < 64) {
      if (bgmStep === 0 && pendingScene) {
        currentScene = pendingScene;
        pendingScene = null;
        rampBgmGain();
      }
      var cfgNow = sceneConfig(currentScene);
      var len = bgmLoopLen(cfgNow);
      if (bgmStep >= len) bgmStep = 0;
      var dur = scheduleStep(bgmStep, bgmNextTime);
      bgmNextTime += dur;
      bgmStep = (bgmStep + 1) % len;
    }
  }

  function rampBgmGain() {
    if (!bgmGain) return;
    var cfg = sceneConfig(currentScene);
    bgmGain.gain.setTargetAtTime(cfg.gain, now(), 0.12);
  }

  var resumeRetry = 0;
  function startSequencer() {
    if (!ctx || bgmTimer || !currentScene) return;
    /* suspended のまま曲を組み立てると無音のまま進んでしまうので、
       resume が終わってから開始する（最大2回まで再試行）。 */
    if (ctx.state === 'suspended' && ctx.resume) {
      if (resumeRetry >= 2) return;
      resumeRetry++;
      try {
        ctx.resume().then(function () {
          resumeRetry = 0;
          if (!bgmTimer && bgmEnabled && currentScene) startSequencer();
        }, function () {});
      } catch (e) { /* noop */ }
      return;
    }
    resumeRetry = 0;
    bgmStep = 0;
    bgmNextTime = ctx.currentTime + 0.06;
    rampBgmGain();
    sequencerTick();
    bgmTimer = setInterval(sequencerTick, 40);
  }

  function stopSequencer() {
    if (bgmTimer) {
      clearInterval(bgmTimer);
      bgmTimer = null;
    }
    if (bgmGain) bgmGain.gain.setTargetAtTime(0.0001, now(), 0.05);
  }

  /*
   * playBgm(scene): scene = lobby/game/versus/strongCpu/boss/pinch/gacha
   * 再生中でも待たずにその場で切り替える（短いフェード付き）。init 前でも場面を覚えておく。
   */
  function playBgm(scene) {
    previewBgmPack = null;
    var name = (SCENES[scene] || BGM_PACKS[scene]) ? scene : 'lobby';
    if (!ctx) {
      currentScene = name;
      return;
    }
    ensure();
    if (!bgmEnabled) {
      currentScene = name;
      return;
    }
    if (bgmTimer && currentScene !== name) {
      /* 小節頭まで待たず、その場で切り替える（画面遷移に即追従） */
      currentScene = name;
      pendingScene = null;
      bgmStep = 0;
      bgmNextTime = ctx.currentTime + 0.03;
      if (bgmGain) {
        var cfgNow = sceneConfig(name);
        var tNow = ctx.currentTime;
        bgmGain.gain.cancelScheduledValues(tNow);
        bgmGain.gain.setValueAtTime(Math.max(bgmGain.gain.value, 0.0001), tNow);
        bgmGain.gain.linearRampToValueAtTime(Math.max(cfgNow.gain * 0.25, 0.0001), tNow + 0.04);
        bgmGain.gain.setTargetAtTime(cfgNow.gain, tNow + 0.04, 0.07);
      }
      sequencerTick();
    } else {
      currentScene = name;
      pendingScene = null;
      rampBgmGain();
      startSequencer();
    }
  }

  function stopBgm() {
    currentScene = null;
    pendingScene = null;
    previewBgmPack = null;
    stopSequencer();
  }

  function currentBgmScene() { return pendingScene || currentScene; }

  /* タブ復帰時: 次回時刻を現在へリセットしてから再開する（バースト防止）。
     ポーズ中は stopBgm で currentScene が null になっているので割り込まない。 */
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', function () {
      if (!ctx || document.hidden) return;
      bgmNextTime = ctx.currentTime + 0.06;
      if (bgmEnabled && currentScene) {
        if (ctx.state === 'suspended' && ctx.resume) {
          try { ctx.resume(); } catch (e) { /* noop */ }
        }
        if (bgmTimer) sequencerTick();
        else startSequencer();
      }
    });
  }

  /* BGMパック試聴（装備は変えない）。
     そのパックの「曲そのもの」へ即座に切り替えるので、押した瞬間に
     別の曲が鳴り始める（画面別BGMの上に味付けするだけ、にはしない）。 */
  function previewBgm(id) {
    previewBgmPack = id || 'default';
    var song = BGM_PACKS[previewBgmPack] ? previewBgmPack : null;
    if (!ctx) {
      if (song) currentScene = song;
      else if (!currentScene) currentScene = 'lobby';
      return;
    }
    ensure();
    if (song) {
      currentScene = song;
      pendingScene = null;
      if (bgmEnabled) {
        bgmStep = 0;
        bgmNextTime = ctx.currentTime + 0.03;
        rampBgmGain();
        if (bgmTimer) restartBgmNow(); else startSequencer();
      }
      return;
    }
    if (!currentScene) currentScene = 'lobby';
    if (bgmEnabled) {
      rampBgmGain();
      if (bgmTimer) restartBgmNow(); else startSequencer();
    }
  }

  /* ------------------------------------------------------------------ */

  global.BB_AUDIO = {
    init: init,
    resume: resumeAudio,
    resumeAudio: resumeAudio,
    isBgmPlaying: isBgmPlaying,
    setVolume: setVolume,
    getVolume: getVolume,
    setSfxVolume: setSfxVolume,
    getSfxVolume: getSfxVolume,
    setBgmVolume: setBgmVolume,
    getBgmVolume: getBgmVolume,
    setBgmEnabled: setBgmEnabled,
    isBgmEnabled: isBgmEnabled,
    /* 曲の定義（テスト・確認用） */
    songTable: function () {
      var out = { scenes: {}, packs: {} };
      Object.keys(SCENES).forEach(function (k) { out.scenes[k] = { bpm: SCENES[k].bpm, melody: SCENES[k].melody.slice() }; });
      Object.keys(BGM_PACKS).forEach(function (k) { out.packs[k] = { bpm: BGM_PACKS[k].bpm, melody: BGM_PACKS[k].melody.slice(), wave: BGM_PACKS[k].wave }; });
      return out;
    },
    sfxPackTable: function () {
      var out = {};
      Object.keys(SFX_PACKS).forEach(function (k) {
        var v = SFX_PACKS[k];
        out[k] = { pitch: v.pitch, wave: v.wave, decay: v.decay, durMul: v.durMul, bright: v.bright, gain: v.gain, noise: v.noise, nFreq: v.nFreq, q: v.q };
      });
      return out;
    },
    setSfxEnabled: setSfxEnabled,
    setSfxPack: setSfxPack,
    getSfxPack: getSfxPack,
    setBgmPack: setBgmPack,
    getBgmPack: getBgmPack,
    previewSfx: previewSfx,
    previewBgm: previewBgm,
    grab: grab,
    place: place,
    clear: clear,
    allClear: allClear,
    newTray: newTray,
    dryFire: dryFire,
    gachaStar: gachaStar,
    gachaBuild: gachaBuild,
    gachaBurst: gachaBurst,
    gachaCardFlip: gachaCardFlip,
    gachaImpact: gachaImpact,
    gachaCrack: gachaCrack,
    gachaPromote: gachaPromote,
    gachaShine: gachaShine,
    buy: buy,
    error: error,
    uiTap: uiTap,
    uiNav: uiNav,
    uiConfirm: uiConfirm,
    uiBack: uiBack,
    uiToggle: uiToggle,
    verdictWin: verdictWin,
    verdictLose: verdictLose,
    verdictDraw: verdictDraw,
    rainbowCharge: rainbowCharge,
    rainbowAccel: rainbowAccel,
    rainbowBurst: rainbowBurst,
    rainbowFanfare: rainbowFanfare,
    prismSparkle: prismSparkle,
    comboCut: comboCut,
    gimmickBreak: gimmickBreak,
    bombTick: bombTick,
    comboUp: comboUp,
    countTick: countTick,
    reviveAsk: reviveAsk,
    expGauge: expGauge,
    uiSwoosh: uiSwoosh,
    claim: claim,
    claimAll: claimAll,
    rematchEnd: rematchEnd,
    coinGain: coinGain,
    coinInsert: coinInsert,
    recordNew: recordNew,
    vsStart: vsStart,
    vsClash: vsClash,
    winJingle: winJingle,
    loseSting: loseSting,
    chaosOpen: chaosOpen,
    chaosHit: chaosHit,
    chaosSting: chaosSting,
    chaosBurst: chaosBurst,
    urKakuteiCharge: urKakuteiCharge,
    urKakuteiBurst: urKakuteiBurst,
    urKakuteiReveal: urKakuteiReveal,
    urKakuteiFinale: urKakuteiFinale,
    rouletteTick: rouletteTick,
    rouletteLand: rouletteLand,
    playBgm: playBgm,
    stopBgm: stopBgm,
    currentScene: currentBgmScene,
    setVibrationEnabled: setVibrationEnabled,
    vibrate: vibrate
  };
})(typeof window !== 'undefined' ? window : globalThis);
