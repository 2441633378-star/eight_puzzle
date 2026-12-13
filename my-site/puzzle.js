/*
 * puzzle.js —— 八数码（n×n 滑块拼图）的核心算法。
 *
 * 这个文件不碰 DOM，只做纯计算：
 *   - 状态的移动 / 判定
 *   - 曼哈顿距离、线性冲突启发函数
 *   - 逆序数与可解性判定
 *   - A* 搜索（分片执行，不卡界面）
 *
 * 浏览器里用 <script src="puzzle.js"> 加载后挂在 window.Puzzle 上；
 * Node 里可以直接 require('./puzzle.js') 跑测试。
 */
(function (root) {
  'use strict';

  // 空格（0）移动的方向：U 上 / D 下 / L 左 / R 右
  var DIRS = { U: [-1, 0], D: [1, 0], L: [0, -1], R: [0, 1] };
  var DIR_KEYS = ['U', 'D', 'L', 'R'];
  var OPPOSITE = { U: 'D', D: 'U', L: 'R', R: 'L' };

  function sizeOf(state) {
    return Math.round(Math.sqrt(state.length));
  }

  /** 目标状态：1 2 3 / 4 5 6 / 7 8 0（空格在最后） */
  function goalState(n) {
    var out = new Array(n * n);
    for (var i = 0; i < n * n - 1; i++) out[i] = i + 1;
    out[n * n - 1] = 0;
    return out;
  }

  function isSolved(state) {
    for (var i = 0; i < state.length - 1; i++) {
      if (state[i] !== i + 1) return false;
    }
    return state[state.length - 1] === 0;
  }

  /** 当前局面下，空格能往哪几个方向走 */
  function moves(state) {
    var n = sizeOf(state);
    var z = state.indexOf(0);
    var r = Math.floor(z / n);
    var c = z % n;
    var out = [];
    for (var i = 0; i < DIR_KEYS.length; i++) {
      var d = DIR_KEYS[i];
      var nr = r + DIRS[d][0];
      var nc = c + DIRS[d][1];
      if (nr >= 0 && nr < n && nc >= 0 && nc < n) out.push(d);
    }
    return out;
  }

  /** 把空格朝 d 方向挪一格，返回新局面（不修改原数组）；越界返回 null */
  function applyMove(state, d) {
    var n = sizeOf(state);
    var delta = DIRS[d];
    if (!delta) throw new Error('未知方向: ' + d);
    var z = state.indexOf(0);
    var r = Math.floor(z / n);
    var c = z % n;
    var nr = r + delta[0];
    var nc = c + delta[1];
    if (nr < 0 || nr >= n || nc < 0 || nc >= n) return null;
    var t = nr * n + nc;
    var next = state.slice();
    next[z] = next[t];
    next[t] = 0;
    return next;
  }

  /** 曼哈顿距离：每个数字离它该去的位置差了几行几列 */
  function manhattan(state) {
    var n = sizeOf(state);
    var total = 0;
    for (var i = 0; i < state.length; i++) {
      var v = state[i];
      if (!v) continue;
      var gr = Math.floor((v - 1) / n);
      var gc = (v - 1) % n;
      total += Math.abs(gr - Math.floor(i / n)) + Math.abs(gc - (i % n));
    }
    return total;
  }

  /** 线性冲突：同一行（列）里两个数字互相挡路，各多算 2 步 */
  function linearConflict(state) {
    var n = sizeOf(state);
    var extra = 0;
    var i, j;

    for (var r = 0; r < n; r++) {
      var row = [];
      for (var c = 0; c < n; c++) {
        var v = state[r * n + c];
        if (v && Math.floor((v - 1) / n) === r) row.push((v - 1) % n);
      }
      for (i = 0; i < row.length; i++) {
        for (j = i + 1; j < row.length; j++) {
          if (row[i] > row[j]) extra += 2;
        }
      }
    }

    for (var cc = 0; cc < n; cc++) {
      var col = [];
      for (var rr = 0; rr < n; rr++) {
        var w = state[rr * n + cc];
        if (w && (w - 1) % n === cc) col.push(Math.floor((w - 1) / n));
      }
      for (i = 0; i < col.length; i++) {
        for (j = i + 1; j < col.length; j++) {
          if (col[i] > col[j]) extra += 2;
        }
      }
    }
    return extra;
  }

  /** 启发函数 h(n)：曼哈顿 + 线性冲突（一致，所以 A* 保证最优） */
  function heuristic(state) {
    return manhattan(state) + linearConflict(state);
  }

  /** 逆序数：忽略空格，数前面比后面大的对数 */
  function inversions(state) {
    var a = [];
    for (var i = 0; i < state.length; i++) if (state[i]) a.push(state[i]);
    var inv = 0;
    for (var p = 0; p < a.length; p++) {
      for (var q = p + 1; q < a.length; q++) {
        if (a[p] > a[q]) inv++;
      }
    }
    return inv;
  }

  /**
   * 可解性：把空格一路挪到右下角，过程中数字相对顺序（逆序数奇偶）不变。
   * 奇数阶：逆序数为偶数则可解；
   * 偶数阶：还要看空格所在行（从下往上数第几行）。
   */
  function isSolvable(state) {
    var n = sizeOf(state);
    var inv = inversions(state);
    if (n % 2 === 1) return inv % 2 === 0;
    var blankRowFromBottom = n - Math.floor(state.indexOf(0) / n);
    return (inv + blankRowFromBottom) % 2 === 1;
  }

  /** 一次性拿到界面要显示的所有指标 */
  function analyze(state) {
    var n = sizeOf(state);
    var m = manhattan(state);
    var lc = linearConflict(state);
    return {
      n: n,
      manhattan: m,
      linearConflict: lc,
      h: m + lc,
      inversions: inversions(state),
      solvable: isSolvable(state),
      solved: isSolved(state)
    };
  }

  /** 从目标状态随机走 steps 步，得到一个一定可解的局面 */
  function randomWalk(n, steps, rng) {
    rng = rng || Math.random;
    var state = goalState(n);
    var prev = null;
    for (var i = 0; i < steps; i++) {
      var opts = moves(state).filter(function (d) { return d !== OPPOSITE[prev]; });
      var d = opts[Math.floor(rng() * opts.length)];
      state = applyMove(state, d);
      prev = d;
    }
    return state;
  }

  /** 打乱：保证可解，且不和目标状态重合 */
  function shuffle(n, steps, rng) {
    steps = steps || n * n * 3;
    var state;
    var guard = 0;
    do {
      state = randomWalk(n, steps, rng);
      guard++;
    } while (isSolved(state) && guard < 50);
    return state;
  }

  /* ---------------- 最小堆：A* 的开放列表 ---------------- */
  function MinHeap(cmp) {
    this.items = [];
    this.cmp = cmp;
  }
  MinHeap.prototype.size = function () { return this.items.length; };
  MinHeap.prototype.push = function (x) {
    var a = this.items;
    a.push(x);
    var i = a.length - 1;
    while (i > 0) {
      var p = (i - 1) >> 1;
      if (this.cmp(a[i], a[p]) >= 0) break;
      var t = a[i]; a[i] = a[p]; a[p] = t;
      i = p;
    }
  };
  MinHeap.prototype.pop = function () {
    var a = this.items;
    var top = a[0];
    var last = a.pop();
    if (a.length) {
      a[0] = last;
      var i = 0;
      for (;;) {
        var l = i * 2 + 1;
        var r = l + 1;
        var m = i;
        if (l < a.length && this.cmp(a[l], a[m]) < 0) m = l;
        if (r < a.length && this.cmp(a[r], a[m]) < 0) m = r;
        if (m === i) break;
        var t = a[i]; a[i] = a[m]; a[m] = t;
        i = m;
      }
    }
    return top;
  };

  /**
   * A* 搜索。分成 10ms 左右的小片执行，每片之间 setTimeout(0) 让出主线程，
   * 这样 4×4 求解时页面不会卡死，还能实时显示搜索进度。
   *
   * resolve({ ok: true, moves: [...], expansions, ms })
   * resolve({ ok: false, reason: 'limit' | 'exhausted', expansions })
   */
  function solveAsync(start, options) {
    options = options || {};
    var n = sizeOf(start);
    var onProgress = options.onProgress || function () {};
    var maxExpansions = options.maxExpansions || (n <= 3 ? 400000 : 600000);
    var maxMs = options.maxMs || (n <= 3 ? 10000 : 20000);
    var sliceMs = options.sliceMs || 10;

    return new Promise(function (resolve) {
      if (isSolved(start)) {
        resolve({ ok: true, moves: [], expansions: 0, ms: 0 });
        return;
      }
      if (!isSolvable(start)) {
        resolve({ ok: false, reason: 'unsolvable', expansions: 0 });
        return;
      }

      var goalKey = goalState(n).join(',');
      var startKey = start.join(',');
      var t0 = Date.now();
      var gScore = new Map([[startKey, 0]]);
      var parent = new Map();
      var heap = new MinHeap(function (a, b) { return a.f - b.f || a.h - b.h; });
      var h0 = heuristic(start);
      heap.push({ key: startKey, g: 0, h: h0, f: h0 });
      var expansions = 0;
      var done = false;

      function finish(res) {
        if (done) return;
        done = true;
        resolve(res);
      }

      function rebuild(key) {
        var path = [];
        var cur = key;
        while (cur !== startKey) {
          var p = parent.get(cur);
          path.push(p[1]);
          cur = p[0];
        }
        path.reverse();
        return path;
      }

      function tick() {
        if (done) return;
        var sliceEnd = Date.now() + sliceMs;
        while (heap.size()) {
          if (Date.now() > sliceEnd) {
            onProgress(expansions);
            setTimeout(tick, 0);
            return;
          }
          var node = heap.pop();
          // 同一个状态可能被压进来多次，旧的 g 值更大就跳过
          if (gScore.get(node.key) !== node.g) continue;

          if (node.key === goalKey) {
            finish({ ok: true, moves: rebuild(node.key), expansions: expansions, ms: Date.now() - t0 });
            return;
          }

          expansions++;
          if (expansions > maxExpansions || Date.now() - t0 > maxMs) {
            finish({ ok: false, reason: 'limit', expansions: expansions });
            return;
          }

          var st = node.key.split(',').map(Number);
          var z = st.indexOf(0);
          var zr = Math.floor(z / n);
          var zc = z % n;
          var dirs = moves(st);

          for (var i = 0; i < dirs.length; i++) {
            var d = dirs[i];
            var t = (zr + DIRS[d][0]) * n + (zc + DIRS[d][1]);
            var child = st.slice();
            child[z] = child[t];
            child[t] = 0;

            var key = child.join(',');
            var g = node.g + 1;
            var known = gScore.get(key);
            if (known !== undefined && known <= g) continue;

            gScore.set(key, g);
            parent.set(key, [node.key, d]);
            var h = heuristic(child);
            heap.push({ key: key, g: g, h: h, f: g + h });
          }
        }
        finish({ ok: false, reason: 'exhausted', expansions: expansions });
      }

      setTimeout(tick, 0);
    });
  }

  var api = {
    DIRS: DIRS,
    DIR_KEYS: DIR_KEYS,
    sizeOf: sizeOf,
    goalState: goalState,
    isSolved: isSolved,
    moves: moves,
    applyMove: applyMove,
    manhattan: manhattan,
    linearConflict: linearConflict,
    heuristic: heuristic,
    inversions: inversions,
    isSolvable: isSolvable,
    analyze: analyze,
    randomWalk: randomWalk,
    shuffle: shuffle,
    solveAsync: solveAsync,
    MinHeap: MinHeap
  };

  root.Puzzle = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
