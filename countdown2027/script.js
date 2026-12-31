'use strict';

/* =========================================================
   設定・グローバル状態
   ========================================================= */
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const query = new URLSearchParams(location.search);
const FONT = "'Space Grotesk', 'Hiragino Sans', 'Yu Gothic', sans-serif";
const BEST_KEY = 'countdown-pong-best';

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');

// localStorageが使えない環境でも落ちないようにする
const store = {
  get(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* 無視 */ }
  }
};

/**
 * 目標日時を決める。
 *  - 通常: 次の1月1日 0:00 (JST)。元日当日だけは「今年」を目標にしてお祝い表示。
 *  - ?year=2028   : 年を指定
 *  - ?test=15     : 今から15秒後を目標にする (年越し演出の確認用)
 */
function resolveTarget() {
  const nowJst = new Date(Date.now() + JST_OFFSET_MS);
  let year = nowJst.getUTCFullYear();
  const isNewYearsDay = nowJst.getUTCMonth() === 0 && nowJst.getUTCDate() === 1;
  if (!isNewYearsDay) year += 1;

  const yearParam = parseInt(query.get('year'), 10);
  if (yearParam >= 2000 && yearParam <= 2100) year = yearParam;

  let time = Date.UTC(year, 0, 1) - JST_OFFSET_MS;
  let test = false;

  if (query.has('test')) {
    const sec = Number(query.get('test'));
    if (Number.isFinite(sec) && sec >= 0) {
      time = Date.now() + sec * 1000;
      test = true;
    }
  }
  return { year, time, test };
}

const TARGET = resolveTarget();

let finished = false;
let timerId = null;
let celebrationId = null;
let lastDiff = 0;
let previousValues = { hours: '', minutes: '', seconds: '' };
let particles = [];
let fireworks = [];
let pongGame = null;
let themeColor = '#ff7b00';

// クリックカウンター
const clickCounts = {
  hours: 0,
  minutes: 0,
  targetHours: 0,
  targetMinutes: 0
};

const hoursDone = () => clickCounts.hours >= clickCounts.targetHours;
const minutesDone = () => clickCounts.minutes >= clickCounts.targetMinutes;

// テーマ色 (毎フレームgetComputedStyleしないようキャッシュ)
function getThemeColor() {
  return themeColor;
}
function refreshThemeColor() {
  const c = getComputedStyle(document.body).getPropertyValue('--digit-color').trim();
  if (c) {
    themeColor = c;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', c);
  }
}

/* =========================================================
   サウンド (WebAudio。初期状態はOFF)
   ========================================================= */
const Sound = (() => {
  let enabled = store.get('countdown-sound') === '1';
  let lastFirework = 0;
  let context = null;
  const buffers = new Map();
  const loading = new Map();
  const audioFiles = {
    click: 'sounds/Assorted_SE07-02.mp3',
    deny: 'sounds/Assorted_SE07-07.mp3',
    complete: 'sounds/Short_Accent07-1(Dry).mp3',
    tick: 'sounds/Assorted_SE07-05.mp3',
    hit: 'sounds/Assorted_SE07-07.mp3',
    over: 'sounds/Assorted_SE07-23.mp3',
    newYear: 'sounds/Multi_Accent06-1(Long).mp3'
  };

  function getContext() {
    if (!context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;
      context = new AudioContextClass();
    }
    return context;
  }

  function load(name) {
    if (buffers.has(name)) return Promise.resolve(buffers.get(name));
    if (loading.has(name)) return loading.get(name);

    const audioContext = getContext();
    if (!audioContext) return Promise.resolve(null);

    const promise = fetch(audioFiles[name])
      .then((response) => {
        if (!response.ok) throw new Error(`Failed to load sound: ${name}`);
        return response.arrayBuffer();
      })
      .then((data) => audioContext.decodeAudioData(data.slice(0)))
      .then((buffer) => {
        buffers.set(name, buffer);
        return buffer;
      })
      .catch(() => null)
      .finally(() => loading.delete(name));
    loading.set(name, promise);
    return promise;
  }

  function play(name, volume = 1) {
    if (!enabled) return;
    const audioContext = getContext();
    if (!audioContext) return;
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});

    load(name).then((buffer) => {
      if (!enabled || !buffer) return;
      const source = audioContext.createBufferSource();
      const gain = audioContext.createGain();
      gain.gain.value = volume;
      source.buffer = buffer;
      source.connect(gain);
      gain.connect(audioContext.destination);
      source.start(0);
    });
  }

  function unlock() {
    if (!enabled) return;
    const audioContext = getContext();
    if (!audioContext) return;
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
    Promise.all(Object.keys(audioFiles).map(load)).catch(() => {});
  }

  return {
    get enabled() { return enabled; },
    unlock,
    setEnabled(v) {
      enabled = v;
      store.set('countdown-sound', v ? '1' : '0');
      if (enabled) unlock();
    },
    click() { play('click'); },
    deny() { play('deny'); },
    complete() { play('complete'); },
    firework() {
      const now = performance.now();
      if (now - lastFirework < 120) return;
      lastFirework = now;
      play('firework');
    },
    hit() { play('hit'); },
    over() { play('over'); },
    tick() { play('tick'); },
    newYear() { play('newYear'); }
  };
})();

/* =========================================================
   パーティクル / 花火
   ========================================================= */
class Particle {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.vx = (Math.random() - 0.5) * 2;
    this.vy = (Math.random() - 0.5) * 2;
    this.life = Math.random() * 100 + 50;
    this.maxLife = this.life;
    this.size = Math.random() * 2 + 1;
  }

  update() {
    this.x += this.vx;
    this.y += this.vy;
    this.life--;
    this.vy += 0.02;
  }

  draw(ctx) {
    const alpha = this.life / this.maxLife;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = getThemeColor();
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  isDead(canvas) {
    return this.life <= 0 || this.x < 0 || this.x > canvas.width || this.y < 0 || this.y > canvas.height;
  }
}

class Firework {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.particles = [];
    this.age = 0;
    this.burstColor = getThemeColor();
    this.colors = [this.burstColor, '#fff4cf', '#ffffff', '#ffb347'];
    this.flashLife = 9;

    // Several rings make the burst feel fuller while keeping a crisp silhouette.
    const rings = [
      { count: 28, speed: [3.1, 5.4], size: [1.1, 2.1], life: [52, 76] },
      { count: 14, speed: [1.6, 3.2], size: [1.5, 2.8], life: [38, 58] }
    ];
    rings.forEach((ring, ringIndex) => {
      for (let i = 0; i < ring.count; i++) {
        const angle = (Math.PI * 2 * i) / ring.count + (Math.random() - 0.5) * 0.08;
        const speed = ring.speed[0] + Math.random() * (ring.speed[1] - ring.speed[0]);
        const life = ring.life[0] + Math.random() * (ring.life[1] - ring.life[0]);
        this.particles.push({
          x: this.x, y: this.y, px: this.x, py: this.y,
          vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
          life, maxLife: life, size: ring.size[0] + Math.random() * (ring.size[1] - ring.size[0]),
          color: ringIndex === 0 && Math.random() < 0.55 ? this.burstColor : this.colors[Math.floor(Math.random() * this.colors.length)],
          gravity: ringIndex === 0 ? 0.045 : 0.035,
          drag: 0.982 + Math.random() * 0.009
        });
      }
    });

    // A few fine sparks arrive just after the main burst.
    for (let i = 0; i < 6; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.2 + Math.random() * 4.2;
      this.particles.push({
        x: this.x, y: this.y, px: this.x, py: this.y,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: 36 + Math.random() * 30, maxLife: 66, size: 0.8 + Math.random() * 1.2,
        color: '#ffffff', gravity: 0.025, drag: 0.987, delay: 5 + Math.random() * 8
      });
    }
  }

  update() {
    this.age++;
    this.flashLife = Math.max(0, this.flashLife - 1);
    this.particles = this.particles.filter(p => {
      if (p.delay > 0) {
        p.delay--;
        return true;
      }
      p.px = p.x;
      p.py = p.y;
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.gravity;
      p.vx *= p.drag;
      p.vy *= p.drag;
      p.life--;
      return p.life > 0;
    });
  }

  draw(ctx) {
    if (this.flashLife > 0) {
      const alpha = this.flashLife / 9;
      const radius = (9 - this.flashLife) * 2.4 + 5;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(this.x, this.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    this.particles.forEach(p => {
      if (p.delay > 0) return;
      const progress = p.life / p.maxLife;
      ctx.globalAlpha = Math.min(1, progress * 1.4);
      ctx.lineCap = 'round';
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(0.65, p.size * progress);
      ctx.beginPath();
      ctx.moveTo(p.px, p.py);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    });
    ctx.restore();
  }

  isDead() {
    return this.particles.length === 0;
  }
}

function initParticles() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const canvas = $('particles-canvas');
  const ctx = canvas.getContext('2d');

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  for (let i = 0; i < 50; i++) {
    particles.push(new Particle(Math.random() * canvas.width, Math.random() * canvas.height));
  }

  function animateParticles() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    particles = particles.filter(p => {
      p.update();
      p.draw(ctx);
      return !p.isDead(canvas);
    });

    if (particles.length < 50 && Math.random() < 0.3) {
      particles.push(new Particle(Math.random() * canvas.width, Math.random() * canvas.height));
    }
    requestAnimationFrame(animateParticles);
  }
  animateParticles();
}

function initFireworks() {
  const canvas = $('fireworks-canvas');
  const ctx = canvas.getContext('2d');

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  function animateFireworks() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    fireworks = fireworks.filter(fw => {
      fw.update();
      fw.draw(ctx);
      return !fw.isDead();
    });
    requestAnimationFrame(animateFireworks);
  }
  animateFireworks();
}

function launchFirework(x, y) {
  const canvas = $('fireworks-canvas');
  const fireworkX = x !== undefined ? x : Math.random() * canvas.width;
  const fireworkY = y !== undefined ? y : Math.random() * canvas.height * 0.5;
  if (fireworks.length >= 20) fireworks.shift(); // 連打時の描画負荷を抑える
  fireworks.push(new Firework(fireworkX, fireworkY));
}

function burstAt(el) {
  const rect = el.getBoundingClientRect();
  launchFirework(rect.left + rect.width / 2, rect.top + rect.height / 2);
}

/* =========================================================
   ピンポンゲーム
   ========================================================= */
class PongGame {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');

    this.paddleWidth = 100;
    this.paddleHeight = 15;
    this.paddleSpeed = 10;

    this.ballSize = 10;
    this.baseSpeed = 9;
    this.maxSpeed = 20;

    this.best = parseInt(store.get(BEST_KEY), 10) || 0;
    this.keys = {};
    this.running = false;
    this.rafId = null;
    this.countdownEl = $('game-start-countdown');
    this.isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;

    this.setupEventListeners();
    this.resizeCanvas();
    this.reset();
  }

  // state: starting(3,2,1) → playing ⇄ paused → over
  reset() {
    this.score = 0;
    this.newRecord = false;
    this.state = 'starting';
    this.phaseStart = performance.now();
    this.paddleX = (this.width - this.paddleWidth) / 2;
    this.ballX = this.width / 2;
    this.ballY = this.height / 2;
    this.vx = 0;
    this.vy = 0;
  }

  restart() {
    this.reset();
  }

  resizeCanvas() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.paddleY = this.height - 50;
    this.clampPaddle();
    this.ballX = Math.min(Math.max(this.ballX || this.width / 2, this.ballSize), this.width - this.ballSize);
    this.ballY = Math.min(this.ballY || this.height / 2, this.height);
  }

  clampPaddle() {
    this.paddleX = Math.max(0, Math.min(this.width - this.paddleWidth, this.paddleX));
  }

  setupEventListeners() {
    this.handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        this.exit();
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        if (this.state === 'over') this.restart();
        else if (e.key === ' ') this.togglePause();
        return;
      }
      if (e.key === 'p' || e.key === 'P') {
        this.togglePause();
        return;
      }
      this.keys[e.key] = true;
    };

    this.handleKeyUp = (e) => {
      this.keys[e.key] = false;
    };

    this.handleMouseMove = (e) => {
      this.paddleX = e.clientX - this.paddleWidth / 2;
      this.clampPaddle();
    };

    this.handleTouch = (e) => {
      e.preventDefault(); // スクロール防止
      if (e.type === 'touchstart' && this.state === 'over') {
        this.restart();
        return;
      }
      const touch = e.touches[0];
      if (!touch) return;
      this.paddleX = touch.clientX - this.paddleWidth / 2;
      this.clampPaddle();
    };

    this.handleClick = () => {
      if (this.state === 'over') this.restart();
    };

    this.handleVisibility = () => {
      if (document.hidden && this.state === 'playing') this.state = 'paused';
    };

    this.handleResize = () => this.resizeCanvas();

    document.addEventListener('keydown', this.handleKeyDown);
    document.addEventListener('keyup', this.handleKeyUp);
    document.addEventListener('mousemove', this.handleMouseMove);
    document.addEventListener('visibilitychange', this.handleVisibility);
    window.addEventListener('resize', this.handleResize);
    this.canvas.addEventListener('click', this.handleClick);
    this.canvas.addEventListener('touchstart', this.handleTouch, { passive: false });
    this.canvas.addEventListener('touchmove', this.handleTouch, { passive: false });
  }

  togglePause() {
    if (this.state === 'playing') this.state = 'paused';
    else if (this.state === 'paused') this.state = 'playing';
  }

  serve() {
    this.ballX = this.width / 2;
    this.ballY = this.height / 2;
    const angle = (Math.random() - 0.5) * 0.7;
    this.vx = this.baseSpeed * Math.sin(angle);
    this.vy = -this.baseSpeed * Math.cos(angle);
  }

  update(dt, now) {
    // キー操作 (カウントダウン中も動かせる)
    if (this.state === 'starting' || this.state === 'playing') {
      const k = this.keys;
      if (k['ArrowLeft'] || k['a'] || k['A']) this.paddleX -= this.paddleSpeed * dt;
      if (k['ArrowRight'] || k['d'] || k['D']) this.paddleX += this.paddleSpeed * dt;
      this.clampPaddle();
    }

    if (this.state === 'starting') {
      const elapsed = now - this.phaseStart;
      const el = this.countdownEl;
      if (elapsed < 3000) {
        el.textContent = String(Math.ceil((3000 - elapsed) / 1000));
        el.style.display = 'block';
      } else if (elapsed < 3500) {
        el.textContent = 'START!';
        el.style.display = 'block';
      } else {
        el.style.display = 'none';
        this.state = 'playing';
        this.serve();
      }
      return;
    }

    if (this.state !== 'playing') return;

    // 高速でもパドルをすり抜けないよう、細かく分けて動かす
    const speed = Math.hypot(this.vx, this.vy);
    const steps = Math.max(1, Math.ceil((speed * dt) / 12));
    for (let i = 0; i < steps; i++) {
      this.moveBall(dt / steps);
      if (this.state !== 'playing') break;
    }
  }

  moveBall(dt) {
    const r = this.ballSize;
    this.ballX += this.vx * dt;
    this.ballY += this.vy * dt;

    // 左右・上の壁
    if (this.ballX < r) { this.ballX = r; this.vx = Math.abs(this.vx); }
    if (this.ballX > this.width - r) { this.ballX = this.width - r; this.vx = -Math.abs(this.vx); }
    if (this.ballY < r) { this.ballY = r; this.vy = Math.abs(this.vy); }

    // パドル (下向きに動いているときだけ判定)
    if (this.vy > 0 &&
        this.ballY + r >= this.paddleY &&
        this.ballY - r <= this.paddleY + this.paddleHeight &&
        this.ballX + r >= this.paddleX &&
        this.ballX - r <= this.paddleX + this.paddleWidth) {
      this.score++;
      // 当たった位置で角度を変え、打つたびに少しずつ速くする
      const speed = Math.min(this.baseSpeed + this.score * 0.3, this.maxSpeed);
      const hitPos = Math.max(0, Math.min(1, (this.ballX - this.paddleX) / this.paddleWidth));
      const angle = (hitPos - 0.5) * Math.PI * 0.7;
      this.vx = speed * Math.sin(angle);
      this.vy = -speed * Math.cos(angle);
      this.ballY = this.paddleY - r;
      Sound.hit();
      launchFirework(this.ballX, this.ballY);
    }

    // 落ちたらゲームオーバー
    if (this.ballY - r > this.height) {
      this.gameOver();
    }
  }

  gameOver() {
    this.state = 'over';
    if (this.score > this.best) {
      this.best = this.score;
      this.newRecord = true;
      store.set(BEST_KEY, String(this.best));
    }
    Sound.over();
  }

  draw() {
    const { ctx, width: w, height: h } = this;
    const color = getThemeColor();
    ctx.clearRect(0, 0, w, h);

    // スコア
    if (this.state !== 'starting') {
      const fs = Math.min(w / 20, 40);
      ctx.save();
      ctx.fillStyle = color;
      ctx.shadowBlur = 15;
      ctx.shadowColor = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = `bold ${fs}px ${FONT}`;
      ctx.fillText(`SCORE: ${this.score}`, 20, 20);
      ctx.font = `${fs * 0.55}px ${FONT}`;
      ctx.fillText(`BEST: ${Math.max(this.best, this.score)}`, 20, 20 + fs * 1.2);
      ctx.restore();
    }

    // パドル
    ctx.save();
    ctx.fillStyle = color;
    ctx.shadowBlur = 20;
    ctx.shadowColor = color;
    ctx.fillRect(this.paddleX, this.paddleY, this.paddleWidth, this.paddleHeight);
    ctx.restore();

    // ボール
    if (this.state !== 'starting') {
      ctx.save();
      ctx.fillStyle = color;
      ctx.shadowBlur = 15;
      ctx.shadowColor = color;
      ctx.beginPath();
      ctx.arc(this.ballX, this.ballY, this.ballSize, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (this.state === 'paused') {
      const hint = this.isTouch ? '' : 'Space / P で再開　Esc でやめる';
      this.drawOverlay('PAUSE', [], hint);
    } else if (this.state === 'over') {
      const lines = [`SCORE ${this.score}`, this.newRecord ? `NEW RECORD! BEST ${this.best}` : `BEST ${this.best}`];
      const hint = this.isTouch ? 'タップでもう一度　右上の✕でやめる' : 'クリック / Enter でもう一度　Esc でやめる';
      this.drawOverlay('GAME OVER', lines, hint);
    }
  }

  // 数字(画面中央)と重ならないよう、上と下に文字を置く
  drawOverlay(title, lines, hint) {
    const { ctx, width: w, height: h } = this;
    const color = getThemeColor();
    const titleSize = Math.min(w / 8, 96);
    const lineSize = Math.min(w / 18, 32);

    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(0, 0, w, h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.shadowBlur = 20;
    ctx.shadowColor = color;

    ctx.font = `bold ${titleSize}px ${FONT}`;
    ctx.fillText(title, w / 2, h * 0.2);

    ctx.font = `bold ${lineSize}px ${FONT}`;
    lines.forEach((t, i) => {
      ctx.fillText(t, w / 2, h * 0.2 + titleSize * 0.8 + i * lineSize * 1.4);
    });

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.font = `${Math.min(w / 28, 20)}px ${FONT}`;
    ctx.fillText(hint, w / 2, h * 0.75);
    ctx.restore();
  }

  start() {
    // ゲーム開始時の花火
    for (let i = 0; i < 20; i++) {
      setTimeout(() => {
        if (pongGame !== this) return;
        launchFirework(Math.random() * this.width, Math.random() * this.height * 0.5);
      }, i * 100);
    }

    this.running = true;
    let last = performance.now();
    const loop = (now) => {
      if (!this.running) return;
      // 画面のリフレッシュレートが違っても同じ速さになるよう補正 (60fps基準)
      const dt = Math.min((now - last) / 16.667, 2.5);
      last = now;
      this.update(dt, now);
      this.draw();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  // ゲームをやめてカウントダウン画面に戻る
  exit() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;

    document.removeEventListener('keydown', this.handleKeyDown);
    document.removeEventListener('keyup', this.handleKeyUp);
    document.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    window.removeEventListener('resize', this.handleResize);
    this.canvas.removeEventListener('click', this.handleClick);
    this.canvas.removeEventListener('touchstart', this.handleTouch);
    this.canvas.removeEventListener('touchmove', this.handleTouch);

    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.canvas.style.display = 'none';
    this.countdownEl.style.display = 'none';
    $('pong-exit').style.display = 'none';

    if (pongGame === this) pongGame = null;
    resetClickCounts();
    syncStageUI();
    updateHint();
  }
}

function startPongGame() {
  const canvas = $('pong-canvas');
  canvas.style.display = 'block';
  $('pong-exit').style.display = 'grid';
  pongGame = new PongGame(canvas);
  pongGame.start();
}

/* =========================================================
   クリックチャレンジ (時間 → 分 → 秒 でピンポン)
   ========================================================= */
function resetClickCounts() {
  clickCounts.hours = 0;
  clickCounts.minutes = 0;
}

function pulse(el) {
  el.classList.add('clicked');
  setTimeout(() => el.classList.remove('clicked'), 120);
}

function deny(el) {
  el.classList.remove('denied');
  void el.offsetWidth; // アニメーションを再始動
  el.classList.add('denied');
  setTimeout(() => el.classList.remove('denied'), 350);
}

// 達成した枠を光らせる
function syncStageUI() {
  const h = $('hours');
  const m = $('minutes');
  const s = $('seconds');
  if (finished) {
    [h, m, s].forEach(el => el.classList.add('completed'));
    return;
  }
  h.classList.toggle('completed', hoursDone());
  m.classList.toggle('completed', hoursDone() && minutesDone());
  s.classList.toggle('completed', !!pongGame);
}

function onHoursClick() {
  if (pongGame || finished || hoursDone()) return;
  const el = $('hours');
  clickCounts.hours++;
  pulse(el);
  Sound.click();
  if (hoursDone()) {
    burstAt(el);
    Sound.complete();
  }
  syncStageUI();
  updateHint();
}

function onMinutesClick() {
  if (pongGame || finished) return;
  const el = $('minutes');
  if (!hoursDone()) { deny(el); Sound.deny(); return; }
  if (minutesDone()) return;
  clickCounts.minutes++;
  pulse(el);
  Sound.click();
  if (minutesDone()) {
    burstAt(el);
    Sound.complete();
  }
  syncStageUI();
  updateHint();
}

function onSecondsClick() {
  if (pongGame || finished) return;
  const el = $('seconds');
  if (!(hoursDone() && minutesDone())) { deny(el); Sound.deny(); return; }
  Sound.complete();
  Sound.unlock();
  startPongGame();
  syncStageUI();
}

function bindDigit(el, handler) {
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    handler();
  });
  // キーボードでも押せるように
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handler();
    }
  });
}

/* =========================================================
   ヒント表示
   ========================================================= */
let hintLines = null;

function updateHint() {
  const hint = $('hint');
  if (hint.hidden) return;

  if (!hintLines) {
    hint.textContent = '';
    hintLines = [
      document.createElement('div'),
      document.createElement('div'),
      document.createElement('div')
    ];
    hintLines.forEach(line => hint.appendChild(line));
  }

  if (finished) {
    hintLines[0].textContent = `${TARGET.year}年になりました`;
    hintLines[1].textContent = '';
    hintLines[2].textContent = '使用した音素材：OtoLogic (https://otologic.jp)';
    return;
  }

  const d = Math.floor(lastDiff / 86400);
  const h = Math.floor((lastDiff % 86400) / 3600);
  const m = Math.floor((lastDiff % 3600) / 60);
  const s = lastDiff % 60;
  const prefix = TARGET.test ? '[テスト] ' : '';
  hintLines[0].textContent = `${prefix}${TARGET.year}年1月1日 0:00 まで ${d}日 ${h}時間 ${m}分 ${s}秒`;

  const hMark = hoursDone() ? ' ✓' : '';
  const mMark = hoursDone() && minutesDone() ? ' ✓' : '';
  hintLines[1].textContent =
    `① 時間 ${clickCounts.hours}/${clickCounts.targetHours}${hMark}　` +
    `② 分 ${clickCounts.minutes}/${clickCounts.targetMinutes}${mMark}　` +
    `③ 秒をクリック`;
  hintLines[2].textContent = '使用した音素材：OtoLogic (https://otologic.jp)';
}

/* =========================================================
   カウントダウン本体
   ========================================================= */
function setDigit(id, value, key) {
  if (previousValues[key] === value) return false;
  const el = $(id);
  el.textContent = value;
  previousValues[key] = value;
  el.classList.remove('changed');
  void el.offsetWidth; // 光るアニメーションを再始動
  el.classList.add('changed');
  return true;
}

function renderDigits(diff) {
  const hours = Math.floor(diff / 3600);
  const minutes = Math.floor((diff % 3600) / 60);
  const seconds = diff % 60;

  if (setDigit('hours', String(hours), 'hours')) {
    clickCounts.targetHours = hours;
    clickCounts.hours = 0;
  }
  if (setDigit('minutes', pad(minutes), 'minutes')) {
    clickCounts.targetMinutes = minutes;
    clickCounts.minutes = 0;
  }
  if (setDigit('seconds', pad(seconds), 'seconds')) {
    if (diff > 0 && diff <= 10) Sound.tick();
  }
  syncStageUI();
}

function celebrate() {
  if (finished) return;
  finished = true;
  document.body.classList.add('finished');
  document.body.classList.remove('urgent');
  if (pongGame) pongGame.exit();

 // $('countdown-message').textContent = `${TARGET.year}年になりました！\nあけましておめでとうございます`;
  syncStageUI();
  updateHint();
  Sound.newYear();

  for (let i = 0; i < 30; i++) {
    setTimeout(() => launchFirework(), i * 250);
  }
  celebrationId = setInterval(() => launchFirework(), 700);
}

function scheduleNext() {
  const rem = TARGET.time - Date.now();
  if (rem <= 0) return;
  // 秒が切り替わる瞬間にぴったり合わせる (setIntervalだとズレていくため)
  timerId = setTimeout(tick, (rem % 1000) + 20);
}

function tick() {
  clearTimeout(timerId);
  const rem = TARGET.time - Date.now();
  const diff = Math.max(0, Math.ceil(rem / 1000));
  lastDiff = diff;

  renderDigits(diff);
  document.body.classList.toggle('urgent', diff > 0 && diff <= 10);

  if (diff <= 0) {
    celebrate();
    return;
  }
  scheduleNext();
  updateHint();
}

/* =========================================================
   テーマ・ツールバー
   ========================================================= */
function initThemeSelector() {
  const themes = ['orange', 'blue', 'green', 'purple', 'red', 'cyan', 'pink', 'gold'];
  const themeBtn = $('theme-toggle');
  let currentThemeIndex = themes.indexOf(store.get('countdown-theme') || 'orange');
  if (currentThemeIndex === -1) currentThemeIndex = 0;

  function applyTheme(index) {
    const theme = themes[index];
    document.body.setAttribute('data-theme', theme);
    store.set('countdown-theme', theme);
    refreshThemeColor();
  }

  applyTheme(currentThemeIndex);

  themeBtn.addEventListener('click', () => {
    currentThemeIndex = (currentThemeIndex + 1) % themes.length;
    applyTheme(currentThemeIndex);
  });
}

function initToolbar() {
  const renderIcon = (button, name) => {
    const icon = button.querySelector('[data-lucide]');
    if (!icon) return;
    icon.setAttribute('data-lucide', name);
    if (window.lucide) {
      window.lucide.createIcons({
        attrs: { 'aria-hidden': 'true' }
      });
    }
  };

  // サウンド
  const soundBtn = $('sound-toggle');
  function renderSound() {
    soundBtn.setAttribute('aria-pressed', String(Sound.enabled));
    soundBtn.title = Sound.enabled ? 'サウンドをオフ' : 'サウンドをオン';
    renderIcon(soundBtn, Sound.enabled ? 'volume-2' : 'volume-x');
  }
  renderSound();
  soundBtn.addEventListener('click', () => {
    Sound.setEnabled(!Sound.enabled);
    renderSound();
    Sound.click();
  });

  // ヒント
  const hintBtn = $('hint-toggle');
  const hint = $('hint');
  function renderHint() {
    hintBtn.setAttribute('aria-pressed', String(!hint.hidden));
    hintBtn.title = hint.hidden ? 'ヒントを表示' : 'ヒントを隠す';
    renderIcon(hintBtn, hint.hidden ? 'circle-help' : 'circle-check');
  }
  hint.hidden = store.get('countdown-hint') !== '1';
  renderHint();
  updateHint();
  hintBtn.addEventListener('click', () => {
    hint.hidden = !hint.hidden;
    store.set('countdown-hint', hint.hidden ? '0' : '1');
    renderHint();
    updateHint();
  });

  // 全画面 (iPhoneのSafariなど非対応の環境ではボタンを隠す)
  const fsBtn = $('fullscreen-toggle');
  if (!document.fullscreenEnabled) {
    fsBtn.hidden = true;
  } else {
    const renderFs = () => {
      renderIcon(
        fsBtn,
        document.fullscreenElement ? 'minimize' : 'maximize'
      );
    };
    fsBtn.addEventListener('click', () => {
      if (document.fullscreenElement) {
        document.exitFullscreen();
      } else {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    });
    document.addEventListener('fullscreenchange', renderFs);
  }

  // ピンポンをやめるボタン
  $('pong-exit').addEventListener('click', (e) => {
    e.stopPropagation();
    if (pongGame) pongGame.exit();
  });
}

// タイトルや年号を目標の年に合わせる
function applyYearToDocument() {
  $('year-watermark').querySelectorAll('text').forEach(text => {
    text.textContent = TARGET.year;
  });
  document.querySelector('.countdown-wrapper').setAttribute('aria-label', `${TARGET.year}年までの残り時間`);
}


/* =========================================================
   初期化
   ========================================================= */
document.addEventListener('DOMContentLoaded', () => {
  applyYearToDocument();
  initParticles();
  initFireworks();
  initThemeSelector();
  initToolbar();

  bindDigit($('hours'), onHoursClick);
  bindDigit($('minutes'), onMinutesClick);
  bindDigit($('seconds'), onSecondsClick);

  // 何もないところをクリックすると花火
  document.addEventListener('click', (e) => {
    if (e.target.closest('.theme-btn') || e.target.closest('.countdown-digit')) return;
    if (!pongGame) launchFirework();
  });

  // タブが裏に回るとタイマーが遅れるので、戻ってきたら即座に合わせ直す
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !finished) tick();
  });

  tick();
});
