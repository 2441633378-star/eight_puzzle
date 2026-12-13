/*
 * app.js —— 界面与交互。算法都在 puzzle.js 里，这里只负责把状态画出来、接住点击。
 */
(function () {
  'use strict';

  var P = window.Puzzle;
  var $ = function (id) { return document.getElementById(id); };

  var els = {
    board: $('board'),
    moves: $('moves'),
    timer: $('timer'),
    tag: $('stateTag'),
    solveBtn: $('solveBtn'),
    status: $('solveStatus'),
    shuffleBtn: $('shuffleBtn'),
    resetBtn: $('resetBtn'),
    playBtn: $('playBtn'),
    prevBtn: $('prevBtn'),
    nextBtn: $('nextBtn'),
    speed: $('speed'),
    stepLabel: $('stepLabel'),
    sizeGroup: $('sizeGroup'),
    h: $('h'),
    inv: $('inv'),
    solvable: $('solvable'),
    best: $('best'),
    themeBtn: $('themeBtn')
  };

  // 回放速度：档位 → 每步间隔（毫秒）
  var SPEEDS = { 1: 780, 2: 560, 3: 380, 4: 240, 5: 130 };
  // 打乱时随机走的步数。步数越多越难，4×4 走太多会让搜索变慢
  var SHUFFLE_STEPS = { 3: 18, 4: 26 };

  var S = {
    n: 3,
    state: [],
    tiles: new Map(),
    moves: 0,
    elapsed: 0,
    startedAt: 0,
    tick: 0,
    busy: false,
    playing: false,
    playTimer: 0,
    solution: [],
    base: [],
    step: 0,
    best: {}
  };

  /* ================= 小工具 ================= */

  function fmt(ms) {
    var total = Math.floor(ms / 1000);
    var m = Math.floor(total / 60);
    var s = total % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function setStatus(text, cls) {
    els.status.textContent = text;
    els.status.className = 'status' + (cls ? ' ' + cls : '');
  }

  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* 无痕模式忽略 */ }
  }

  /* ================= 计时 ================= */

  function startTimer() {
    if (S.tick) return;
    S.startedAt = Date.now() - S.elapsed;
    S.tick = setInterval(function () {
      S.elapsed = Date.now() - S.startedAt;
      els.timer.textContent = fmt(S.elapsed);
    }, 200);
  }

  function stopTimer() {
    if (!S.tick) return;
    clearInterval(S.tick);
    S.tick = 0;
    S.elapsed = Date.now() - S.startedAt;
    els.timer.textContent = fmt(S.elapsed);
  }

  function resetTimer() {
    if (S.tick) clearInterval(S.tick);
    S.tick = 0;
    S.elapsed = 0;
    S.startedAt = 0;
    els.timer.textContent = '00:00';
  }

  /* ================= 绘制 ================= */

  function buildTiles() {
    els.board.innerHTML = '';
    els.board.style.setProperty('--n', String(S.n));
    S.tiles.clear();
    var total = S.n * S.n;
    for (var v = 1; v < total; v++) {
      var tile = document.createElement('div');
      tile.className = 'tile';
      tile.dataset.v = String(v);
      var face = document.createElement('i');
      face.textContent = String(v);
      tile.appendChild(face);
      els.board.appendChild(tile);
      S.tiles.set(v, tile);
    }
    fitBoard();
  }

  function fitBoard() {
    var w = els.board.clientWidth || 320;
    els.board.style.setProperty('--tile-font', ((w / S.n) * 0.33).toFixed(1) + 'px');
  }

  function render() {
    var n = S.n;
    for (var i = 0; i < S.state.length; i++) {
      var v = S.state[i];
      if (!v) continue;
      var tile = S.tiles.get(v);
      if (!tile) continue;
      var r = Math.floor(i / n);
      var c = i % n;
      tile.style.transform = 'translate(' + c * 100 + '%, ' + r * 100 + '%)';
    }
    refreshInfo();
  }

  function refreshInfo() {
    var info = P.analyze(S.state);
    els.h.textContent = String(info.h);
    els.inv.textContent = String(info.inversions);
    els.solvable.textContent = info.solvable ? '可解' : '无解';
    els.solvable.className = info.solvable ? 'ok' : 'bad';
    els.moves.textContent = String(S.moves);
  }

  function setTag(solved) {
    els.tag.textContent = solved ? '已完成' : '进行中';
    els.tag.className = 'state-tag' + (solved ? ' ok' : '');
    els.board.classList.toggle('solved', solved);
  }

  function updateBest() {
    var rec = S.best[S.n];
    els.best.textContent = rec ? rec.moves + ' 步 · ' + fmt(rec.ms) : '—';
  }

  /* ================= 回放 ================= */

  function updatePlayer() {
    var len = S.solution.length;
    els.stepLabel.textContent = S.step + ' / ' + len;
    els.playBtn.disabled = len === 0;
    els.prevBtn.disabled = len === 0 || S.step === 0;
    els.nextBtn.disabled = len === 0 || S.step >= len;
    els.playBtn.textContent = S.playing ? '暂停' : (len && S.step >= len ? '重播' : '播放');
  }

  function gotoStep(k) {
    if (!S.solution.length) return;
    k = Math.max(0, Math.min(k, S.solution.length));
    var st = S.base.slice();
    for (var i = 0; i < k; i++) st = P.applyMove(st, S.solution[i]);
    S.state = st;
    S.step = k;
    render();
    updatePlayer();
    if (k === S.solution.length) checkSolved(false);
  }

  function stopPlayback() {
    S.playing = false;
    if (S.playTimer) {
      clearTimeout(S.playTimer);
      S.playTimer = 0;
    }
  }

  function play() {
    if (!S.solution.length || S.playing) return;
    if (S.step >= S.solution.length) gotoStep(0);
    S.playing = true;
    updatePlayer();
    tickPlay();
  }

  function tickPlay() {
    var delay = SPEEDS[Number(els.speed.value)] || 380;
    S.playTimer = setTimeout(function () {
      if (!S.playing) return;
      gotoStep(S.step + 1);
      if (S.step >= S.solution.length) {
        stopPlayback();
        updatePlayer();
      } else {
        tickPlay();
      }
    }, delay);
  }

  function pause() {
    if (!S.playing) return;
    stopPlayback();
    updatePlayer();
  }

  function clearSolution() {
    stopPlayback();
    S.solution = [];
    S.base = [];
    S.step = 0;
    updatePlayer();
  }

  /* ================= 走棋 ================= */

  function canInteract() {
    return !S.busy && !S.playing;
  }

  function swapWithBlank(idx) {
    var z = S.state.indexOf(0);
    var next = S.state.slice();
    next[z] = next[idx];
    next[idx] = 0;
    S.state = next;
    S.moves++;
    startTimer();
    render();
    checkSolved(true);
  }

  function moveBlank(dir) {
    if (!canInteract()) return;
    var next = P.applyMove(S.state, dir);
    if (!next) return;
    S.state = next;
    S.moves++;
    startTimer();
    render();
    checkSolved(true);
  }

  function checkSolved(isManual) {
    if (!P.isSolved(S.state)) return;
    stopTimer();
    setTag(true);
    if (isManual && S.moves > 0) {
      recordBest();
      setStatus('搞定！用了 ' + S.moves + ' 步、' + fmt(S.elapsed) + '。', 'ok');
    }
  }

  function recordBest() {
    var prev = S.best[S.n];
    if (!prev || S.moves < prev.moves || (S.moves === prev.moves && S.elapsed < prev.ms)) {
      S.best[S.n] = { moves: S.moves, ms: S.elapsed };
      writeJSON('puzzle.best', S.best);
      updateBest();
    }
  }

  /* ================= 新局 ================= */

  function newGame(opts) {
    opts = opts || {};
    clearSolution();
    S.state = opts.state || P.shuffle(S.n, SHUFFLE_STEPS[S.n]);
    S.moves = 0;
    resetTimer();
    render();
    setTag(false);
    updateBest();
    if (opts.quiet !== true) setStatus('先把局面打乱，再点求解。', '');
  }

  function setSize(n) {
    S.n = n;
    var buttons = els.sizeGroup.querySelectorAll('button');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle('active', Number(buttons[i].dataset.size) === n);
    }
    buildTiles();
    newGame();
  }

  function setControlsEnabled(on) {
    els.shuffleBtn.disabled = !on;
    els.resetBtn.disabled = !on;
    els.solveBtn.disabled = !on;
    var buttons = els.sizeGroup.querySelectorAll('button');
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = !on;
  }

  /* ================= 求解 ================= */

  function solve() {
    if (S.busy) return;
    if (P.isSolved(S.state)) {
      setStatus('已经是目标状态了，先打乱一下吧。', 'warn');
      return;
    }

    pause();
    S.busy = true;
    setControlsEnabled(false);
    setStatus('正在搜索……', '');
    S.base = S.state.slice();

    P.solveAsync(S.state, {
      onProgress: function (expanded) {
        setStatus('正在搜索…… 已展开 ' + expanded.toLocaleString() + ' 个状态', '');
      }
    }).then(function (res) {
      S.busy = false;
      setControlsEnabled(true);

      if (!res.ok) {
        if (res.reason === 'unsolvable') {
          setStatus('这个局面无论怎么走都还原不了（奇偶性不对），换一个吧。', 'warn');
        } else {
          setStatus('局面太难，搜索到达上限就停了。试试少打乱几步，或者用 3 × 3。', 'warn');
        }
        return;
      }

      S.solution = res.moves;
      S.step = 0;
      updatePlayer();
      setStatus(
        '最短 ' + res.moves.length + ' 步 · 展开 ' + res.expansions.toLocaleString() +
        ' 个状态 · ' + (res.ms / 1000).toFixed(2) + ' 秒',
        'ok'
      );
      gotoStep(0);
      if (res.moves.length) play();
    });
  }

  /* ================= 主题 ================= */

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    els.themeBtn.textContent = theme === 'light' ? '深色' : '浅色';
  }

  /* ================= 事件绑定 ================= */

  els.board.addEventListener('click', function (e) {
    if (!canInteract()) return;
    var tile = e.target.closest('.tile');
    if (!tile) return;
    var v = Number(tile.dataset.v);
    var idx = S.state.indexOf(v);
    var z = S.state.indexOf(0);
    var n = S.n;
    var dist = Math.abs(Math.floor(idx / n) - Math.floor(z / n)) + Math.abs((idx % n) - (z % n));
    if (dist === 1) {
      if (S.solution.length) clearSolution();
      swapWithBlank(idx);
    }
  });

  var KEYMAP = {
    ArrowUp: 'U', ArrowDown: 'D', ArrowLeft: 'L', ArrowRight: 'R',
    w: 'U', s: 'D', a: 'L', d: 'R',
    W: 'U', S: 'D', A: 'L', D: 'R'
  };

  document.addEventListener('keydown', function (e) {
    var dir = KEYMAP[e.key];
    if (!dir) return;
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    e.preventDefault();
    if (S.solution.length && canInteract()) clearSolution();
    moveBlank(dir);
  });

  els.sizeGroup.addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn || S.busy) return;
    var n = Number(btn.dataset.size);
    if (n === S.n) return;
    setSize(n);
  });

  els.shuffleBtn.addEventListener('click', function () {
    if (S.busy) return;
    newGame();
  });

  els.resetBtn.addEventListener('click', function () {
    if (S.busy) return;
    newGame({ state: P.goalState(S.n), quiet: true });
    setStatus('已恢复成目标状态。', '');
  });

  els.solveBtn.addEventListener('click', solve);
  els.playBtn.addEventListener('click', function () {
    if (S.playing) pause(); else play();
  });
  els.prevBtn.addEventListener('click', function () {
    pause();
    gotoStep(S.step - 1);
  });
  els.nextBtn.addEventListener('click', function () {
    pause();
    gotoStep(S.step + 1);
  });

  els.themeBtn.addEventListener('click', function () {
    var next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    applyTheme(next);
    writeJSON('puzzle.theme', next);
  });

  /* ================= 启动 ================= */

  S.best = readJSON('puzzle.best', {});
  applyTheme(readJSON('puzzle.theme', 'dark'));

  setSize(3);
  updatePlayer();

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(fitBoard).observe(els.board);
  } else {
    window.addEventListener('resize', fitBoard);
  }
})();
