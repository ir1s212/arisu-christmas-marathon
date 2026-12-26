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
 *   6. 一次性音效（新增 API，旧 API 不变）：
 *        ArisuMusic.fanfare()            里程碑小号角（约 0.8s，自动压低背景乐）
 *        ArisuMusic.fanfare("finish")    完赛大号角（约 1.4s；也可传 {big:true} / true）
 *        ArisuMusic.arpeggio(step)       拾取琶音：step 为连击数（0 起，越大音越高，
 *                                        自动封顶），也可传 MIDI 音高数组自定义三连音
 *      两者都跟随静音（静音时不发声、不建 ctx）、共用同一 ctx、异常不外抛，
 *      返回 true=已排程，false=静音/节流/无音频（app 可据此决定是否回退 beep）。
 *      arpeggio 内置 90ms 节流（step 封顶 8），fanfare 内置 250ms 节流（finish 不受节流），
 *      app 连发调用不会叠爆。ctx 非 running（suspended/interrupted 且 resume 未立刻
 *      生效）时两者直接返回 false、不在冻结时钟上排音，避免恢复后延迟补响。
 *      注意 stopMusic() 会掐掉已排的一次性音效，
 *      完赛流程请先 stopMusic() 再 fanfare("finish")。
 *
 * 健壮性：本模块所有入口全包 try/catch——音频是装饰，任何异常都不许抛给调用方、
 * 不许打断游戏状态机。
 *
 * 设计：Jingle Bells 与 We Wish You a Merry Christmas 两首传统圣诞旋律交替循环，
 * 每首播完留一拍空白再切下一首。三层编曲：
 *   - 旋律：铃铛音色（基频 + 2 / 2.76 / 5.4 倍非谐泛音，高泛音衰减更快，
 *     经亮声总线绕开低通，保留铃铛的金属闪光又不刺耳）；
 *   - 和声：每小节（或半小节）和弦段落驱动低音（根音→五音，副歌加八度走音）
 *     与和弦垫（三角波微失谐双振荡、慢起慢落的铺底）；
 *   - 打击乐：副歌段落加雪橇铃（带通噪声 + 金属泛音的八分音符律动，
 *     重拍强、反拍弱），进副歌前一小节有渐强填充；副歌旋律/低音/垫子
 *     整体略强于主歌，形成段落动态。
 * 主音量克制（旋律峰值约 0.05~0.06），master 后接一台轻压缩防叠音削波。
 * 用 lookahead 调度（100ms 定时器 + 0.25s 预排）保证节奏稳定，
 * 旋律轨与伴奏轨按时间合并排程；切后台时浏览器会节流定时器，回来自动续上。
 */
(function (global) {
  // 和弦库：root=低音根音 MIDI，fifth=五音，pad=和弦垫声部（旋律下方、声部进行平顺）
  var CHORDS = {
    C:  { root: 48, fifth: 55, pad: [55, 60, 64] }, // G3 C4 E4
    F:  { root: 41, fifth: 48, pad: [53, 57, 60] }, // F3 A3 C4
    G:  { root: 43, fifth: 50, pad: [55, 59, 62] }, // G3 B3 D4
    Am: { root: 45, fifth: 52, pad: [52, 57, 60] }, // E3 A3 C4
    Dm: { root: 50, fifth: 57, pad: [53, 57, 62] }  // F3 A3 D4
  };

  // 旋律格式：[MIDI 音高, 拍数]，0 = 休止。均为传统圣诞歌曲（公版旋律）。
  // harmony 格式：[起始拍, 持续拍, 和弦名]，覆盖整首（尾部休止不排伴奏）。
  var JINGLE_BELLS = {
    title: "Jingle Bells",
    tempo: 132, // BPM
    beatsPerBar: 4,
    pickup: 0,
    chorusStart: 32, // 第 9 小节起重复主旋律 = 副歌（加雪橇铃、整体更亮）
    bass: [48, 48, 43, 48, 53, 48, 43, 48], // 旧字段保留兼容，实际低音由 harmony 驱动
    harmony: [
      [0, 4, "C"], [4, 4, "C"], [8, 4, "C"], [12, 4, "Am"],
      [16, 4, "F"], [20, 2, "F"], [22, 2, "C"], [24, 4, "G"], [28, 4, "G"],
      [32, 4, "C"], [36, 4, "C"], [40, 4, "C"], [44, 4, "Am"],
      [48, 4, "F"], [52, 2, "F"], [54, 2, "C"], [56, 4, "G"], [60, 4, "C"]
    ],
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
    beatsPerBar: 3, // 3/4 拍，1 拍弱起
    pickup: 1,
    chorusStart: 13, // "glad tidings" 段起 = 副歌
    bass: [48, 43, 45, 43, 48, 43, 48, 43], // 旧字段保留兼容，实际低音由 harmony 驱动
    harmony: [
      [0, 1, "C"],              // 弱起 G，轻垫
      [1, 3, "C"], [4, 3, "F"], [7, 3, "Dm"], [10, 3, "G"],
      [13, 3, "Am"], [16, 3, "F"], [19, 2.5, "G"], [21.5, 4, "C"]
    ],
    notes: [
      [67, 1],
      [72, 1], [72, 0.5], [74, 0.5], [72, 0.5], [71, 0.5], [69, 2],
      [69, 1], [74, 1], [74, 0.5], [76, 0.5], [74, 0.5], [72, 0.5], [71, 2],
      [71, 1], [76, 1], [76, 0.5], [77, 0.5], [76, 0.5], [74, 0.5], [72, 2],
      [69, 1], [67, 1], [69, 0.5], [74, 0.5], [71, 0.5], [72, 3], [0, 1]
    ]
  };
  var SONGS = [JINGLE_BELLS, WE_WISH_YOU];

  // 由 harmony 段落预生成伴奏事件表：{beat, kind, chord, durBeats, vel, chorus}
  // kind: pad 和弦垫 / bass 低音（midi 在事件里）/ sleigh 雪橇铃 / sparkle 和弦高音闪光
  function buildAccEvents(song) {
    var events = [];
    song.harmony.forEach(function (seg) {
      var beat = seg[0], dur = seg[1], chord = CHORDS[seg[2]];
      if (!chord) return;
      var chorus = beat >= song.chorusStart;
      var soft = beat < song.pickup ? 0.55 : 1; // 弱起段伴奏收着
      events.push({ beat: beat, kind: "pad", chord: chord, durBeats: dur, vel: soft, chorus: chorus });
      events.push({
        beat: beat, kind: "bass", midi: chord.root,
        durBeats: dur >= 4 ? 1.9 : Math.max(dur * 0.9, 0.5), vel: soft, chorus: chorus
      });
      if (dur >= 3) { // 第 3 拍五音：4/4 是律动支点，3/4 是华尔兹落点
        events.push({ beat: beat + 2, kind: "bass", midi: chord.fifth, durBeats: dur - 2, vel: 0.72 * soft, chorus: chorus });
      } else if (dur >= 2 && chorus) { // 半小节和弦在副歌也补一个五音，不拖沓
        events.push({ beat: beat + 1, kind: "bass", midi: chord.fifth, durBeats: 0.9, vel: 0.6, chorus: chorus });
      }
      if (dur >= 4 && chorus) { // 副歌小节末八度走音，推向下一小节
        events.push({ beat: beat + 3.5, kind: "bass", midi: chord.root + 12, durBeats: 0.45, vel: 0.5, chorus: chorus });
      }
      if (chorus && dur >= 3) { // 和弦音高八度闪光（音乐盒感），落在反拍避开旋律重音
        events.push({ beat: beat + 1.5, kind: "sparkle", midi: chord.pad[1] + 12, durBeats: 0.5, vel: 1, chorus: chorus });
        if (dur >= 4) events.push({ beat: beat + 3.5, kind: "sparkle", midi: chord.pad[2] + 12, durBeats: 0.5, vel: 0.8, chorus: chorus });
      }
      // 雪橇铃：副歌八分律动（重拍强、反拍弱）；进副歌前一小节渐强填充；主歌不加
      var fill = !chorus && beat + dur > song.chorusStart - song.beatsPerBar && beat < song.chorusStart;
      if (chorus || fill) {
        for (var t = 0; t < dur - 0.001; t += 0.5) {
          var onBeat = Math.abs(t % 1) < 0.001;
          var vel = chorus ? (onBeat ? 1 : 0.55) : 0.35 + 0.65 * (t / dur);
          events.push({ beat: beat + t, kind: "sleigh", durBeats: 0.25, vel: vel, chorus: chorus });
        }
      }
    });
    events.sort(function (a, b) { return a.beat - b.beat; });
    return events;
  }
  SONGS.forEach(function (song) {
    song.totalBeats = song.notes.reduce(function (s, n) { return s + n[1]; }, 0);
    song.accEvents = buildAccEvents(song);
  });

  var MUTE_KEY = "arisu-marathon-muted";
  var ctx = null;          // AudioContext（懒创建，首次 startMusic 时）
  var master = null;       // 主增益（静音开关作用于此）
  var musicGain = null;    // 背景乐总线（fanfare 时 duck 压低，一次性音效不走这里）
  var toneBus = null;      // 低通总线：旋律基频/低音/和弦垫
  var brightBus = null;    // 亮声总线：铃铛高泛音/雪橇铃（绕开低通）
  var fxBus = null;        // 一次性音效总线（fanfare/arpeggio，不被 duck、跟随静音）
  var noiseBuffer = null;  // 雪橇铃噪声（建一次复用）
  var timer = null;        // 调度定时器
  var playing = false;     // 调度器在跑
  var wantPlaying = false; // 调用方意图：startMusic 后为 true，stopMusic 后为 false（取消静音据此恢复）
  var muted = false;
  try { muted = global.localStorage && global.localStorage.getItem(MUTE_KEY) === "1"; } catch (e) {}
  var songIdx = 0;         // 旋律轨当前曲目下标
  var noteIdx = 0;         // 当前音符下标
  var beatPos = 0;         // 当前曲目内已排到的拍位（段落动态/重音判定）
  var nextNoteTime = 0;    // 下一个音符的 AudioContext 时间
  var accSongIdx = 0;      // 伴奏轨当前曲目下标（与旋律轨同总时长、独立推进）
  var accIdx = 0;         // 当前伴奏事件下标
  var nextAccTime = 0;     // 下一个伴奏事件的 AudioContext 时间
  var activeNodes = [];    // 已排未结束的 {osc, gain, end}，stopMusic 时统一淡出，防尾巴拖长/叠音
  var lastFanfareAt = -1;  // ctx 时间轴上的节流戳（ctx 重建时重置）
  var lastArpeggioAt = -1;
  var lastInterruptedResumeAt = 0; // 墙钟节流：interrupted 恢复尝试间隔（ctx 时钟此时冻结，不能用它）

  function resetContextRefs() {
    ctx = null; master = null; musicGain = null;
    toneBus = null; brightBus = null; fxBus = null; noiseBuffer = null;
    lastFanfareAt = -1; lastArpeggioAt = -1;
  }

  // 本模块全程只建一个 AudioContext 并复用（stopMusic 不关 ctx，只停调度+
  // 掐已排音符，恢复时不重建）；app 的 beep 应经 getContext() 共用这一个。
  function ensureContext() {
    try {
      if (ctx && master && ctx.state !== "closed") return true;
      if (ctx) { try { ctx.close(); } catch (e) {} resetContextRefs(); }
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 1;
      // master 后轻压缩：多层叠加/fanfare 压顶时防削波；不支持则直连
      var out = master;
      try {
        var comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -20;
        comp.ratio.value = 3;
        comp.attack.value = 0.003;
        comp.release.value = 0.24;
        master.connect(comp);
        out = comp;
      } catch (e) { /* 无压缩器不影响发声 */ }
      out.connect(ctx.destination);
      musicGain = ctx.createGain();
      musicGain.connect(master);
      toneBus = ctx.createBiquadFilter();
      toneBus.type = "lowpass";
      toneBus.frequency.value = 4200; // 削高频毛刺；铃铛闪光走 brightBus 不受影响
      toneBus.connect(musicGain);
      brightBus = ctx.createGain();
      brightBus.connect(musicGain);
      fxBus = ctx.createGain();
      fxBus.connect(master);
      try { // 噪声缓冲只建一份；失败则雪橇铃退化为纯金属泛音，不拖垮整个 ctx
        var len = Math.floor(ctx.sampleRate * 0.5);
        noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
        var data = noiseBuffer.getChannelData(0);
        for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      } catch (e) { noiseBuffer = null; }
      return true;
    } catch (e) {
      // 构造中途失败：关掉半成品 ctx 再丢引用，否则泄漏一个 AudioContext
      //（浏览器对同时存在的 context 数量有上限，泄漏几次音乐就再也起不来）
      if (ctx) { try { ctx.close(); } catch (e2) {} }
      resetContextRefs();
      return false;
    }
  }

  function resumeContext() {
    try {
      // iOS 来电/切后台打断后 ctx 进入非标准的 "interrupted"，与 suspended 一样要 resume，
      // 否则音乐会静默到下次 startMusic
      if (ctx && (ctx.state === "suspended" || ctx.state === "interrupted")) {
        var p = ctx.resume();
        if (p && p.catch) p.catch(function () {});
      }
    } catch (e) {}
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
    // 整段隔离：ctx.currentTime 等 getter 抛错也不许拖死 stop/start（T3）
    try {
      if (!ctx) { activeNodes = []; return; }
      var now = ctx.currentTime;
      activeNodes.forEach(function (n) {
        try {
          n.gain.gain.cancelScheduledValues(now);
          n.gain.gain.setTargetAtTime(0.0001, now, 0.02);
        } catch (e) {}
        try { n.osc.stop(now + 0.08); } catch (e) {}
      });
    } catch (e) { /* 节点表照常清，免得坏节点反复毒害后续 start/stop */ }
    activeNodes = [];
  }

  function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  // 铃铛音色：基频 + 非谐泛音列（2 / 2.76 / 5.4 倍），高泛音更弱、衰减更快。
  // dest="fx" 时全部走 fxBus；否则基频/二次谐波走低通总线、高泛音走亮声总线。
  var BELL_PARTIALS = [
    { ratio: 1, gain: 1, decay: 1 },
    { ratio: 2, gain: 0.28, decay: 0.55 },
    { ratio: 2.76, gain: 0.12, decay: 0.32 },
    { ratio: 5.4, gain: 0.045, decay: 0.18 }
  ];
  function playTone(midi, time, durSec, peak, dest) {
    try {
      var freq = midiToFreq(midi);
      var baseDecay = Math.min(Math.max(durSec * 1.15, 0.28), 1.5);
      BELL_PARTIALS.forEach(function (p, i) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        var decay = Math.max(baseDecay * p.decay, 0.08);
        var end = time + decay + 0.05;
        osc.type = "sine";
        osc.frequency.value = freq * p.ratio;
        gain.gain.setValueAtTime(0.0001, time);
        gain.gain.exponentialRampToValueAtTime(Math.max(peak * p.gain, 0.0002), time + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, time + decay);
        osc.connect(gain);
        gain.connect(dest === "fx" ? fxBus : (i < 2 ? toneBus : brightBus));
        osc.start(time);
        osc.stop(end);
        registerNode(osc, gain, end);
      });
    } catch (e) { /* 单个音符失败不影响调度 */ }
  }

  // 低音：三角波基频 + 弱八度正弦（小喇叭上也听得见根音走向），先衰减到六成再收尾
  function playBass(midi, time, durSec, peak, dest) {
    try {
      var osc = ctx.createOscillator();
      var oct = ctx.createOscillator();
      var octGain = ctx.createGain();
      var gain = ctx.createGain();
      var end = time + durSec + 0.05;
      osc.type = "triangle";
      osc.frequency.value = midiToFreq(midi);
      oct.type = "sine";
      oct.frequency.value = midiToFreq(midi) * 2;
      octGain.gain.value = 0.35;
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(peak, time + 0.02);
      gain.gain.exponentialRampToValueAtTime(Math.max(peak * 0.55, 0.0002), time + durSec * 0.6);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + durSec);
      osc.connect(gain);
      oct.connect(octGain);
      octGain.connect(gain);
      gain.connect(dest === "fx" ? fxBus : toneBus);
      osc.start(time);
      oct.start(time);
      osc.stop(end);
      oct.stop(end);
      registerNode(osc, gain, end);
      registerNode(oct, gain, end);
    } catch (e) { /* 同上 */ }
  }

  // 和弦垫：每声部三角波微失谐双振荡（±4 音分）营造合唱感，慢起、缓落。
  // 增益砍半：双振荡共用同一 gain、同增益叠加，单声部实际峰值是 notePeak 的 2 倍，
  // 不砍半时垫子（副歌四声部最坏 ≈0.095）比旋律基频还响、糊旋律；砍半后单声部
  // 叠加峰值 ≈ 入参 peak，副歌四声部最坏 ≈0.047，回到铺底位置。
  function playPad(chord, time, durSec, peak, chorus, dest) {
    try {
      var notes = chord.pad.slice();
      if (chorus) notes.push(chord.pad[2] + 12); // 副歌垫子多一个高声部，更开阔
      notes.forEach(function (midi, idx) {
        var notePeak = (idx === notes.length - 1 && chorus ? peak * 0.5 : peak) * 0.5;
        var gain = ctx.createGain();
        var end = time + durSec + 0.05;
        var attack = Math.min(0.18, durSec * 0.25);
        gain.gain.setValueAtTime(0.0001, time);
        gain.gain.exponentialRampToValueAtTime(notePeak, time + attack);
        gain.gain.exponentialRampToValueAtTime(Math.max(notePeak * 0.75, 0.0002), time + durSec * 0.7);
        gain.gain.exponentialRampToValueAtTime(0.0001, time + durSec);
        gain.connect(dest === "fx" ? fxBus : toneBus);
        [-4, 4].forEach(function (cents) {
          var osc = ctx.createOscillator();
          osc.type = "triangle";
          osc.frequency.value = midiToFreq(midi);
          if (osc.detune) osc.detune.value = cents;
          osc.connect(gain);
          osc.start(time);
          osc.stop(end);
          registerNode(osc, gain, end);
        });
      });
    } catch (e) { /* 同上 */ }
  }

  // 雪橇铃一击：带通噪声的"沙" + 两颗金属泛音的"叮"，极短衰减
  function playSleigh(time, vel, dest) {
    try {
      var bus = dest === "fx" ? fxBus : brightBus;
      var peak = 0.034 * vel;
      if (noiseBuffer) {
        var src = ctx.createBufferSource();
        src.buffer = noiseBuffer;
        src.playbackRate.value = 0.92 + Math.random() * 0.16;
        var bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 7600;
        bp.Q.value = 0.7;
        var gain = ctx.createGain();
        var end = time + 0.12;
        gain.gain.setValueAtTime(0.0001, time);
        gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), time + 0.003);
        gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
        src.connect(bp);
        bp.connect(gain);
        gain.connect(bus);
        src.start(time, Math.random() * 0.3);
        src.stop(end);
        registerNode(src, gain, end);
      }
      [5870, 7910].forEach(function (freq, i) {
        var osc = ctx.createOscillator();
        var g = ctx.createGain();
        var end = time + 0.07;
        osc.type = "sine";
        osc.frequency.value = freq * (0.98 + Math.random() * 0.04);
        g.gain.setValueAtTime(0.0001, time);
        g.gain.exponentialRampToValueAtTime(Math.max(peak * (i ? 0.1 : 0.16), 0.0002), time + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
        osc.connect(g);
        g.connect(bus);
        osc.start(time);
        osc.stop(end);
        registerNode(osc, g, end);
      });
    } catch (e) { /* 同上 */ }
  }

  // 小号角音色（fanfare 专用）：锯齿波 + 低八度方波垫底，低通随起音打开
  function playBrass(midi, time, durSec, peak) {
    try {
      var osc = ctx.createOscillator();
      var sub = ctx.createOscillator();
      var subGain = ctx.createGain();
      var filter = ctx.createBiquadFilter();
      var gain = ctx.createGain();
      var end = time + durSec + 0.08;
      osc.type = "sawtooth";
      osc.frequency.value = midiToFreq(midi);
      sub.type = "square";
      sub.frequency.value = midiToFreq(midi) / 2;
      subGain.gain.value = 0.22;
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(750, time);
      filter.frequency.exponentialRampToValueAtTime(1700, time + 0.05);
      filter.frequency.exponentialRampToValueAtTime(900, time + durSec);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(peak, time + 0.025);
      gain.gain.exponentialRampToValueAtTime(Math.max(peak * 0.8, 0.0002), time + durSec * 0.65);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + durSec);
      osc.connect(filter);
      sub.connect(subGain);
      subGain.connect(filter);
      filter.connect(gain);
      gain.connect(fxBus);
      osc.start(time);
      sub.start(time);
      osc.stop(end);
      sub.stop(end);
      registerNode(osc, gain, end);
      registerNode(sub, gain, end);
    } catch (e) { /* 同上 */ }
  }

  // fanfare 期间压低背景乐，结束自动恢复（一次性音效走 fxBus 不受影响）
  function duckMusic(durSec, level) {
    try {
      if (!musicGain || !ctx) return;
      var now = ctx.currentTime;
      musicGain.gain.cancelScheduledValues(now);
      musicGain.gain.setTargetAtTime(level, now, 0.03);
      musicGain.gain.setTargetAtTime(1, now + durSec, 0.12);
    } catch (e) {}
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

  function advanceAcc() {
    var song = SONGS[accSongIdx];
    var ev = song.accEvents[accIdx];
    var spb = 60 / song.tempo;
    if (accIdx + 1 < song.accEvents.length) {
      nextAccTime += (song.accEvents[accIdx + 1].beat - ev.beat) * spb;
      accIdx++;
    } else {
      // 本曲伴奏排完：等旋律尾部休止走完（同总时长），切下一首伴奏轨
      nextAccTime += (song.totalBeats - ev.beat) * spb;
      accSongIdx = (accSongIdx + 1) % SONGS.length;
      accIdx = 0;
      var next = SONGS[accSongIdx];
      if (next.accEvents.length && next.accEvents[0].beat > 0) {
        nextAccTime += next.accEvents[0].beat * (60 / next.tempo);
      }
    }
  }

  function scheduleMelodyNote() {
    var song = SONGS[songIdx];
    var secPerBeat = 60 / song.tempo;
    var note = song.notes[noteIdx];
    if (note[0] > 0) {
      // 段落动态：副歌旋律略强；小节头音符再加一点重音
      var peak = beatPos >= song.chorusStart ? 0.056 : 0.047;
      var barPos = (beatPos - song.pickup) % song.beatsPerBar;
      if (beatPos >= song.pickup && Math.abs(barPos) < 0.001) peak *= 1.08;
      playTone(note[0], nextNoteTime, note[1] * secPerBeat * 0.92, peak);
    }
    advanceNote();
  }

  function scheduleAccEvent() {
    var song = SONGS[accSongIdx];
    var secPerBeat = 60 / song.tempo;
    var ev = song.accEvents[accIdx];
    var t = nextAccTime;
    if (ev.kind === "pad") {
      playPad(ev.chord, t, ev.durBeats * secPerBeat * 0.98,
        (ev.chorus ? 0.0135 : 0.0105) * ev.vel, ev.chorus);
    } else if (ev.kind === "bass") {
      playBass(ev.midi, t, ev.durBeats * secPerBeat * 0.95,
        (ev.chorus ? 0.04 : 0.033) * ev.vel);
    } else if (ev.kind === "sleigh") {
      playSleigh(t, ev.vel);
    } else if (ev.kind === "sparkle") {
      playTone(ev.midi, t, 0.4, 0.013 * ev.vel);
    }
    advanceAcc();
  }

  function schedule() {
    try {
      if (!playing || !ctx || !master) return;
      // 播放中被 iOS 打断（来电等）进入 interrupted：没人会再调 startMusic，
      // 靠调度定时器每秒重试 resume，打断结束即可自行恢复（suspended 不在此重试，
      // 避免无手势时反复 resume 刷控制台警告，那条路由 startMusic 的手势负责）
      if (ctx.state === "interrupted" && Date.now() - lastInterruptedResumeAt > 1000) {
        lastInterruptedResumeAt = Date.now();
        resumeContext();
      }
      pruneNodes();
      // 追赶保护：定时器被节流/长任务延迟后，过去时刻的音符直接跳过（只推进乐谱
      // 位置、不发声），绝不把一堆旧音符瞬间全排出去爆音。迭代封顶防极端落后死循环。
      var guard = 0;
      var skipped = false;
      while ((nextNoteTime < ctx.currentTime || nextAccTime < ctx.currentTime) && guard++ < 100000) {
        if (nextAccTime <= nextNoteTime) advanceAcc(); else advanceNote();
        skipped = true;
      }
      if (skipped) {
        // 两轨同量平移回近未来立刻续上，保持旋律/伴奏同步不漂移
        var earliest = Math.min(nextNoteTime, nextAccTime);
        var target = ctx.currentTime + 0.05;
        if (earliest > ctx.currentTime + 0.25 || earliest < ctx.currentTime) {
          nextNoteTime -= earliest - target;
          nextAccTime -= earliest - target;
        }
      }
      guard = 0;
      while (Math.min(nextNoteTime, nextAccTime) < ctx.currentTime + 0.25 && guard++ < 1000) {
        // 同一时刻伴奏先排（低音/垫子垫在旋律下面）
        if (nextAccTime <= nextNoteTime) scheduleAccEvent(); else scheduleMelodyNote();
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
      resumeContext();
      // 防叠音：恢复前先掐掉上一轮 stop 后可能残留的已排音符
      silenceScheduled();
      try {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.03);
        if (musicGain) {
          musicGain.gain.cancelScheduledValues(ctx.currentTime);
          musicGain.gain.setTargetAtTime(1, ctx.currentTime, 0.03);
        }
      } catch (e) {}
      playing = true;
      noteIdx = 0;
      beatPos = 0;
      accIdx = 0;
      accSongIdx = songIdx; // 伴奏轨与旋律轨同曲对齐
      nextNoteTime = ctx.currentTime + 0.08;
      nextAccTime = nextNoteTime;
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
      if (musicGain && ctx) { // 清掉 fanfare 的 duck 残留，下次开播不发闷
        try {
          musicGain.gain.cancelScheduledValues(ctx.currentTime);
          musicGain.gain.setTargetAtTime(1, ctx.currentTime, 0.03);
        } catch (e) {}
      }
    } catch (e) { playing = false; }
  }

  function setMuted(v) {
    try {
      muted = !!v;
      try { global.localStorage && global.localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (e) {}
      // 增益段单独隔离（S13/T3）：gain 抛错不许挡住下面取消静音的恢复，
      // 更不许抛给调用方把按钮文案留在旧状态
      try {
        if (master && ctx) {
          master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.03);
        }
      } catch (e) {}
      // 中途取消静音恢复音乐：本应播放（startMusic 过且未 stopMusic）但调度停了就续上；
      // 调度还在跑时上面恢复 gain 即可，无缝续听。
      if (!muted && wantPlaying && !playing) startMusic();
    } catch (e) { /* 静音开关永不抛错 */ }
  }

  // 里程碑/完赛小号角。kind: 省略/"milestone"=短号角；"finish"/"big"/true/{big:true}=完赛大号角。
  // 返回 true=已排程；false=静音/节流/无音频。跟随静音、共用单 ctx、异常不外抛。
  function fanfare(kind) {
    try {
      if (muted) return false;
      var big = kind === true || kind === "finish" || kind === "big" ||
        !!(kind && typeof kind === "object" && (kind.big || kind.kind === "finish"));
      if (!ensureContext()) return false;
      resumeContext();
      // ctx 仍非 running（suspended/interrupted，resume 是异步的、未立刻生效）：
      // 此时 currentTime 冻结，排下去会在 ctx 恢复时延迟补响一记过时号角。
      // 直接放弃并返回 false，app 可回退 beep；节流戳也不记在冻结时钟上。
      if (ctx.state !== "running") return false;
      var now = ctx.currentTime;
      if (!big && now - lastFanfareAt < 0.25) return false; // finish 不受节流，冲线必须响
      lastFanfareAt = now;
      pruneNodes();
      var t = now + 0.02;
      if (big) {
        duckMusic(1.5, 0.35);
        // 主号角 C E G C' 上行 + 下方和声音，末尾全和弦收束 + 铃铛闪光 + 雪橇铃滚奏
        var lead = [[72, 0, 0.16], [76, 0.15, 0.16], [79, 0.30, 0.16], [84, 0.45, 0.9]];
        var lower = [67, 72, 76, 79];
        lead.forEach(function (n, i) {
          playBrass(n[0], t + n[1], n[2], 0.062);
          playBrass(lower[i], t + n[1], n[2], 0.034);
        });
        playBass(48, t, 0.42, 0.045, "fx");
        playBass(43, t + 0.30, 0.2, 0.04, "fx");
        playBass(48, t + 0.45, 0.95, 0.05, "fx");
        playPad(CHORDS.C, t + 0.45, 0.95, 0.016, true, "fx");
        playTone(88, t + 0.45, 0.8, 0.035, "fx");
        for (var i = 0; i < 8; i++) playSleigh(t + i * 0.07, 0.9 - i * 0.07, "fx");
      } else {
        duckMusic(0.85, 0.55);
        // 短号角 G C E G，末音下垫 C 和弦 + 高铃一闪
        var notes = [[67, 0, 0.13], [72, 0.11, 0.13], [76, 0.22, 0.13], [79, 0.33, 0.45]];
        notes.forEach(function (n) { playBrass(n[0], t + n[1], n[2], 0.055); });
        playBass(48, t, 0.3, 0.04, "fx");
        playPad(CHORDS.C, t + 0.33, 0.5, 0.013, false, "fx");
        playTone(84, t + 0.33, 0.55, 0.03, "fx");
        playSleigh(t + 0.33, 0.8, "fx");
      }
      return true;
    } catch (e) { return false; }
  }

  // 拾取琶音。step: 连击数（0 起，音高随连击沿 C 大调五声音阶上行、封顶 8），
  // 或 MIDI 数组（自定义，最多 6 音），或 {step:n}/{notes:[...]}。
  // 返回 true=已排程；false=静音/90ms 节流内/无音频/ctx 非 running。跟随静音、共用单 ctx、异常不外抛。
  var PENTA = [0, 2, 4, 7, 9]; // C 大调五声
  function arpeggio(step) {
    try {
      if (muted) return false;
      var notes = null;
      if (Array.isArray(step)) notes = step;
      else if (step && typeof step === "object") notes = Array.isArray(step.notes) ? step.notes : null;
      if (!notes) {
        var s = step && typeof step === "object" ? step.step : step;
        // 封顶 8（最高三音 MIDI 91/93/96）：再高铃铛 5.4 倍泛音冲向 19kHz，
        // 手机喇叭放不出、能放出的也刺耳
        s = Math.max(0, Math.min(8, Math.floor(Number(s) || 0)));
        notes = [0, 1, 2].map(function (i) {
          var degree = s + i;
          return 72 + 12 * Math.floor(degree / 5) + PENTA[degree % 5];
        });
      }
      notes = notes.filter(function (m) { return isFinite(m) && m >= 21 && m <= 108; }).slice(0, 6);
      if (!notes.length) return false;
      if (!ensureContext()) return false;
      resumeContext();
      if (ctx.state !== "running") return false; // 同 fanfare：不在冻结时钟上排音、免延迟补响
      var now = ctx.currentTime;
      if (now - lastArpeggioAt < 0.09) return false; // 90ms 节流：金币串连发不叠爆（每发 12 个振荡器）
      lastArpeggioAt = now;
      pruneNodes();
      var t = now + 0.01;
      notes.forEach(function (midi, i) {
        playTone(midi, t + i * 0.055, 0.38, 0.042 - i * 0.006, "fx");
      });
      return true;
    } catch (e) { return false; }
  }

  var api = {
    startMusic: startMusic,
    stopMusic: stopMusic,
    setMuted: setMuted,
    start: startMusic,
    stop: stopMusic,
    resumeMusic: startMusic, // 取消静音时 app 可补调（等同 startMusic，防叠音已内置）
    fanfare: fanfare,       // 新增：里程碑 fanfare() / 完赛 fanfare("finish")
    arpeggio: arpeggio,     // 新增：拾取 arpeggio(combo)
    // 查询类入口同样永不抛错（S13/T3）：app 在初始化/结算路径裸调用
    // isMuted/getContext，音频是装饰，不许吃启动、不许吃结算
    isPlaying: function () { try { return playing; } catch (e) { return false; } },
    isMuted: function () { try { return muted; } catch (e) { return false; } },
    // 共享唯一的 AudioContext 给 app beep 用（懒创建，失败 null）；接
    // ctx.destination 不受音乐静音影响，接 getDestination() 跟随静音。
    getContext: function () { try { return ensureContext() ? ctx : null; } catch (e) { return null; } },
    getDestination: function () { try { return ensureContext() ? master : null; } catch (e) { return null; } },
    currentSong: function () { try { return SONGS[songIdx].title; } catch (e) { return ""; } }
  };

  global.ArisuMusic = api;
  global.startMusic = startMusic;
  global.stopMusic = stopMusic;
  global.setMuted = setMuted;

  // Node 环境下导出供测试（浏览器里 module 不存在，自动跳过）
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { api: api, SONGS: SONGS, CHORDS: CHORDS };
  }
})(typeof window !== "undefined" ? window : globalThis);
