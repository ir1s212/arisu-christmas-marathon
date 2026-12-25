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
 *      setMuted(false) 恢复音量。也可以用命名空间：ArisuMusic.start() / .stop() / .setMuted(v)。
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

  var ctx = null;          // AudioContext（懒创建，首次 startMusic 时）
  var master = null;       // 主增益（静音开关作用于此）
  var timer = null;        // 调度定时器
  var playing = false;
  var muted = false;
  var songIdx = 0;         // 当前曲目下标
  var noteIdx = 0;         // 当前音符下标
  var beatPos = 0;         // 当前曲目内已排到的拍位（用于低音小节对齐）
  var nextNoteTime = 0;    // 下一个音符的 AudioContext 时间

  function ensureContext() {
    if (ctx) return true;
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
  }

  function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  // 铃铛感单音：正弦基频 + 25% 强度的二次谐波，指数衰减
  function playTone(midi, time, durSec, peak) {
    var osc = ctx.createOscillator();
    var harm = ctx.createOscillator();
    var gain = ctx.createGain();
    var harmGain = ctx.createGain();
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
    osc.stop(time + Math.max(durSec, 0.18) + 0.05);
    harm.stop(time + Math.max(durSec, 0.18) + 0.05);
  }

  // 低音根音：三角波，音量更低，垫底不抢戏
  function playBass(midi, time, durSec) {
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = midiToFreq(midi);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(0.035, time + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + durSec);
    osc.connect(gain);
    gain.connect(master);
    osc.start(time);
    osc.stop(time + durSec + 0.05);
  }

  function schedule() {
    while (nextNoteTime < ctx.currentTime + 0.25) {
      var song = SONGS[songIdx];
      var secPerBeat = 60 / song.tempo;
      var note = song.notes[noteIdx];
      var midi = note[0];
      var beats = note[1];
      // 每小节（4 拍）开头垫一个低音根音
      if (Math.abs(beatPos % 4) < 0.001) {
        var bar = Math.floor(beatPos / 4);
        playBass(song.bass[bar % song.bass.length], nextNoteTime, secPerBeat * 3.6);
      }
      if (midi > 0) {
        playTone(midi, nextNoteTime, beats * secPerBeat * 0.92, 0.06);
      }
      nextNoteTime += beats * secPerBeat;
      beatPos += beats;
      noteIdx++;
      if (noteIdx >= song.notes.length) {
        // 一首播完：切下一首，从头开始
        songIdx = (songIdx + 1) % SONGS.length;
        noteIdx = 0;
        beatPos = 0;
      }
    }
  }

  function startMusic() {
    if (playing) return;
    if (!ensureContext()) return;
    if (ctx.state === "suspended") ctx.resume();
    playing = true;
    noteIdx = 0;
    beatPos = 0;
    nextNoteTime = ctx.currentTime + 0.08;
    schedule();
    timer = setInterval(schedule, 100);
  }

  function stopMusic() {
    playing = false;
    if (timer) { clearInterval(timer); timer = null; }
    // 已预排的音符最多再响 0.25s，自然收尾，不做硬切
  }

  function setMuted(v) {
    muted = !!v;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.03);
    }
  }

  var api = {
    startMusic: startMusic,
    stopMusic: stopMusic,
    setMuted: setMuted,
    start: startMusic,
    stop: stopMusic,
    isPlaying: function () { return playing; },
    isMuted: function () { return muted; },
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
