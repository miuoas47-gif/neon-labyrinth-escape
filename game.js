"use strict";
/* ============================================================
   NEON LABYRINTH — Escape the Grid
   A seeded procedural maze game. No dependencies.
   Gather every shard to open the portal; wraiths hunt you
   with real BFS pathfinding through the maze.
   ============================================================ */

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const mini = document.getElementById("minimap");
const mctx = mini.getContext("2d");
const W = canvas.width, H = canvas.height;
const $ = (id) => document.getElementById(id);

/* ---------------- Seeded RNG (deterministic mazes) ---------------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- Difficulty ---------------- */
const DIFFICULTY = {
  easy:   { label: "Easy",   wraithSpeed: 2.55, lives: 4, timeBonus: 35, scoreMul: 1 },
  normal: { label: "Normal", wraithSpeed: 3.25, lives: 3, timeBonus: 0,  scoreMul: 1.5 },
  hard:   { label: "Hard",   wraithSpeed: 3.95, lives: 3, timeBonus: -15, scoreMul: 2.5 },
};

/* ---------------- Sound (WebAudio synth, no files) ---------------- */
const Sound = {
  ctx: null, master: null,
  muted: localStorage.getItem("neon-labyrinth-muted") === "1",
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
  },
  tone(freq, dur, type = "sine", vol = 0.22, slideTo = null, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  },
  click()  { this.tone(660, 0.07, "triangle", 0.14); },
  shard(n) { const base = 523 * Math.pow(2, n / 6); this.tone(base, 0.16, "sine", 0.24); this.tone(base * 1.5, 0.22, "sine", 0.18, null, 0.06); },
  portal() { [392, 523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.3, "triangle", 0.2, null, i * 0.09)); },
  hit()    { this.tone(220, 0.35, "sawtooth", 0.24, 55); this.tone(110, 0.4, "square", 0.14, 40, 0.03); },
  dash()   { this.tone(300, 0.16, "sine", 0.12, 900); },
  tick()   { this.tone(990, 0.05, "square", 0.07); },
  win()    { [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.34, "triangle", 0.22, null, i * 0.13)); },
  lose()   { [392, 370, 349, 262].forEach((f, i) => this.tone(f, 0.4, "triangle", 0.2, null, i * 0.18)); },
  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem("neon-labyrinth-muted", this.muted ? "1" : "0");
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  },
};

/* ---------------- Maze generation ----------------
   Recursive-backtracker perfect maze, then a few walls are
   knocked down ("braiding") so chases have escape loops.   */
function generateMaze(cols, rows, rng) {
  const cells = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++)
      cells.push({ x, y, walls: { n: true, e: true, s: true, w: true }, seen: false });
  const at = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows) ? null : cells[y * cols + x];
  const stack = [at(0, 0)];
  stack[0].seen = true;
  const DIRS = [
    { dx: 0, dy: -1, wall: "n", opp: "s" }, { dx: 1, dy: 0, wall: "e", opp: "w" },
    { dx: 0, dy: 1, wall: "s", opp: "n" },  { dx: -1, dy: 0, wall: "w", opp: "e" },
  ];
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const options = DIRS
      .map((d) => ({ d, next: at(cur.x + d.dx, cur.y + d.dy) }))
      .filter((o) => o.next && !o.next.seen);
    if (!options.length) { stack.pop(); continue; }
    const { d, next } = options[Math.floor(rng() * options.length)];
    cur.walls[d.wall] = false; next.walls[d.opp] = false;
    next.seen = true; stack.push(next);
  }
  // Braid: remove ~9% of remaining interior walls to create loops.
  for (const c of cells) {
    for (const d of DIRS) {
      const n = at(c.x + d.dx, c.y + d.dy);
      if (n && c.walls[d.wall] && rng() < 0.09) { c.walls[d.wall] = false; n.walls[d.opp] = false; }
    }
  }
  return { cols, rows, cells, at };
}

/* BFS shortest path between cells; returns list of cells (start..goal). */
function bfsPath(maze, sx, sy, gx, gy) {
  const key = (x, y) => y * maze.cols + x;
  const prev = new Map([[key(sx, sy), null]]);
  const queue = [[sx, sy]];
  const DIRS = [
    { dx: 0, dy: -1, wall: "n" }, { dx: 1, dy: 0, wall: "e" },
    { dx: 0, dy: 1, wall: "s" },  { dx: -1, dy: 0, wall: "w" },
  ];
  while (queue.length) {
    const [x, y] = queue.shift();
    if (x === gx && y === gy) break;
    const cell = maze.at(x, y);
    for (const d of DIRS) {
      const nx = x + d.dx, ny = y + d.dy;
      if (!cell.walls[d.wall] && maze.at(nx, ny) && !prev.has(key(nx, ny))) {
        prev.set(key(nx, ny), [x, y]); queue.push([nx, ny]);
      }
    }
  }
  if (!prev.has(key(gx, gy))) return [];
  const path = [];
  let cur = [gx, gy];
  while (cur) { path.push(cur); cur = prev.get(key(cur[0], cur[1])); }
  return path.reverse();
}
/* BFS distance field from a cell (for placing shards/portal far away). */
function bfsDistances(maze, sx, sy) {
  const dist = new Array(maze.cols * maze.rows).fill(-1);
  const queue = [[sx, sy]]; dist[sy * maze.cols + sx] = 0;
  const DIRS = [
    { dx: 0, dy: -1, wall: "n" }, { dx: 1, dy: 0, wall: "e" },
    { dx: 0, dy: 1, wall: "s" },  { dx: -1, dy: 0, wall: "w" },
  ];
  while (queue.length) {
    const [x, y] = queue.shift();
    const cell = maze.at(x, y);
    for (const d of DIRS) {
      const nx = x + d.dx, ny = y + d.dy;
      if (!cell.walls[d.wall] && maze.at(nx, ny) && dist[ny * maze.cols + nx] < 0) {
        dist[ny * maze.cols + nx] = dist[y * maze.cols + x] + 1;
        queue.push([nx, ny]);
      }
    }
  }
  return dist;
}

/* ---------------- Game state ---------------- */
const G = {
  state: "menu",           // menu | playing | paused | clear | over
  difficulty: "normal",
  level: 1, score: 0, lives: 3,
  best: Number(localStorage.getItem("neon-labyrinth-best") || 0),
  maze: null, tile: 32, ox: 0, oy: 0,
  player: null, wraiths: [], shards: [], portal: null, portalOpen: false,
  shardsGot: 0, timeLeft: 90, hints: 3, hintPath: [], hintUntil: 0,
  particles: [], floaters: [], trail: [], visited: new Set(),
  shake: 0, flash: 0, elapsed: 0, levelTime: 0, seed: 1337,
  dashCd: 0, invulnUntil: 0, lastTickSecond: -1,
};
const keys = new Set();
const touchDir = { x: 0, y: 0 };

function levelSpec(level) {
  return {
    cols: Math.min(13 + level * 2, 31),          // 15, 17, 19 … cells wide
    rows: Math.min(9 + level * 2, 21),           // 11, 13, 15 … cells tall
    shards: Math.min(2 + level, 8),
    wraiths: level >= 4 ? 3 : level >= 2 ? 2 : 1,
    time: 75 + level * 15,
  };
}

/* Build a level. Coordinates are in "cell units": cell (x,y) centre = (x+.5, y+.5). */
function buildLevel(level, seed) {
  const spec = levelSpec(level);
  const rng = mulberry32(seed * 7919 + level * 104729);
  const maze = generateMaze(spec.cols, spec.rows, rng);
  G.maze = maze; G.seed = seed;
  G.tile = Math.min((W - 36) / spec.cols, (H - 36) / spec.rows);
  G.ox = (W - G.tile * spec.cols) / 2;
  G.oy = (H - G.tile * spec.rows) / 2;

  const start = { x: 0, y: spec.rows - 1 };
  const dist = bfsDistances(maze, start.x, start.y);
  const ranked = maze.cells
    .map((c) => ({ x: c.x, y: c.y, d: dist[c.y * spec.cols + c.x] }))
    .sort((a, b) => b.d - a.d);

  // Portal: the single farthest cell from the start.
  G.portal = { x: ranked[0].x, y: ranked[0].y };
  G.portalOpen = false;

  // Shards: far-flung cells, spread apart from each other.
  G.shards = []; G.shardsGot = 0;
  const pool = ranked.slice(1, Math.floor(ranked.length * 0.55));
  for (const cand of pool) {
    if (G.shards.length >= spec.shards) break;
    const far = G.shards.every((s) => Math.abs(s.x - cand.x) + Math.abs(s.y - cand.y) >= 5);
    if (far && rng() < 0.85) G.shards.push({ x: cand.x, y: cand.y, got: false, phase: rng() * 6.28 });
  }
  while (G.shards.length < spec.shards && pool.length) {
    const c = pool.splice(Math.floor(rng() * pool.length), 1)[0];
    if (!G.shards.some((s) => s.x === c.x && s.y === c.y))
      G.shards.push({ x: c.x, y: c.y, got: false, phase: rng() * 6.28 });
  }

  G.player = { x: start.x + 0.5, y: start.y + 0.5, vx: 0, vy: 0, face: 1, moving: false };
  G.startCell = start;

  // Wraiths spawn far from the player, in different corners.
  const corners = [
    { x: spec.cols - 1, y: 0 }, { x: spec.cols - 1, y: spec.rows - 1 },
    { x: 0, y: 0 }, { x: Math.floor(spec.cols / 2), y: 0 },
  ];
  G.wraiths = corners.slice(0, spec.wraiths).map((c, i) => ({
    x: c.x + 0.5, y: c.y + 0.5, path: [], repath: 1.4 + i * 0.35, // grace period
    speedJitter: 0.92 + rng() * 0.16, phase: rng() * 6.28, wander: null,
  }));

  G.timeLeft = spec.time + DIFFICULTY[G.difficulty].timeBonus;
  G.hints = 3; G.hintPath = []; G.hintUntil = 0;
  G.particles = []; G.floaters = []; G.trail = []; G.visited = new Set();
  G.levelTime = 0; G.dashCd = 0; G.invulnUntil = 0; G.lastTickSecond = -1;
  updateHud();
  $("foot-seed").textContent = "Seed #" + seed + " · Level " + level;
}

/* ---------------- HUD / overlays ---------------- */
function hearts(n) { return "♥".repeat(Math.max(0, n)) || "—"; }
function updateHud() {
  $("hud-level").textContent = G.level;
  $("hud-score").textContent = G.score.toLocaleString();
  $("hud-shards").textContent = G.shardsGot + "/" + G.shards.length;
  $("hud-lives").textContent = hearts(G.lives);
  $("hud-best").textContent = Math.max(G.best, G.score).toLocaleString();
  const t = Math.max(0, Math.ceil(G.timeLeft));
  const el = $("hud-time");
  el.textContent = t;
  el.classList.toggle("danger", G.state === "playing" && t <= 10);
}
let toastTimer = 0;
function toast(msg, ms = 1900) {
  const el = $("toast");
  el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}
function show(id) { $(id).classList.remove("hidden"); }
function hide(id) { $(id).classList.add("hidden"); }

function saveBest() {
  if (G.score > G.best) {
    G.best = G.score;
    localStorage.setItem("neon-labyrinth-best", String(G.best));
  }
}

/* ---------------- Flow ---------------- */
function startGame() {
  Sound.ensure(); Sound.click();
  G.level = 1; G.score = 0;
  G.lives = DIFFICULTY[G.difficulty].lives;
  buildLevel(1, 1337 + Math.floor(Math.random() * 90000));
  G.state = "playing";
  hide("menu"); hide("endcard"); hide("pause");
  toast("◆ Collect " + G.shards.length + " shards!");
  updateHud();
}
function nextLevel() {
  Sound.click();
  G.level += 1;
  buildLevel(G.level, G.seed + 1);
  G.state = "playing";
  hide("endcard");
  toast("Level " + G.level + " — the maze grows…");
  updateHud();
}
function toMenu() {
  Sound.click();
  G.state = "menu"; G.level = 1; G.score = 0;
  G.lives = DIFFICULTY[G.difficulty].lives;
  buildLevel(1, 1337);
  hide("pause"); hide("endcard"); show("menu");
  $("menu-best").textContent = G.best > 0 ? "🏆 Best score: " + G.best.toLocaleString() : "";
  updateHud();
}
function pauseGame(on) {
  if (on && G.state === "playing") { G.state = "paused"; show("pause"); }
  else if (!on && G.state === "paused") { G.state = "playing"; hide("pause"); }
}
function levelClear() {
  const timeBonus = Math.round(Math.max(0, G.timeLeft) * 10 * DIFFICULTY[G.difficulty].scoreMul);
  const clearBonus = Math.round(250 * G.level * DIFFICULTY[G.difficulty].scoreMul);
  G.score += timeBonus + clearBonus;
  saveBest(); Sound.win(); burst(G.portal.x + 0.5, G.portal.y + 0.5, "#22e6ff", 90);
  G.state = "clear";
  $("end-eyebrow").textContent = "✦ LEVEL " + G.level + " CLEAR ✦";
  $("end-title").textContent = "You escaped! 🌀";
  $("end-text").innerHTML = "The portal spits you out one maze deeper.<br>The wraiths are already sniffing the trail…";
  $("end-stats").innerHTML =
    "<div><label>SCORE</label><strong>" + G.score.toLocaleString() + "</strong></div>" +
    "<div><label>TIME BONUS</label><strong>+" + timeBonus + "</strong></div>" +
    "<div><label>CLEAR BONUS</label><strong>+" + clearBonus + "</strong></div>" +
    "<div><label>LIVES</label><strong>" + hearts(G.lives) + "</strong></div>";
  $("btn-next").classList.remove("hidden");
  $("btn-retry").classList.add("hidden");
  show("endcard"); updateHud();
}
function gameOver(reason) {
  saveBest(); Sound.lose();
  G.state = "over";
  $("end-eyebrow").textContent = "✦ THE MAZE WINS ✦";
  $("end-title").textContent = "Game over";
  $("end-text").innerHTML = reason + "<br>You reached <b>level " + G.level + "</b> on " +
    DIFFICULTY[G.difficulty].label + " difficulty.";
  $("end-stats").innerHTML =
    "<div><label>SCORE</label><strong>" + G.score.toLocaleString() + "</strong></div>" +
    "<div><label>BEST</label><strong>" + G.best.toLocaleString() + "</strong></div>" +
    "<div><label>LEVEL</label><strong>" + G.level + "</strong></div>";
  $("btn-next").classList.add("hidden");
  $("btn-retry").classList.remove("hidden");
  show("endcard"); updateHud();
}
function loseLife(reason) {
  G.lives -= 1; G.shake = 14; G.flash = 0.55;
  Sound.hit(); burst(G.player.x, G.player.y, "#ff2e9a", 42);
  updateHud();
  if (G.lives <= 0) { gameOver(reason); return; }
  toast(reason + "  " + hearts(G.lives) + " left", 2200);
  // Respawn at the start; wraiths keep their positions but get a brief stun.
  G.player.x = G.startCell.x + 0.5; G.player.y = G.startCell.y + 0.5;
  G.player.vx = G.player.vy = 0;
  G.invulnUntil = G.elapsed + 2.2;
  for (const w of G.wraiths) { w.path = []; w.repath = 1.1; }
  if (G.timeLeft < 20) G.timeLeft = 20;
}

/* ---------------- Particles & floating text ---------------- */
function burst(cx, cy, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 3.4;
    G.particles.push({
      x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.6,
      life: 0.55 + Math.random() * 0.7, maxLife: 1.25,
      size: 2 + Math.random() * 4, color,
    });
  }
}
function floater(cx, cy, text, color) {
  G.floaters.push({ x: cx, y: cy, text, color, life: 1.15 });
}

/* ---------------- Collision: circle vs wall segments ---------------- */
function resolveWalls(p, r) {
  const maze = G.maze;
  for (let iter = 0; iter < 3; iter++) {
    const cx = Math.floor(p.x), cy = Math.floor(p.y);
    for (let y = cy - 1; y <= cy + 1; y++) {
      for (let x = cx - 1; x <= cx + 1; x++) {
        const cell = maze.at(x, y);
        if (!cell) continue;
        const segs = [];
        if (cell.walls.n) segs.push([x, y, x + 1, y]);
        if (cell.walls.s) segs.push([x, y + 1, x + 1, y + 1]);
        if (cell.walls.w) segs.push([x, y, x, y + 1]);
        if (cell.walls.e) segs.push([x + 1, y, x + 1, y + 1]);
        for (const [x1, y1, x2, y2] of segs) {
          const dx = x2 - x1, dy = y2 - y1;
          const t = Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / (dx * dx + dy * dy)));
          const qx = x1 + dx * t, qy = y1 + dy * t;
          let ex = p.x - qx, ey = p.y - qy;
          const d = Math.hypot(ex, ey);
          if (d < r) {
            if (d < 1e-6) { ex = 0; ey = -1; }
            else { ex /= d; ey /= d; }
            p.x = qx + ex * r; p.y = qy + ey * r;
          }
        }
      }
    }
  }
  p.x = Math.max(r, Math.min(maze.cols - r, p.x));
  p.y = Math.max(r, Math.min(maze.rows - r, p.y));
}

/* ---------------- Hint ---------------- */
function useHint() {
  if (G.state !== "playing") return;
  if (G.hints <= 0) { toast("No hints left this level!"); return; }
  const p = G.player;
  let target = G.portalOpen ? G.portal : null;
  if (!target) {
    let bestD = Infinity;
    for (const s of G.shards) {
      if (s.got) continue;
      const path = bfsPath(G.maze, Math.floor(p.x), Math.floor(p.y), s.x, s.y);
      if (path.length && path.length < bestD) { bestD = path.length; target = s; G.hintPath = path; }
    }
  }
  if (target === G.portal)
    G.hintPath = bfsPath(G.maze, Math.floor(p.x), Math.floor(p.y), G.portal.x, G.portal.y);
  if (G.hintPath.length) {
    G.hints -= 1; G.hintUntil = G.elapsed + 2.6;
    Sound.tone(880, 0.14, "triangle", 0.14); Sound.tone(1175, 0.18, "triangle", 0.12, null, 0.08);
    toast("✦ Path revealed — " + G.hints + " hint" + (G.hints === 1 ? "" : "s") + " left", 1400);
  }
}

/* ---------------- Update ---------------- */
let portalToastAt = -9;
function update(dt) {
  G.elapsed += dt;
  // Particles & floaters always animate (menu looks alive too).
  for (const pt of G.particles) {
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 2.2 * dt; pt.life -= dt;
  }
  G.particles = G.particles.filter((p) => p.life > 0);
  for (const f of G.floaters) { f.y -= dt * 0.85; f.life -= dt; }
  G.floaters = G.floaters.filter((f) => f.life > 0);
  G.shake = Math.max(0, G.shake - dt * 42);
  G.flash = Math.max(0, G.flash - dt * 1.6);

  if (G.state === "menu") { updateWraiths(dt, true); return; }
  if (G.state !== "playing") return;

  G.levelTime += dt;
  G.timeLeft -= dt;
  const sec = Math.ceil(G.timeLeft);
  if (sec <= 10 && sec > 0 && sec !== G.lastTickSecond) { G.lastTickSecond = sec; Sound.tick(); }
  if (G.timeLeft <= 0) {
    loseLife("⏰ Time's up!");
    if (G.state === "playing") G.timeLeft = Math.max(G.timeLeft, 45);
    updateHud(); return;
  }

  /* --- Player movement (smooth, analog-feel) --- */
  let ix = (keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0) + touchDir.x;
  let iy = (keys.has("down") ? 1 : 0) - (keys.has("up") ? 1 : 0) + touchDir.y;
  const mag = Math.hypot(ix, iy);
  if (mag > 1) { ix /= mag; iy /= mag; }
  const p = G.player;
  p.moving = mag > 0.05;
  if (ix !== 0) p.face = ix > 0 ? 1 : -1;

  G.dashCd = Math.max(0, G.dashCd - dt);
  if ((keys.has("dash") || touchDir.dash) && G.dashCd <= 0 && p.moving) {
    G.dashTime = 0.19; G.dashCd = 1.5; Sound.dash();
    burst(p.x, p.y, "#22e6ff", 10);
  }
  G.dashTime = Math.max(0, (G.dashTime || 0) - dt);
  const speed = 5.4 * (G.dashTime > 0 ? 1.95 : 1);
  const accel = 1 - Math.pow(0.0001, dt); // frame-rate independent smoothing
  p.vx += (ix * speed - p.vx) * accel;
  p.vy += (iy * speed - p.vy) * accel;
  p.x += p.vx * dt; p.y += p.vy * dt;
  resolveWalls(p, 0.30);

  // Trail + visited breadcrumbs
  G.trail.push({ x: p.x, y: p.y, life: 0.42 });
  if (G.trail.length > 42) G.trail.shift();
  for (const t of G.trail) t.life -= dt;
  G.trail = G.trail.filter((t) => t.life > 0);
  G.visited.add(Math.floor(p.y) * G.maze.cols + Math.floor(p.x));

  /* --- Shards --- */
  for (const s of G.shards) {
    if (s.got) continue;
    if (Math.hypot(p.x - (s.x + 0.5), p.y - (s.y + 0.5)) < 0.48) {
      s.got = true; G.shardsGot += 1;
      const pts = Math.round(100 * DIFFICULTY[G.difficulty].scoreMul);
      G.score += pts;
      Sound.shard(G.shardsGot);
      burst(s.x + 0.5, s.y + 0.5, "#ffd34d", 26);
      floater(s.x + 0.5, s.y + 0.2, "+" + pts, "#ffd34d");
      if (G.shardsGot >= G.shards.length && !G.portalOpen) {
        G.portalOpen = true; Sound.portal();
        burst(G.portal.x + 0.5, G.portal.y + 0.5, "#6fffc9", 60);
        toast("🌀 PORTAL OPEN — escape!", 2400);
      } else {
        toast("◆ Shard " + G.shardsGot + "/" + G.shards.length, 1100);
      }
      updateHud();
    }
  }

  /* --- Portal --- */
  const pd = Math.hypot(p.x - (G.portal.x + 0.5), p.y - (G.portal.y + 0.5));
  if (pd < 0.5) {
    if (G.portalOpen) { levelClear(); return; }
    if (G.elapsed - portalToastAt > 2.4) {
      portalToastAt = G.elapsed;
      toast("🔒 Sealed — " + (G.shards.length - G.shardsGot) + " shard(s) to go", 1600);
      Sound.tone(196, 0.2, "square", 0.1);
    }
  }

  /* --- Wraiths --- */
  updateWraiths(dt, false);
  if (G.elapsed > G.invulnUntil) {
    for (const w of G.wraiths) {
      if (Math.hypot(p.x - w.x, p.y - w.y) < 0.54) {
        loseLife("👻 A wraith caught you!");
        break;
      }
    }
  }
  $("dash-fill").style.width = ((1 - G.dashCd / 1.5) * 100).toFixed(0) + "%";
  updateHud();
}

function updateWraiths(dt, wandering) {
  const base = DIFFICULTY[G.difficulty].wraithSpeed + Math.min(0.85, (G.level - 1) * 0.09);
  for (const w of G.wraiths) {
    w.repath -= dt;
    if (w.repath <= 0) {
      w.repath = 0.32;
      let gx, gy;
      if (wandering) {
        if (!w.wander || (Math.floor(w.x) === w.wander[0] && Math.floor(w.y) === w.wander[1]))
          w.wander = [Math.floor(Math.random() * G.maze.cols), Math.floor(Math.random() * G.maze.rows)];
        [gx, gy] = w.wander;
      } else {
        gx = Math.floor(G.player.x); gy = Math.floor(G.player.y);
      }
      w.path = bfsPath(G.maze, Math.floor(w.x), Math.floor(w.y), gx, gy).slice(1);
    }
    if (!w.path.length) continue;
    const [tx, ty] = w.path[0];
    const dx = tx + 0.5 - w.x, dy = ty + 0.5 - w.y;
    const d = Math.hypot(dx, dy);
    const sp = (wandering ? 1.7 : base) * w.speedJitter;
    if (d < 0.06) { w.path.shift(); continue; }
    const step = Math.min(d, sp * dt);
    w.x += (dx / d) * step; w.y += (dy / d) * step;
    w.face = dx >= 0 ? 1 : -1;
  }
}

/* ---------------- Rendering ---------------- */
function px(cx) { return G.ox + cx * G.tile; }
function py(cy) { return G.oy + cy * G.tile; }

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function draw() {
  const t = G.elapsed, maze = G.maze, tile = G.tile;
  ctx.clearRect(0, 0, W, H);

  // Backdrop: deep-space gradient + drifting nebula blobs + starfield
  const bg = ctx.createRadialGradient(W / 2, H / 2, 80, W / 2, H / 2, 720);
  bg.addColorStop(0, "#101a4d"); bg.addColorStop(0.55, "#0a1030"); bg.addColorStop(1, "#05081a");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 3; i++) {
    const nx = W * (0.22 + 0.28 * i) + Math.sin(t * 0.11 + i * 2.1) * 46;
    const ny = H * (0.3 + 0.22 * i) + Math.cos(t * 0.09 + i * 1.7) * 34;
    const ng = ctx.createRadialGradient(nx, ny, 0, nx, ny, 250);
    const cols = ["rgba(139,92,255,.20)", "rgba(34,230,255,.15)", "rgba(255,46,154,.16)"];
    ng.addColorStop(0, cols[i]); ng.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = ng; ctx.fillRect(0, 0, W, H);
  }
  ctx.fillStyle = "rgba(200,230,255,.75)";
  for (let i = 0; i < 90; i++) {
    const sx = (i * 173.3) % W, sy = (i * 97.7) % H;
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 1.4 + i));
    ctx.globalAlpha = tw * 0.8;
    ctx.fillRect(sx, sy, i % 7 === 0 ? 2.4 : 1.4, i % 7 === 0 ? 2.4 : 1.4);
  }
  ctx.globalAlpha = 1;

  ctx.save();
  if (G.shake > 0)
    ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);

  // Floor: checkerboard cells, visited cells glow faintly
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      const visited = G.visited.has(y * maze.cols + x);
      ctx.fillStyle = visited
        ? "rgba(34,230,255,.13)"
        : ((x + y) % 2 ? "rgba(24,36,92,.55)" : "rgba(16,26,72,.55)");
      ctx.fillRect(px(x), py(y), tile, tile);
    }
  }

  // Hint path: marching golden dots
  if (G.hintPath.length && t < G.hintUntil) {
    ctx.save();
    G.hintPath.forEach(([x, y], i) => {
      const pulse = 0.55 + 0.45 * Math.sin(t * 7 - i * 0.55);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = "#ffd34d";
      ctx.shadowColor = "#ffd34d"; ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(px(x + 0.5), py(y + 0.5), tile * 0.11, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }

  drawPortal(t);
  for (const s of G.shards) if (!s.got) drawShard(s, t);

  // Walls: thick neon bars with a hue sweep across the maze.
  // Drawn as one pass of glow + one of bright core; each shared
  // wall is drawn once (north & west of every cell + outer rim).
  const wallSegs = [];
  for (const c of maze.cells) {
    if (c.walls.n) wallSegs.push([c.x, c.y, c.x + 1, c.y]);
    if (c.walls.w) wallSegs.push([c.x, c.y, c.x, c.y + 1]);
    if (c.y === maze.rows - 1 && c.walls.s) wallSegs.push([c.x, c.y + 1, c.x + 1, c.y + 1]);
    if (c.x === maze.cols - 1 && c.walls.e) wallSegs.push([c.x + 1, c.y, c.x + 1, c.y + 1]);
  }
  ctx.lineCap = "round";
  for (const pass of [0, 1]) {
    for (const [x1, y1, x2, y2] of wallSegs) {
      const hue = 188 + ((x1 + y1) / (maze.cols + maze.rows)) * 130; // cyan → violet → pink
      ctx.strokeStyle = pass === 0
        ? "hsla(" + hue + ",100%,62%,.34)"
        : "hsla(" + hue + ",100%,78%,.96)";
      ctx.lineWidth = pass === 0 ? tile * 0.30 : tile * 0.13;
      ctx.shadowColor = "hsla(" + hue + ",100%,65%,.9)";
      ctx.shadowBlur = pass === 0 ? 16 : 7;
      ctx.beginPath();
      ctx.moveTo(px(x1), py(y1)); ctx.lineTo(px(x2), py(y2));
      ctx.stroke();
    }
  }
  ctx.shadowBlur = 0;

  // Player trail
  for (const tr of G.trail) {
    ctx.globalAlpha = Math.max(0, tr.life) * 0.55;
    ctx.fillStyle = "#22e6ff";
    ctx.beginPath();
    ctx.arc(px(tr.x), py(tr.y), tile * 0.20 * (tr.life / 0.42), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  for (const w of G.wraiths) drawWraith(w, t);
  drawPlayer(t);

  // Particles
  for (const pt of G.particles) {
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    ctx.shadowColor = pt.color; ctx.shadowBlur = 9;
    ctx.beginPath(); ctx.arc(px(pt.x), py(pt.y), pt.size, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1; ctx.shadowBlur = 0;

  // Floating score text
  ctx.textAlign = "center";
  ctx.font = "900 " + Math.max(15, tile * 0.52) + "px 'Segoe UI',system-ui,sans-serif";
  for (const f of G.floaters) {
    ctx.globalAlpha = Math.min(1, f.life * 1.6);
    ctx.fillStyle = f.color;
    ctx.shadowColor = f.color; ctx.shadowBlur = 12;
    ctx.fillText(f.text, px(f.x), py(f.y));
  }
  ctx.globalAlpha = 1; ctx.shadowBlur = 0;
  ctx.restore();

  // Danger vignette when a wraith is close + hit flash
  if (G.state === "playing") {
    let nearest = Infinity;
    for (const w of G.wraiths)
      nearest = Math.min(nearest, Math.hypot(G.player.x - w.x, G.player.y - w.y));
    if (nearest < 3.2) {
      const a = (1 - nearest / 3.2) * (0.30 + 0.13 * Math.sin(t * 9));
      const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.34, W / 2, H / 2, H * 0.78);
      vg.addColorStop(0, "rgba(255,30,80,0)");
      vg.addColorStop(1, "rgba(255,30,80," + a.toFixed(3) + ")");
      ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
    }
  }
  if (G.flash > 0) {
    ctx.fillStyle = "rgba(255,46,120," + (G.flash * 0.5).toFixed(3) + ")";
    ctx.fillRect(0, 0, W, H);
  }
  drawMinimap(t);
}

function drawShard(s, t) {
  const cx = px(s.x + 0.5), cy = py(s.y + 0.5) + Math.sin(t * 3 + s.phase) * G.tile * 0.07;
  const r = G.tile * 0.30;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.sin(t * 2.2 + s.phase) * 0.35);
  ctx.shadowColor = "#ffd34d"; ctx.shadowBlur = 20;
  const g = ctx.createLinearGradient(0, -r, 0, r);
  g.addColorStop(0, "#fff3b0"); g.addColorStop(0.5, "#ffd34d"); g.addColorStop(1, "#ff9d2e");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -r); ctx.lineTo(r * 0.68, 0); ctx.lineTo(0, r); ctx.lineTo(-r * 0.68, 0);
  ctx.closePath(); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "rgba(255,255,255,.9)";
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.55); ctx.lineTo(r * 0.3, 0); ctx.lineTo(0, r * 0.55); ctx.lineTo(-r * 0.3, 0);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  // sparkle ring
  ctx.save();
  ctx.globalAlpha = 0.35 + 0.25 * Math.sin(t * 4 + s.phase);
  ctx.strokeStyle = "#ffd34d"; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(cx, cy, r * 1.45, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

function drawPortal(t) {
  const cx = px(G.portal.x + 0.5), cy = py(G.portal.y + 0.5);
  const r = G.tile * 0.40;
  ctx.save();
  ctx.translate(cx, cy);
  if (!G.portalOpen) {
    // Sealed: grey stone ring with a lock glyph
    ctx.strokeStyle = "rgba(160,175,215,.85)"; ctx.lineWidth = G.tile * 0.11;
    ctx.shadowColor = "rgba(140,160,220,.6)"; ctx.shadowBlur = 8;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(190,205,240,.95)";
    ctx.font = Math.round(G.tile * 0.5) + "px sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("🔒", 0, 1);
  } else {
    // Open: swirling mint/cyan vortex
    const pulse = 1 + Math.sin(t * 5) * 0.07;
    for (let ring = 3; ring >= 1; ring--) {
      ctx.strokeStyle = ["", "rgba(111,255,201,.95)", "rgba(34,230,255,.8)", "rgba(139,92,255,.65)"][ring];
      ctx.lineWidth = G.tile * 0.09;
      ctx.shadowColor = "#6fffc9"; ctx.shadowBlur = 18;
      ctx.setLineDash([G.tile * 0.34, G.tile * 0.20]);
      ctx.lineDashOffset = -t * (ring % 2 ? 46 : -34);
      ctx.beginPath(); ctx.arc(0, 0, r * pulse * (0.55 + ring * 0.22), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.setLineDash([]); ctx.shadowBlur = 0;
    const core = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.62);
    core.addColorStop(0, "rgba(255,255,255,.98)");
    core.addColorStop(0.55, "rgba(111,255,201,.85)");
    core.addColorStop(1, "rgba(34,230,255,0)");
    ctx.fillStyle = core;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2); ctx.fill();
    if (Math.random() < 0.35)
      G.particles.push({
        x: G.portal.x + 0.5 + (Math.random() - 0.5) * 0.7,
        y: G.portal.y + 0.5 + (Math.random() - 0.5) * 0.7,
        vx: (Math.random() - 0.5) * 0.5, vy: -0.9 - Math.random(),
        life: 0.7, maxLife: 0.7, size: 2.4, color: "#6fffc9",
      });
  }
  ctx.restore();
}

function drawPlayer(t) {
  const p = G.player;
  const invuln = G.state === "playing" && t < G.invulnUntil;
  if (invuln && Math.floor(t * 12) % 2 === 0) return; // blink while invulnerable
  const bob = G.state === "menu" ? Math.sin(t * 2.6) * G.tile * 0.06 : 0;
  const cx = px(p.x), cy = py(p.y) + bob;
  const r = G.tile * 0.32;
  const squash = p.moving ? 1 + Math.sin(t * 16) * 0.06 : 1 + Math.sin(t * 3) * 0.03;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(squash, 2 - squash > 0 ? 1 / squash : 1);
  ctx.shadowColor = "#22e6ff"; ctx.shadowBlur = 26;
  const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 1.15);
  g.addColorStop(0, "#ffffff"); g.addColorStop(0.35, "#8ff4ff");
  g.addColorStop(0.75, "#22b6ff"); g.addColorStop(1, "#2563eb");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  // Eyes look toward movement
  const lookX = Math.max(-1, Math.min(1, p.vx / 5)) * r * 0.22;
  const lookY = Math.max(-1, Math.min(1, p.vy / 5)) * r * 0.18;
  for (const s of [-1, 1]) {
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.arc(s * r * 0.36 + lookX, -r * 0.14 + lookY, r * 0.24, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#0b1030";
    ctx.beginPath(); ctx.arc(s * r * 0.36 + lookX * 1.7, -r * 0.14 + lookY * 1.7, r * 0.12, 0, Math.PI * 2); ctx.fill();
  }
  // Cheeks + smile
  ctx.fillStyle = "rgba(255,120,190,.55)";
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.arc(s * r * 0.62, r * 0.28, r * 0.17, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = "#0b2a4a"; ctx.lineWidth = Math.max(1.6, r * 0.09); ctx.lineCap = "round";
  ctx.beginPath(); ctx.arc(lookX, r * 0.16 + lookY, r * 0.34, 0.25, Math.PI - 0.25); ctx.stroke();
  ctx.restore();
}

function drawWraith(w, t) {
  const cx = px(w.x), cy = py(w.y) + Math.sin(t * 4.4 + w.phase) * G.tile * 0.05;
  const r = G.tile * 0.34;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = "#ff2e6a"; ctx.shadowBlur = 24;
  const g = ctx.createLinearGradient(0, -r, 0, r * 1.2);
  g.addColorStop(0, "#ff7ab8"); g.addColorStop(0.45, "#ff2e9a"); g.addColorStop(1, "rgba(150,20,120,.88)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, -r * 0.12, r, Math.PI, 0);               // domed head
  ctx.lineTo(r, r * 0.95);
  const teeth = 5;                                     // wavy ghost hem
  for (let i = 1; i <= teeth; i++) {
    const x = r - (2 * r * i) / teeth;
    const y = r * 0.95 - (i % 2 ? r * 0.34 : 0) + Math.sin(t * 9 + w.phase + i) * r * 0.05;
    ctx.lineTo(x + r / teeth, y - r * 0.12);
    ctx.lineTo(x, r * 0.95);
  }
  ctx.closePath(); ctx.fill();
  ctx.shadowBlur = 0;
  // Angry eyes tracking the player
  const dx = G.player ? Math.sign(G.player.x - w.x) : 1;
  for (const s of [-1, 1]) {
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.ellipse(s * r * 0.38, -r * 0.28, r * 0.21, r * 0.27, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#2a0530";
    ctx.beginPath(); ctx.arc(s * r * 0.38 + dx * r * 0.09, -r * 0.22, r * 0.11, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#5c0a44"; ctx.lineWidth = Math.max(1.6, r * 0.1); ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(s * r * 0.58, -r * 0.68); ctx.lineTo(s * r * 0.16, -r * 0.48);
    ctx.stroke();
  }
  // Jagged mouth
  ctx.fillStyle = "#3d0633";
  ctx.beginPath();
  const mw = r * 0.52, my = r * 0.34;
  ctx.moveTo(-mw, my);
  for (let i = 1; i <= 4; i++) {
    ctx.lineTo(-mw + (2 * mw * (i - 0.5)) / 4, my + r * 0.22);
    ctx.lineTo(-mw + (2 * mw * i) / 4, my);
  }
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function drawMinimap(t) {
  const maze = G.maze;
  const mw = mini.width, mh = mini.height;
  const s = Math.min((mw - 10) / maze.cols, (mh - 10) / maze.rows);
  const ox = (mw - s * maze.cols) / 2, oy = (mh - s * maze.rows) / 2;
  mctx.clearRect(0, 0, mw, mh);
  mctx.fillStyle = "rgba(10,16,48,.9)";
  mctx.fillRect(0, 0, mw, mh);
  mctx.strokeStyle = "rgba(90,180,255,.55)"; mctx.lineWidth = 1;
  for (const c of maze.cells) {
    const x = ox + c.x * s, y = oy + c.y * s;
    mctx.beginPath();
    if (c.walls.n) { mctx.moveTo(x, y); mctx.lineTo(x + s, y); }
    if (c.walls.w) { mctx.moveTo(x, y); mctx.lineTo(x, y + s); }
    if (c.y === maze.rows - 1 && c.walls.s) { mctx.moveTo(x, y + s); mctx.lineTo(x + s, y + s); }
    if (c.x === maze.cols - 1 && c.walls.e) { mctx.moveTo(x + s, y); mctx.lineTo(x + s, y + s); }
    mctx.stroke();
  }
  const dot = (cx, cy, r, color) => {
    mctx.fillStyle = color;
    mctx.beginPath(); mctx.arc(ox + cx * s, oy + cy * s, r, 0, Math.PI * 2); mctx.fill();
  };
  for (const sh of G.shards) if (!sh.got) dot(sh.x + 0.5, sh.y + 0.5, 2.6, "#ffd34d");
  dot(G.portal.x + 0.5, G.portal.y + 0.5, 3.4 + Math.sin(t * 5) * 0.8, G.portalOpen ? "#6fffc9" : "#8fa3d8");
  for (const w of G.wraiths) dot(w.x, w.y, 3, "#ff2e9a");
  dot(G.player.x, G.player.y, 3.6, "#22e6ff");
  mctx.strokeStyle = "#fff"; mctx.lineWidth = 1.2;
  mctx.beginPath(); mctx.arc(ox + G.player.x * s, oy + G.player.y * s, 3.6, 0, Math.PI * 2); mctx.stroke();
}

/* ---------------- Input ---------------- */
const KEYMAP = {
  ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down",
  ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
  Space: "dash", ShiftLeft: "dash", ShiftRight: "dash",
};
window.addEventListener("keydown", (e) => {
  Sound.ensure();
  if (KEYMAP[e.code]) { keys.add(KEYMAP[e.code]); e.preventDefault(); }
  if (e.repeat) return;
  if (e.code === "Enter") {
    if (G.state === "menu") startGame();
    else if (G.state === "clear") nextLevel();
    else if (G.state === "over") startGame();
  }
  if (e.code === "KeyP" || e.code === "Escape") {
    if (G.state === "playing") pauseGame(true);
    else if (G.state === "paused") pauseGame(false);
  }
  if (e.code === "KeyH") useHint();
  if (e.code === "KeyM") toggleSound();
  if (e.code === "KeyR" && (G.state === "playing" || G.state === "paused")) {
    buildLevel(G.level, G.seed);
    G.state = "playing"; hide("pause");
    toast("↻ Level restarted");
  }
});
window.addEventListener("keyup", (e) => {
  if (KEYMAP[e.code]) keys.delete(KEYMAP[e.code]);
});
window.addEventListener("blur", () => { keys.clear(); if (G.state === "playing") pauseGame(true); });

function toggleSound() {
  Sound.ensure();
  const muted = Sound.toggleMute();
  $("btn-sound").classList.toggle("off", muted);
  $("btn-sound").textContent = muted ? "✕" : "♪";
  toast(muted ? "🔇 Sound off" : "🔊 Sound on", 900);
}

$("btn-play").addEventListener("click", startGame);
$("btn-next").addEventListener("click", nextLevel);
$("btn-retry").addEventListener("click", startGame);
$("btn-resume").addEventListener("click", () => { Sound.click(); pauseGame(false); });
$("btn-restart-pause").addEventListener("click", () => {
  Sound.click(); buildLevel(G.level, G.seed); G.state = "playing"; hide("pause");
});
$("btn-quit-pause").addEventListener("click", toMenu);
$("btn-quit-end").addEventListener("click", toMenu);
$("btn-pause").addEventListener("click", () => {
  Sound.ensure();
  if (G.state === "playing") pauseGame(true);
  else if (G.state === "paused") pauseGame(false);
});
$("btn-hint").addEventListener("click", () => { Sound.ensure(); useHint(); });
$("btn-sound").addEventListener("click", toggleSound);
if (Sound.muted) { $("btn-sound").classList.add("off"); $("btn-sound").textContent = "✕"; }

document.querySelectorAll(".diff").forEach((btn) => {
  btn.addEventListener("click", () => {
    Sound.ensure(); Sound.click();
    G.difficulty = btn.dataset.diff;
    document.querySelectorAll(".diff").forEach((b) => {
      b.classList.toggle("selected", b === btn);
      b.setAttribute("aria-checked", b === btn ? "true" : "false");
    });
    G.lives = DIFFICULTY[G.difficulty].lives;
    buildLevel(1, 1337);
    updateHud();
  });
});

/* Touch pad + swipe */
const padDirs = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
document.querySelectorAll("#touchpad [data-dir]").forEach((btn) => {
  const [dx, dy] = padDirs[btn.dataset.dir];
  const on = (e) => { e.preventDefault(); Sound.ensure(); touchDir.x = dx; touchDir.y = dy; };
  const off = (e) => { e.preventDefault(); if (touchDir.x === dx) touchDir.x = 0; if (touchDir.y === dy) touchDir.y = 0; };
  btn.addEventListener("pointerdown", on);
  btn.addEventListener("pointerup", off);
  btn.addEventListener("pointerleave", off);
  btn.addEventListener("pointercancel", off);
});
$("touch-dash").addEventListener("pointerdown", (e) => { e.preventDefault(); touchDir.dash = true; });
$("touch-dash").addEventListener("pointerup", () => { touchDir.dash = false; });

let swipeStart = null;
canvas.addEventListener("pointerdown", (e) => { swipeStart = [e.clientX, e.clientY]; Sound.ensure(); });
canvas.addEventListener("pointermove", (e) => {
  if (!swipeStart) return;
  const dx = e.clientX - swipeStart[0], dy = e.clientY - swipeStart[1];
  if (Math.hypot(dx, dy) > 24) {
    if (Math.abs(dx) > Math.abs(dy)) { touchDir.x = Math.sign(dx); touchDir.y = 0; }
    else { touchDir.y = Math.sign(dy); touchDir.x = 0; }
    swipeStart = [e.clientX, e.clientY];
  }
});
const endSwipe = () => { swipeStart = null; touchDir.x = 0; touchDir.y = 0; };
canvas.addEventListener("pointerup", endSwipe);
canvas.addEventListener("pointercancel", endSwipe);

/* ---------------- Main loop ---------------- */
let lastTs = performance.now();
function frame(ts) {
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}

/* ---------------- Boot: attract-mode maze behind the menu ---------------- */
G.lives = DIFFICULTY[G.difficulty].lives;
buildLevel(1, 1337);
$("menu-best").textContent = G.best > 0 ? "🏆 Best score: " + G.best.toLocaleString() : "";
updateHud();
requestAnimationFrame(frame);

/* Exposed for automated smoke tests. */
window.NEON = { G, startGame, nextLevel, buildLevel, bfsPath, generateMaze, useHint, DIFFICULTY };
