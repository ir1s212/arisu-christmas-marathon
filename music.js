"use strict";
/*
 * music.js — 爱丽丝的圣诞马拉松背景音乐模块（WebAudio 合成，零音频文件）
 *
 * 集成方法（主爱丽丝集成时照做即可，本文件不依赖 app.js 的任何变量）：
 *   1. 在 index.html 里、app.js 之前或之后加一行：
 *        <script src="music.js"></script>
 *   2. 游戏开始时（必须在用户手势之后，浏览器自动播放策略）调用 startMusic()，
 *      例如在 app.js 的 start() 末尾加： if (window.startMusic) startMusic();
 *   3. 游戏结束 / 暂停时调用 stopMusic()；恢复时再 startMusic()（会从头播当前曲目）。
 *   4. 音效开关按钮里同步调用 setMuted(!soundOn)；setMuted(true) 立即静音但不停止调度，
 *      setMuted(false) 恢复音量（若音乐本应播放但调度已停，会自动续上）。
 *      静音状态持久化在 localStorage "arisu-marathon-muted"（"1"/"0"），刷新不丢；
 *      app 初始化 soundOn 时应读 ArisuMusic.isMuted() 与之对齐，并把按钮文案同步。
 *      也可以用命名空间：ArisuMusic.start() / .stop() / .setMuted(v)。
 *      静音时 startMusic 只记意图、不排无声振荡器；取消静音会自动续播，
 *      app 无条件调用 startMusic() 即可，不用自己判静音。
 *   5. 与 app beep 共用同一个 AudioContext（别再建第二个）：
 *        const ctx = window.ArisuMusic && ArisuMusic.getContext();
 *      getContext() 懒创建并返回本模块唯一的 ctx（失败返回 null）；
 *      beep 直接接 ctx.destination 不受音乐静音影响，接
 *      ArisuMusic.getDestination()（master gain）则跟随静音。
 *      ctx 可能是 suspended，beep 前自行 ctx.resume()。
 *
 * 健壮性：本模块所有入口全包 try/catch——音频是装饰，任何异常都不许抛给调用方、
 * 不许打断游戏状态机。
 *
 * 设计：Jingle Bells 与 We Wish You a Merry Christmas 两首传统圣诞旋律交替循环，
 * 每首播完留一拍空白再切下一首。音色为铃铛感正弦波（基频 + 弱二次谐波）配低音根音，
 * 主音量克制（峰值约 0.06），经低通滤波，不刺耳。用 lookahead 调度（100ms 定时器 +
 * 0.25s 预排）保证节奏稳定，切后台时浏览器会节流定时器，回来自动续上。
 */
(function (global) {
  // 旋律格式：[MIDI 音高, 拍数]，0 = 休止。均为传统圣诞歌曲（公版旋律）。
  var JINGLE_BELLS = {
    title: "Jingle Bells",
    tempo: 132, // BPM
    bass: [48, 48, 43, 48, 53, 48, 43, 48], // 每小节根音 C C G C F C G C
    notes: [
      [64, 1], [64, 1], [64, 2], [64, 1], [64, 1], [64, 2],
      [64, 1], [67, 1], [60, 1], [62, 1], [64, 4],
      [65, 1], [65, 1], [65, 1], [65, 1], [65, 1], [64, 1], [64, 1], [64, 0.5], [64, 0.5],
      [64, 1], [62, 1], [62, 1], [64, 1], [62, 2], [67, 2],
      [64, 1], [64, 1], [64, 2], [64, 1], [64, 1], [64, 2],
      [64, 1], [67, 1], [60, 1], [62, 1], [64, 4],
      [65, 1], [65, 1], [65, 1], [65, 1], [65, 1], [64, 1], [64, 1], [64, 0.5], [64, 0.5],
      [67, 1], [67, 1], [65, 1], [62, 1], [60, 4], [0, 2]
    ]
  };
  var WE_WISH_YOU = {
    title: "We Wish You a Merry Christmas",
    tempo: 116,
    bass: [48, 43, 45, 43, 48, 43, 48, 43], // C G A G C G C G（近似和声走向）
    notes: [
      [67, 1],
      [72, 1], [72, 0.5], [74, 0.5], [72, 0.5], [71, 0.5], [69, 2],
      [69, 1], [74, 1], [74, 0.5], [76, 0.5], [74, 0.5], [72, 0.5], [71, 2],
      [71, 1], [76, 1], [76, 0.5], [77, 0.5], [76, 0.5], [74, 0.5], [72, 2],
      [69, 1], [67, 1], [69, 0.5], [74, 0.5], [71, 0.5], [72, 3], [0, 1]
    ]
  };
  var SONGS = [JINGLE_BELLS, WE_WISH_YOU];

  var MUTE_KEY = "arisu-marathon-muted";
  var ctx = null;          // AudioContext（懒创建，首次 startMusic 时）
  var master = null;       // 主增益（静音开关作用于此）
  var timer = null;        // 调度定时器
  var playing = false;     // 调度器在跑
  var wantPlaying = false; // 调用方意图：startMusic 后为 true，stopMusic 后为 false（取消静音据此恢复）
  var muted = false;
  try { muted = global.localStorage && global.localStorage.getItem(MUTE_KEY) === "1"; } catch (e) {}
  var songIdx = 0;         // 当前曲目下标
  var noteIdx = 0;         // 当前音符下标
  var beatPos = 0;         // 当前曲目内已排到的拍位（用于低音小节对齐）
  var nextNoteTime = 0;    // 下一个音符的 AudioContext 时间
  var activeNodes = [];    // 已排未结束的 {osc, gain, end}，stopMusic 时统一淡出，防尾巴拖长/叠音

  // 本模块全程只建一个 AudioContext 并复用（stopMusic 不关 ctx，只停调度+
  // 掐已排音符，恢复时不重建）；app 的 beep 应经 getContext() 共用这一个。
  function ensureContext() {
    try {
      if (ctx && master && ctx.state !== "closed") return true;
      if (ctx && ctx.state === "closed") { ctx = null; master = null; }
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      var filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 3800; // 削掉高频毛刺，铃铛声更柔和
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 1;
      master.connect(filter);
      filter.connect(ctx.destination);
      return true;
    } catch (e) {
      // 构造中途失败：关掉半成品 ctx 再丢引用，否则泄漏一个 AudioContext
      //（浏览器对同时存在的 context 数量有上限，泄漏几次音乐就再也起不来）
      if (ctx) { try { ctx.close(); } catch (e2) {} }
      ctx = null; master = null;
      return false;
    }
  }

  function registerNode(osc, gain, endTime) {
    activeNodes.push({ osc: osc, gain: gain, end: endTime });
  }
  function pruneNodes() {
    if (!ctx) { activeNodes = []; return; }
    var now = ctx.currentTime;
    activeNodes = activeNodes.filter(function (n) { return n.end > now; });
  }
  // 立刻掐掉所有已排音符（逐个 gain 快速淡出 + 提前 stop），尾巴只剩 ~0.08s
  function silenceScheduled() {
    if (!ctx) { activeNodes = []; return; }
    var now = ctx.currentTime;
    activeNodes.forEach(function (n) {
      try {
        n.gain.gain.cancelScheduledValues(now);
        n.gain.gain.setTargetAtTime(0.0001, now, 0.02);
      } catch (e) {}
      try { n.osc.stop(now + 0.08); } catch (e) {}
    });
    activeNodes = [];
  }

  function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  // 铃铛感单音：正弦基频 + 25% 强度的二次谐波，指数衰减
  function playTone(midi, time, durSec, peak) {
    try {
      var osc = ctx.createOscillator();
      var harm = ctx.createOscillator();
      var gain = ctx.createGain();
      var harmGain = ctx.createGain();
      var end = time + Math.max(durSec, 0.18) + 0.05;
      osc.type = "sine";
      osc.frequency.value = midiToFreq(midi);
      harm.type = "sine";
      harm.frequency.value = midiToFreq(midi) * 2;
      harmGain.gain.value = 0.25;
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(peak, time + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + Math.max(durSec, 0.18));
      osc.connect(gain);
      harm.connect(harmGain);
      harmGain.connect(gain);
      gain.connect(master);
      osc.start(time);
      harm.start(time);
      osc.stop(end);
      harm.stop(end);
      registerNode(osc, gain, end);
      registerNode(harm, gain, end);
    } catch (e) { /* 单个音符失败不影响调度 */ }
  }

  // 低音根音：三角波，音量更低，垫底不抢戏
  function playBass(midi, time, durSec) {
    try {
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      var end = time + durSec + 0.05;
      osc.type = "triangle";
      osc.frequency.value = midiToFreq(midi);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(0.035, time + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + durSec);
      osc.connect(gain);
      gain.connect(master);
      osc.start(time);
      osc.stop(end);
      registerNode(osc, gain, end);
    } catch (e) { /* 同上 */ }
  }

  function advanceNote() {
    var song = SONGS[songIdx];
    var beats = song.notes[noteIdx][1];
    nextNoteTime += beats * (60 / song.tempo);
    beatPos += beats;
    noteIdx++;
    if (noteIdx >= song.notes.length) {
      // 一首播完：切下一首，从头开始
      songIdx = (songIdx + 1) % SONGS.length;
      noteIdx = 0;
      beatPos = 0;
    }
  }

  function schedule() {
    try {
      if (!playing || !ctx || !master) return;
      pruneNodes();
      // 追赶保护：定时器被节流/长任务延迟后，过去时刻的音符直接跳过（只推进乐谱
      // 位置、不发声），绝不把一堆旧音符瞬间全排出去爆音。迭代封顶防极端落后死循环。
      var guard = 0;
      var skipped = false;
      while (nextNoteTime < ctx.currentTime && guard++ < 100000) { advanceNote(); skipped = true; }
      // 跳过后 overshoot 可能把下一音推到 1.8s 后，snap 回近未来立刻续上
      if (skipped && nextNoteTime > ctx.currentTime + 0.25) nextNoteTime = ctx.currentTime + 0.05;
      if (nextNoteTime < ctx.currentTime) nextNoteTime = ctx.currentTime + 0.05;
      guard = 0;
      while (nextNoteTime < ctx.currentTime + 0.25 && guard++ < 1000) {
        var song = SONGS[songIdx];
        var secPerBeat = 60 / song.tempo;
        var note = song.notes[noteIdx];
        // 每小节（4 拍）开头垫一个低音根音
        if (Math.abs(beatPos % 4) < 0.001) {
          var bar = Math.floor(beatPos / 4);
          playBass(song.bass[bar % song.bass.length], nextNoteTime, secPerBeat * 3.6);
        }
        if (note[0] > 0) {
          playTone(note[0], nextNoteTime, note[1] * secPerBeat * 0.92, 0.06);
        }
        advanceNote();
      }
    } catch (e) { /* 调度异常不外抛；下一拍定时器还会再试 */ }
  }

  function startMusic() {
    try {
      wantPlaying = true;
      if (playing) return;
      // 静音开局不排一堆无声振荡器：只记意图，setMuted(false) 时自动续上
      if (muted) { playing = false; return; }
      if (!ensureContext()) { playing = false; return; }
      if (ctx.state === "suspended") {
        var p = ctx.resume();
        if (p && p.catch) p.catch(function () {});
      }
      // 防叠音：恢复前先掐掉上一轮 stop 后可能残留的已排音符
      silenceScheduled();
      try {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.03);
      } catch (e) {}
      playing = true;
      noteIdx = 0;
      beatPos = 0;
      nextNoteTime = ctx.currentTime + 0.08;
      schedule();
      if (timer) clearInterval(timer);
      timer = setInterval(schedule, 100);
    } catch (e) {
      playing = false;
      if (timer) { try { clearInterval(timer); } catch (e2) {} timer = null; }
    }
  }

  function stopMusic() {
    try {
      wantPlaying = false;
      playing = false;
      if (timer) { clearInterval(timer); timer = null; }
      // 已排音符逐个快速淡出，尾巴 ~0.08s 收尾（不再拖 1.5s+，resume 也不叠音）
      silenceScheduled();
    } catch (e) { playing = false; }
  }

  function setMuted(v) {
    try {
      muted = !!v;
      try { global.localStorage && global.localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (e) {}
      if (master && ctx) {
        master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.03);
      }
      // 中途取消静音恢复音乐：本应播放（startMusic 过且未 stopMusic）但调度停了就续上；
      // 调度还在跑时上面恢复 gain 即可，无缝续听。
      if (!muted && wantPlaying && !playing) startMusic();
    } catch (e) { /* 静音开关永不抛错 */ }
  }

  var api = {
    startMusic: startMusic,
    stopMusic: stopMusic,
    setMuted: setMuted,
    start: startMusic,
    stop: stopMusic,
    resumeMusic: startMusic, // 取消静音时 app 可补调（等同 startMusic，防叠音已内置）
    isPlaying: function () { return playing; },
    isMuted: function () { return muted; },
    // 共享唯一的 AudioContext 给 app beep 用（懒创建，失败 null）；接
    // ctx.destination 不受音乐静音影响，接 getDestination() 跟随静音。
    getContext: function () { return ensureContext() ? ctx : null; },
    getDestination: function () { return ensureContext() ? master : null; },
    currentSong: function () { return SONGS[songIdx].title; }
  };

  global.ArisuMusic = api;
  global.startMusic = startMusic;
  global.stopMusic = stopMusic;
  global.setMuted = setMuted;

  // Node 环境下导出供测试（浏览器里 module 不存在，自动跳过）
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { api: api, SONGS: SONGS };
  }
})(typeof window !== "undefined" ? window : globalThis);
