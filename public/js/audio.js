/*
 * audio.js — ブロックブラスト 超絶進化版 / WebAudio合成SFX・BGM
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
  var resumeHooked = false;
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

  // SFXパックの性格: pitch（高さ倍率）, bright（ノイズの明るさ）, decay（長さ倍率）, wave
  function sfxCharacter(id) {
    var s = String(id || 'default').toLowerCase();
    var h = hashId(s);
    var ch = {
      pitch: 0.85 + h * 0.4,
      bright: 0.8 + ((h * 7) % 1) * 0.6,
      decay: 0.85 + ((h * 13) % 1) * 0.4,
      wave: 'sine',
      soft: false
    };
    if (/cute|kawaii|pop|bubble|poyon|ぷに|ぽよん|かわいい|泡|awa/.test(s)) {
      ch.pitch = 1.35; ch.bright = 0.7; ch.decay = 0.75; ch.soft = true;
    } else if (/retro|8bit|chip|game|レトロ/.test(s)) {
      ch.pitch = 1.15; ch.wave = 'square'; ch.decay = 0.8;
    } else if (/laser|beam|sf|future|robot|space|レーザー|mecha|メカ/.test(s)) {
      ch.pitch = 1.5; ch.wave = 'sawtooth'; ch.bright = 1.3;
    } else if (/bell|chime|crystal|magic|piano|gacha_god|ベル|鈴/.test(s)) {
      ch.pitch = 1.2; ch.decay = 1.5; ch.soft = true;
    } else if (/thunder|雷|glass|ガラス|割れ/.test(s)) {
      ch.pitch = 0.95; ch.bright = 1.35; ch.decay = 1.5;
    } else if (/orchestra|オーケストラ|god|神/.test(s)) {
      ch.pitch = 0.9; ch.wave = 'triangle'; ch.decay = 1.7; ch.soft = true;
    } else if (/gun|shot|heavy|boom|explosion|銃|重|爆発/.test(s)) {
      ch.pitch = 0.75; ch.bright = 0.85; ch.decay = 1.25;
    } else if (/wood|taiko|daiko|drum|和|太鼓/.test(s)) {
      ch.pitch = 0.8; ch.bright = 0.55; ch.decay = 0.9; ch.soft = true;
    } else if (/coin|コイン/.test(s)) {
      ch.pitch = 1.3; ch.bright = 1.25; ch.decay = 0.9;
    } else if (/default|normal|standard|通常/.test(s)) {
      ch.pitch = 1; ch.bright = 1; ch.decay = 1;
    }
    return ch;
  }

  // BGMパックの性格: tempo倍率, transpose（半音）, wave, bassWave
  function bgmCharacter(id) {
    var s = String(id || 'default').toLowerCase();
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

  // 短いノイズバースト（フィルタ＋指数減衰）。持続ノイズにはならない。
  function noiseBurst(t, opts) {
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    src.playbackRate.value = opts.rate || 1;
    var filter = ctx.createBiquadFilter();
    filter.type = opts.filterType || 'lowpass';
    filter.frequency.setValueAtTime(opts.freq || 1200, t);
    if (opts.freqEnd) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(40, opts.freqEnd), t + opts.dur);
    }
    filter.Q.value = opts.q || 0.7;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, opts.gain), t + (opts.attack || 0.002));
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(sfxGain);
    src.start(t, Math.random() * 0.5);
    src.stop(t + opts.dur + 0.05);
  }

  // 音程が落ちる低音のうなり（銃声の腹・爆発の芯）
  function thump(t, opts) {
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(opts.from || 150, t);
    osc.frequency.exponentialRampToValueAtTime(opts.to || 42, t + opts.dur);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(opts.gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    osc.connect(g);
    g.connect(sfxGain);
    osc.start(t);
    osc.stop(t + opts.dur + 0.05);
  }

  // メロディックな単音（UI・コイン・きらめき用）
  function tone(t, freq, dur, opts) {
    opts = opts || {};
    var osc = ctx.createOscillator();
    osc.type = opts.wave || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (opts.freqEnd) {
      osc.frequency.exponentialRampToValueAtTime(opts.freqEnd, t + dur);
    }
    var g = ctx.createGain();
    var peak = opts.gain || 0.18;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + (opts.attack || 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    var dest = sfxGain;
    if (opts.lowpass) {
      var f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = opts.lowpass;
      osc.connect(f);
      f.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.05);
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
    gunshot(now(), weight, ch, 0.9);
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

  // SFXパック試聴（選択は変更しない）: 配置音→消去音を鳴らす
  function previewSfx(id) {
    if (!ensure()) return;
    var savedEnabled = sfxEnabled;
    var savedPack = sfxPack;
    sfxEnabled = true;
    sfxPack = id || 'default';
    place(4);
    var ch = sfxCharacter(sfxPack);
    gunshot(now() + 0.32, 0.75, ch, 1.0);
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
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(58, t0);
    osc.frequency.exponentialRampToValueAtTime(132, t0 + buildDur);
    var og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.exponentialRampToValueAtTime(0.085, t0 + buildDur * 0.75);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + buildDur);
    osc.connect(og);
    og.connect(sfxGain);
    osc.start(t0);
    osc.stop(t0 + buildDur + 0.1);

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
    tone(t, 784 * ch.pitch, 0.07, { wave: 'triangle', gain: 0.07, lowpass: 7000 });
    tone(t + 0.06, 1175 * ch.pitch, 0.13, { wave: 'triangle', gain: 0.07, lowpass: 8000 });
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

  // melody / bass は音階の度数（-1=休符）。scale は半音オフセット列。
  var SCENES = {
    lobby: {
      bpm: 96, root: 60, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 7, 9, 12, 14, 16],
      melody: [0, -1, 2, -1, 4, -1, 2, -1, 3, -1, 2, -1, 1, -1, 2, -1],
      bass: [0, -1, -1, -1, 3, -1, -1, -1, 4, -1, -1, -1, 3, -1, -1, -1],
      hat: 0, gain: 0.42
    },
    game: {
      bpm: 116, root: 57, wave: 'triangle', bassWave: 'triangle',
      scale: [0, 2, 3, 5, 7, 8, 10, 12],
      melody: [0, -1, 2, 4, -1, 4, 2, -1, 0, -1, 2, 3, 4, -1, 2, -1],
      bass: [0, -1, 0, -1, 5, -1, 0, -1, 3, -1, 3, -1, 4, -1, 4, -1],
      hat: 1, gain: 0.46
    },
    versus: {
      bpm: 132, root: 55, wave: 'square', bassWave: 'triangle',
      scale: [0, 2, 3, 5, 7, 8, 11, 12],
      melody: [4, -1, 4, 3, 2, -1, 3, 4, 5, -1, 5, 4, 3, 2, 3, -1],
      bass: [0, 0, -1, 0, 0, -1, 0, -1, 3, 3, -1, 3, 4, -1, 4, 4],
      hat: 2, gain: 0.44
    },
    strongCpu: {
      bpm: 144, root: 53, wave: 'sawtooth', bassWave: 'triangle',
      scale: [0, 1, 3, 5, 6, 8, 10, 12],
      melody: [7, 6, 5, -1, 5, 3, 5, 6, 7, -1, 6, 5, 3, 2, 3, -1],
      bass: [0, -1, 0, 0, -1, 0, 1, -1, 0, -1, 0, 0, 3, -1, 2, 1],
      hat: 2, gain: 0.42
    },
    boss: {
      bpm: 104, root: 48, wave: 'sawtooth', bassWave: 'sawtooth',
      scale: [0, 1, 3, 5, 6, 8, 10, 12],
      melody: [0, -1, -1, 1, 0, -1, 3, -1, 2, -1, -1, 1, 0, -1, -1, -1],
      bass: [0, -1, 0, -1, 0, -1, 1, -1, 0, -1, 0, -1, 6, -1, 5, -1],
      hat: 1, gain: 0.5
    },
    pinch: {
      bpm: 156, root: 59, wave: 'square', bassWave: 'triangle',
      scale: [0, 1, 3, 5, 7, 8, 10, 12],
      melody: [7, 7, -1, 6, 7, -1, 5, 6, 7, 7, -1, 6, 5, 3, 5, -1],
      bass: [0, 0, 0, -1, 0, 0, 1, -1, 0, 0, 0, -1, 3, 3, 2, 2],
      hat: 2, gain: 0.46
    },
    gacha: {
      bpm: 112, root: 65, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 7, 9, 12, 14, 16],
      melody: [0, 2, 4, 5, 4, 2, 4, 7, 5, 4, 2, 4, 1, 2, 0, -1],
      bass: [0, -1, -1, 4, -1, -1, 3, -1, 4, -1, -1, 3, -1, -1, 4, -1],
      hat: 1, gain: 0.4
    },
    collection: {
      bpm: 88, root: 63, wave: 'sine', bassWave: 'sine',
      scale: [0, 2, 4, 7, 9, 11, 12, 14],
      melody: [0, -1, 4, -1, 2, -1, 5, 4, -1, 2, -1, 0, -1, 3, -1, -1],
      bass: [0, -1, -1, -1, 3, -1, -1, -1, 5, -1, -1, -1, 3, -1, -1, -1],
      hat: 0, gain: 0.34
    },
    daily: {
      bpm: 104, root: 62, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 6, 7, 9, 11, 12],
      melody: [0, 2, 4, 2, 5, -1, 4, 2, 7, -1, 5, 4, 2, -1, 0, -1],
      bass: [0, -1, 2, -1, 4, -1, 2, -1, 5, -1, 4, -1, 2, -1, 0, -1],
      hat: 1, gain: 0.38
    },
    tournament: {
      bpm: 138, root: 57, wave: 'square', bassWave: 'triangle',
      scale: [0, 2, 3, 5, 7, 9, 10, 12],
      melody: [4, 4, 5, 4, 2, -1, 4, 5, 7, 7, 5, 4, 2, -1, 0, -1],
      bass: [0, 0, 3, 0, 5, 5, 3, 0, 0, 0, 3, 0, 4, 4, 5, 2],
      hat: 2, gain: 0.42
    },
    versusIntro: {
      bpm: 150, root: 55, wave: 'sawtooth', bassWave: 'square',
      scale: [0, 1, 3, 5, 7, 8, 10, 12],
      melody: [0, 0, 7, 0, 5, 0, 3, 0, 7, 7, 5, 3, 2, 0, -1, -1],
      bass: [0, 0, 0, 0, 5, 5, 5, 5, 3, 3, 3, 3, 2, 2, 1, 1],
      hat: 2, gain: 0.4
    },
    chaos: {
      bpm: 158, root: 54, wave: 'square', bassWave: 'sawtooth',
      scale: [0, 1, 3, 4, 6, 8, 10, 11],
      melody: [7, -1, 6, 7, 3, -1, 4, 3, 7, 8, 7, 4, 3, -1, 1, -1],
      bass: [0, 0, 1, 0, 0, 3, 0, 1, 0, 0, 1, 0, 4, 4, 1, 0],
      hat: 2, gain: 0.42
    },
    oneblock: {
      bpm: 126, root: 60, wave: 'triangle', bassWave: 'triangle',
      scale: [0, 2, 4, 7, 9, 11, 12, 14],
      melody: [0, 4, 2, 4, 7, -1, 4, 2, 0, 4, 5, 4, 2, -1, 0, -1],
      bass: [0, -1, 0, -1, 4, -1, 4, -1, 2, -1, 2, -1, 5, -1, 3, -1],
      hat: 1, gain: 0.4
    },
    /* 画面ごとの専用BGM（ホーム／対戦／ステージ／ミッション／記録） */
    home: {
      bpm: 102, root: 60, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 7, 9, 12, 14, 16],
      melody: [4, -1, 2, 4, 7, -1, 4, 2, 5, -1, 4, 2, 0, -1, 2, -1],
      bass: [0, -1, 2, -1, 4, -1, 4, -1, 5, -1, 4, -1, 2, -1, 0, -1],
      hat: 1, gain: 0.4
    },
    versusMenu: {
      bpm: 120, root: 58, wave: 'square', bassWave: 'triangle',
      scale: [0, 2, 4, 5, 7, 9, 11, 12],
      melody: [7, -1, 5, 7, 4, -1, 2, 4, 7, 8, 7, 5, 4, -1, 2, -1],
      bass: [0, 0, 0, 4, 4, 4, 2, 2, 0, 0, 0, 4, 5, 5, 4, 2],
      hat: 1, gain: 0.43
    },
    stage: {
      bpm: 110, root: 55, wave: 'sine', bassWave: 'triangle',
      scale: [0, 2, 3, 5, 7, 9, 10, 12],
      melody: [0, -1, 3, 5, -1, 4, 3, -1, 7, -1, 5, 4, -1, 3, 0, -1],
      bass: [0, -1, -1, 3, -1, -1, 2, -1, 4, -1, -1, 3, -1, -1, 5, -1],
      hat: 0, gain: 0.38
    },
    mission: {
      bpm: 94, root: 63, wave: 'triangle', bassWave: 'sine',
      scale: [0, 2, 4, 7, 9, 11, 12, 14],
      melody: [2, -1, 4, 2, 5, 4, -1, 2, 0, -1, 2, 4, 5, -1, 4, -1],
      bass: [0, -1, -1, 4, -1, -1, 5, -1, 4, -1, -1, 2, -1, -1, 0, -1],
      hat: 0, gain: 0.36
    },
    record: {
      bpm: 82, root: 57, wave: 'sine', bassWave: 'sine',
      scale: [0, 2, 3, 5, 7, 8, 10, 12],
      melody: [0, -1, -1, 2, -1, 3, -1, -1, 4, -1, 3, -1, 2, -1, -1, -1],
      bass: [0, -1, -1, -1, 5, -1, -1, -1, 3, -1, -1, -1, 5, -1, 2, -1],
      hat: 0, gain: 0.33
    },
    roulette: {
      bpm: 168, root: 61, wave: 'square', bassWave: 'triangle',
      scale: [0, 2, 4, 5, 7, 9, 11, 12],
      melody: [0, 2, 4, 6, 7, 6, 4, 2, 0, 2, 4, 6, 7, 6, 4, 2],
      bass: [0, 0, 0, 0, 4, 4, 4, 4, 2, 2, 2, 2, 5, 5, 5, 5],
      hat: 2, gain: 0.42
    }
  };

  function sceneConfig(name) {
    return SCENES[name] || SCENES.lobby;
  }

  function midiToFreq(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  function bgmNote(t, freq, dur, wave, gain, lowpassFreq) {
    var osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.value = freq;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (lowpassFreq) {
      var f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lowpassFreq;
      osc.connect(f);
      f.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(bgmGain);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  function bgmHat(t, gain) {
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    var f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7000;
    var g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
    src.connect(f);
    f.connect(g);
    g.connect(bgmGain);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.06);
  }

  function scheduleStep(step, t) {
    var cfg = sceneConfig(currentScene);
    var ch = bgmCharacter(previewBgmPack || bgmPack);
    var stepDur = 60 / (cfg.bpm * ch.tempo) / 4; // 16分音符
    var wave = (ch.wave && previewBgmPack) || (bgmPack !== 'default')
      ? ch.wave : cfg.wave;
    var bassWave = (bgmPack !== 'default' || previewBgmPack)
      ? ch.bassWave : cfg.bassWave;

    var deg = cfg.melody[step];
    if (deg >= 0) {
      var semi = cfg.scale[Math.min(deg, cfg.scale.length - 1)];
      bgmNote(t, midiToFreq(cfg.root + 12 + semi + ch.transpose),
        stepDur * 1.8, wave, 0.16, wave === 'sawtooth' ? 2400 : 5200);
    }
    var bdeg = cfg.bass[step];
    if (bdeg >= 0) {
      var bsemi = cfg.scale[Math.min(bdeg, cfg.scale.length - 1)];
      bgmNote(t, midiToFreq(cfg.root - 12 + bsemi + ch.transpose),
        stepDur * 2.2, bassWave, 0.20, 900);
    }
    if (cfg.hat === 2 && step % 2 === 0) bgmHat(t, 0.05);
    else if (cfg.hat === 1 && step % 4 === 2) bgmHat(t, 0.04);
    if ((cfg.hat >= 1) && (step === 4 || step === 12)) {
      // 軽いスネア代わり（短いノイズ、持続させない）
      var src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      src.loop = true;
      var f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1800;
      f.Q.value = 0.8;
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.07, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      src.connect(f);
      f.connect(g);
      g.connect(bgmGain);
      src.start(t, Math.random() * 0.5);
      src.stop(t + 0.1);
    }
    return stepDur;
  }

  function sequencerTick() {
    if (!ctx || !currentScene) return;
    var ahead = 0.12;
    while (bgmNextTime < ctx.currentTime + ahead) {
      if (bgmStep === 0 && pendingScene) {
        currentScene = pendingScene;
        pendingScene = null;
        rampBgmGain();
      }
      var dur = scheduleStep(bgmStep, bgmNextTime);
      bgmNextTime += dur;
      bgmStep = (bgmStep + 1) % 16;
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
    var name = SCENES[scene] ? scene : 'lobby';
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

  // BGMパック試聴（選択は変更しない）。次の playBgm 等で試聴は終わる。
  function previewBgm(id) {
    previewBgmPack = id || 'default';
    if (!ctx) {
      if (!currentScene) currentScene = 'lobby';
      return;
    }
    ensure();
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
    vsStart: vsStart,
    vsClash: vsClash,
    winJingle: winJingle,
    loseSting: loseSting,
    chaosOpen: chaosOpen,
    chaosHit: chaosHit,
    chaosSting: chaosSting,
    chaosBurst: chaosBurst,
    rouletteTick: rouletteTick,
    rouletteLand: rouletteLand,
    playBgm: playBgm,
    stopBgm: stopBgm,
    currentScene: currentBgmScene,
    setVibrationEnabled: setVibrationEnabled,
    vibrate: vibrate
  };
})(typeof window !== 'undefined' ? window : globalThis);
