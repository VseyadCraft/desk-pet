/**
 * Mochi Pet — cozy desktop pet simulator for iPad Safari floating windows.
 * Features real-time day/evening/night room, 3 switchable pets (Cat, Corgi, Bunny),
 * interactive treats, bouncy yarn ball, poppable soap bubbles, petting hearts, and Web Audio SFX.
 */

const STORAGE_KEY = "mochi_pet_v1";

const SPECIES = [
  { id: "cat", name: "Моти", emoji: "🐱", treat: "🍓" },
  { id: "corgi", name: "Корги", emoji: "🐶", treat: "🦴" },
  { id: "bunny", name: "Бусинка", emoji: "🐰", treat: "🥕" },
];

const appEl = document.getElementById("app");
const canvas = document.getElementById("pet-canvas");
const ctx = canvas.getContext("2d");

const tlClose = document.getElementById("tl-close");
const tlMin = document.getElementById("tl-min");
const tlZoom = document.getElementById("tl-zoom");
const btnSpecies = document.getElementById("btn-species");
const btnSound = document.getElementById("btn-sound");

const barHunger = document.getElementById("bar-hunger");
const barHappy = document.getElementById("bar-happy");
const barEnergy = document.getElementById("bar-energy");
const moodChip = document.getElementById("mood-chip");

const actFeed = document.getElementById("act-feed");
const actPlay = document.getElementById("act-play");
const actWash = document.getElementById("act-wash");
const actSleep = document.getElementById("act-sleep");

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

class PetAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) this.ctx = new AudioCtx();
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  tone(freqStart, freqEnd, dur = 0.12, type = "sine", vol = 0.08, delay = 0) {
    const c = this.unlock();
    if (!c || !this.enabled) return;
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  chirp() {
    this.tone(540, 820, 0.11, "triangle", 0.08, 0);
    this.tone(720, 980, 0.10, "sine", 0.06, 0.09);
  }

  munch() {
    this.tone(360, 220, 0.07, "triangle", 0.07, 0);
    this.tone(420, 260, 0.07, "triangle", 0.06, 0.11);
  }

  pop() {
    this.tone(440, 1180, 0.07, "sine", 0.07, 0);
  }

  bounce() {
    this.tone(240, 480, 0.09, "sine", 0.06, 0);
  }
}

const sfx = new PetAudio();

const state = {
  speciesIdx: 0,
  hunger: 82,
  happy: 88,
  energy: 86,
  sleeping: false,
  sound: true,
  stageW: 480,
  stageH: 360,
  dpr: 1,
  lastSavedAt: Date.now(),

  // Pet physics in normalized room coords (x: 0.15..0.85, y: 0..1 above floor)
  petX: 0.5,
  targetX: 0.5,
  facing: 1,
  walkSpeed: 0.32,
  happyTimer: 0,
  eatTimer: 0,
  blinkTimer: 2.5,
  blinkProgress: 0,
  petHopY: 0,
  petVelY: 0,
  lastPetRubMs: 0,

  treats: [],
  balls: [],
  bubbles: [],
  particles: [],
  stars: Array.from({ length: 18 }, (_, i) => ({
    x: ((i * 73) % 100) / 100,
    y: ((i * 41) % 75) / 100,
    phase: i * 1.1,
  })),
};

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    const hoursElapsed = Math.max(0, (Date.now() - (saved.lastSavedAt || Date.now())) / 3600000);
    state.speciesIdx = Number.isInteger(saved.speciesIdx) ? saved.speciesIdx % SPECIES.length : 0;
    state.sleeping = Boolean(saved.sleeping);
    state.sound = saved.sound !== false;
    sfx.enabled = state.sound;

    const decay = Math.min(45, hoursElapsed * 5.5);
    state.hunger = Math.max(18, Math.min(100, (saved.hunger ?? 82) - decay));
    state.happy = Math.max(20, Math.min(100, (saved.happy ?? 88) - decay * 0.8));
    const energyDelta = state.sleeping ? hoursElapsed * 18 : -decay * 0.6;
    state.energy = Math.max(15, Math.min(100, (saved.energy ?? 86) + energyDelta));
  } catch (_) {}
}

function saveState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        speciesIdx: state.speciesIdx,
        hunger: Math.round(state.hunger),
        happy: Math.round(state.happy),
        energy: Math.round(state.energy),
        sleeping: state.sleeping,
        sound: state.sound,
        lastSavedAt: Date.now(),
      })
    );
  } catch (_) {}
}

function updateHud() {
  barHunger.style.width = `${Math.round(state.hunger)}%`;
  barHappy.style.width = `${Math.round(state.happy)}%`;
  barEnergy.style.width = `${Math.round(state.energy)}%`;

  const sp = SPECIES[state.speciesIdx];
  btnSpecies.textContent = sp.emoji;
  btnSound.textContent = state.sound ? "🔊" : "🔇";
  btnSound.classList.toggle("is-on", state.sound);
  actSleep.classList.toggle("is-active", state.sleeping);

  let mood = "Радуется";
  if (state.sleeping) mood = "Спит Zzz";
  else if (state.eatTimer > 0) mood = "Вкусно!";
  else if (state.balls.length > 0) mood = "Играет!";
  else if (state.bubbles.length > 0) mood = "Пузырьки!";
  else if (state.happyTimer > 0) mood = "Мурлычет ♡";
  else if (state.hunger < 35) mood = "Хочет кушать";
  else if (state.energy < 30) mood = "Хочет спать";
  moodChip.textContent = `${sp.name} · ${mood}`;
}

function resizeCanvas() {
  const wrap = canvas.parentElement;
  if (!wrap) return;
  const r = wrap.getBoundingClientRect();
  const w = Math.max(120, Math.round(r.width));
  const h = Math.max(100, Math.round(r.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  state.stageW = w;
  state.stageH = h;
  state.dpr = dpr;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

new ResizeObserver(resizeCanvas).observe(canvas.parentElement);
window.addEventListener("resize", resizeCanvas);
resizeCanvas();

function spawnParticles(nx, ny, kind, count = 6) {
  for (let i = 0; i < count; i++) {
    state.particles.push({
      x: nx + (Math.random() - 0.5) * 0.08,
      y: ny + (Math.random() - 0.5) * 0.05,
      vx: (Math.random() - 0.5) * 0.14,
      vy: -0.14 - Math.random() * 0.14,
      life: 0,
      maxLife: 0.9 + Math.random() * 0.5,
      size: 0.7 + Math.random() * 0.5,
      kind,
    });
  }
}

function getFloorY(h) {
  return h * 0.76;
}

function getPetRadius(w, h) {
  return Math.max(26, Math.min(w * 0.145, h * 0.21));
}

function wakeUpIfNeeded() {
  if (state.sleeping) {
    state.sleeping = false;
    updateHud();
  }
}

function dropTreat() {
  sfx.unlock();
  wakeUpIfNeeded();
  const nx = 0.2 + Math.random() * 0.6;
  state.treats.push({
    x: nx,
    y: 0.22,
    vy: 0,
    eaten: false,
    emoji: SPECIES[state.speciesIdx].treat,
  });
  sfx.bounce();
}

function tossBall() {
  sfx.unlock();
  wakeUpIfNeeded();
  state.balls = [
    {
      x: state.petX > 0.5 ? 0.24 : 0.76,
      y: 0.35,
      vx: (state.petX > 0.5 ? 1 : -1) * 0.34,
      vy: -0.22,
      rot: 0,
      bounces: 0,
    },
  ];
  sfx.bounce();
}

function spawnBubbles() {
  sfx.unlock();
  wakeUpIfNeeded();
  for (let i = 0; i < 8; i++) {
    state.bubbles.push({
      x: 0.15 + Math.random() * 0.7,
      y: 0.72 - Math.random() * 0.18,
      vx: (Math.random() - 0.5) * 0.06,
      vy: -0.07 - Math.random() * 0.06,
      r: 10 + Math.random() * 11,
      phase: Math.random() * Math.PI * 2,
    });
  }
  state.happy = Math.min(100, state.happy + 8);
  sfx.pop();
}

function toggleSleep() {
  sfx.unlock();
  state.sleeping = !state.sleeping;
  if (state.sleeping) {
    state.treats = [];
    state.balls = [];
  } else {
    sfx.chirp();
  }
  updateHud();
  saveState();
}

function drawRoundedRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawRoom(w, h, timeSec) {
  const hour = new Date().getHours();
  const isNight = state.sleeping || hour >= 20 || hour < 6;
  const isEvening = !isNight && (hour >= 17 || hour < 8);

  // Cozy wall gradient
  const wallGrad = ctx.createLinearGradient(0, 0, 0, getFloorY(h));
  if (isNight) {
    wallGrad.addColorStop(0, "#2f324c");
    wallGrad.addColorStop(1, "#444664");
  } else if (isEvening) {
    wallGrad.addColorStop(0, "#f9dcc8");
    wallGrad.addColorStop(1, "#f4c8b4");
  } else {
    wallGrad.addColorStop(0, "#fff4ea");
    wallGrad.addColorStop(1, "#f8e2d2");
  }
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, w, getFloorY(h));

  // Window frame on left-center wall
  const winW = Math.min(w * 0.34, h * 0.42);
  const winH = winW * 0.78;
  const winX = w * 0.12;
  const winY = h * 0.15;

  ctx.save();
  drawRoundedRect(winX, winY, winW, winH, 8);
  ctx.clip();

  const skyGrad = ctx.createLinearGradient(0, winY, 0, winY + winH);
  if (isNight) {
    skyGrad.addColorStop(0, "#151a36");
    skyGrad.addColorStop(1, "#2a3562");
  } else if (isEvening) {
    skyGrad.addColorStop(0, "#ff9a8b");
    skyGrad.addColorStop(1, "#ffd3a5");
  } else {
    skyGrad.addColorStop(0, "#9ad9ff");
    skyGrad.addColorStop(1, "#dff4ff");
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(winX, winY, winW, winH);

  if (isNight) {
    // Moon + twinkling stars
    ctx.fillStyle = "#fff3b0";
    ctx.beginPath();
    ctx.arc(winX + winW * 0.72, winY + winH * 0.3, winW * 0.1, 0, Math.PI * 2);
    ctx.fill();

    for (const st of state.stars) {
      const a = 0.45 + 0.55 * Math.sin(timeSec * 2.2 + st.phase);
      ctx.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`;
      ctx.fillRect(winX + st.x * winW, winY + st.y * winH, 2, 2);
    }
  } else {
    // Soft drifting clouds
    ctx.fillStyle = "rgba(255,255,255,0.82)";
    const cx = winX + (((timeSec * 8) % (winW + 40)) - 20);
    ctx.beginPath();
    ctx.arc(cx, winY + winH * 0.36, winW * 0.1, 0, Math.PI * 2);
    ctx.arc(cx + winW * 0.08, winY + winH * 0.34, winW * 0.12, 0, Math.PI * 2);
    ctx.arc(cx + winW * 0.16, winY + winH * 0.38, winW * 0.09, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Window wooden frame & crossbars
  ctx.strokeStyle = isNight ? "#5d556e" : "#ffffff";
  ctx.lineWidth = 4;
  drawRoundedRect(winX, winY, winW, winH, 8);
  ctx.stroke();
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(winX + winW * 0.5, winY);
  ctx.lineTo(winX + winW * 0.5, winY + winH);
  ctx.moveTo(winX, winY + winH * 0.5);
  ctx.lineTo(winX + winW, winY + winH * 0.5);
  ctx.stroke();

  // Warm wooden floor
  const floorY = getFloorY(h);
  const floorGrad = ctx.createLinearGradient(0, floorY, 0, h);
  if (isNight) {
    floorGrad.addColorStop(0, "#634c44");
    floorGrad.addColorStop(1, "#4e3a34");
  } else {
    floorGrad.addColorStop(0, "#e5bc96");
    floorGrad.addColorStop(1, "#d6a47a");
  }
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, floorY, w, h - floorY);

  // Baseboard line
  ctx.fillStyle = isNight ? "rgba(0,0,0,0.22)" : "rgba(130, 82, 48, 0.18)";
  ctx.fillRect(0, floorY, w, 3);

  // Cozy oval pastel rug in center
  ctx.fillStyle = isNight ? "rgba(255, 198, 214, 0.25)" : "rgba(255, 224, 232, 0.72)";
  ctx.beginPath();
  ctx.ellipse(w * 0.5, floorY + (h - floorY) * 0.42, w * 0.28, (h - floorY) * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();

  // Potted plant on right
  const px = w * 0.86;
  const py = floorY;
  ctx.fillStyle = isNight ? "#8a5244" : "#d97a63";
  ctx.beginPath();
  ctx.moveTo(px - 14, py - 24);
  ctx.lineTo(px + 14, py - 24);
  ctx.lineTo(px + 10, py);
  ctx.lineTo(px - 10, py);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = isNight ? "#3f7d58" : "#58a66e";
  for (const ang of [-0.45, 0, 0.45]) {
    ctx.save();
    ctx.translate(px, py - 24);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.ellipse(0, -14, 6, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Warm lamp glow when sleeping / night
  if (isNight) {
    const lx = w * 0.82;
    const ly = floorY * 0.65;
    const lampGlow = ctx.createRadialGradient(lx, ly, 4, lx, ly, w * 0.46);
    lampGlow.addColorStop(0, "rgba(255, 214, 130, 0.34)");
    lampGlow.addColorStop(1, "rgba(255, 214, 130, 0.0)");
    ctx.fillStyle = lampGlow;
    ctx.fillRect(0, 0, w, h);
  }
}

function drawPet(w, h, timeSec) {
  const sp = SPECIES[state.speciesIdx].id;
  const r = getPetRadius(w, h);
  const floorY = getFloorY(h);
  const px = state.petX * w;
  const py = floorY + (h - floorY) * 0.28 - state.petHopY * h;

  const isWalking = Math.abs(state.targetX - state.petX) > 0.008;
  const walkBounce = isWalking ? Math.abs(Math.sin(timeSec * 14)) * (r * 0.14) : 0;
  const breathe = Math.sin(timeSec * (state.sleeping ? 2.1 : 3.6)) * 0.035;
  const scaleX = 1 + breathe - (state.petHopY > 0.01 ? 0.05 : 0);
  const scaleY = (state.sleeping ? 0.84 : 1) - breathe + (state.petHopY > 0.01 ? 0.06 : 0);

  // Soft floor shadow
  ctx.fillStyle = "rgba(45, 25, 18, 0.18)";
  ctx.beginPath();
  const shScale = Math.max(0.55, 1 - state.petHopY * 2.5);
  ctx.ellipse(px, floorY + (h - floorY) * 0.32, r * 0.86 * shScale, r * 0.2 * shScale, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(px, py - walkBounce);
  ctx.scale(scaleX, scaleY);

  // Palette per species
  const bodyColor =
    sp === "cat" ? "#fffcf9" : sp === "corgi" ? "#f4a259" : "#fff5f7";
  const earInner = sp === "corgi" ? "#ffd2b3" : "#ffb5c8";
  const strokeColor = sp === "corgi" ? "#8c5127" : "#6c5658";

  // Cute curved tail (drawn behind body)
  const wag = Math.sin(timeSec * (state.happyTimer > 0 ? 12 : 4)) * 0.22;
  ctx.save();
  ctx.translate(-state.facing * r * 0.74, -r * 0.26);
  ctx.rotate(wag);
  if (sp === "bunny") {
    ctx.fillStyle = bodyColor;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    const tailLen = sp === "cat" ? r * 0.62 : r * 0.36;
    ctx.lineCap = "round";
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = r * 0.24;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(
      -state.facing * r * 0.35,
      -tailLen * 0.55,
      -state.facing * r * 0.18,
      -tailLen
    );
    ctx.stroke();
    ctx.strokeStyle = sp === "corgi" ? "#ffe9d2" : bodyColor;
    ctx.lineWidth = r * 0.16;
    ctx.stroke();
  }
  ctx.restore();

  // Ears positioned cleanly above the head silhouette
  ctx.lineWidth = 2.2;
  for (const side of [-1, 1]) {
    ctx.save();
    if (sp === "bunny") {
      ctx.translate(side * r * 0.34, -r * 0.88);
      ctx.rotate(side * 0.12 + Math.sin(timeSec * 3 + side) * 0.04);
      ctx.fillStyle = bodyColor;
      ctx.strokeStyle = strokeColor;
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.34, r * 0.19, r * 0.44, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = earInner;
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.32, r * 0.095, r * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.translate(side * r * 0.44, -r * 0.84);
      ctx.rotate(side * 0.28 + Math.sin(timeSec * 3 + side) * 0.04);
      ctx.fillStyle = bodyColor;
      ctx.strokeStyle = strokeColor;
      ctx.beginPath();
      ctx.moveTo(-r * 0.24, r * 0.12);
      ctx.quadraticCurveTo(0, -r * 0.62, r * 0.24, r * 0.12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = earInner;
      ctx.beginPath();
      ctx.moveTo(-r * 0.12, r * 0.04);
      ctx.quadraticCurveTo(0, -r * 0.36, r * 0.12, r * 0.04);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Plump Mochi body/head silhouette
  ctx.fillStyle = bodyColor;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.ellipse(0, -r * 0.44, r * 0.82, r * 0.62, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // White snout/belly patch for corgi
  if (sp === "corgi") {
    ctx.fillStyle = "#fff8f0";
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.22, r * 0.48, r * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Little paws
  ctx.fillStyle = sp === "corgi" ? "#fff8f0" : bodyColor;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * r * 0.34, r * 0.04, r * 0.17, r * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Rosy cheeks
  ctx.fillStyle = "rgba(255, 130, 165, 0.55)";
  ctx.beginPath();
  ctx.ellipse(-r * 0.44, -r * 0.36, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
  ctx.ellipse(r * 0.44, -r * 0.36, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();

  // Eyes (sleeping, happy ^ ^, blinking, or bright catchlight eyes)
  const eyeX = r * 0.28;
  const eyeY = -r * 0.49;
  ctx.strokeStyle = "#332629";
  ctx.fillStyle = "#332629";
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";

  if (state.sleeping) {
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(s * eyeX, eyeY + 2, r * 0.1, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }
  } else if (state.happyTimer > 0 || state.eatTimer > 0) {
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(s * eyeX, eyeY + 4, r * 0.1, 1.15 * Math.PI, 1.85 * Math.PI);
      ctx.stroke();
    }
  } else if (state.blinkProgress > 0) {
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(s * eyeX - r * 0.09, eyeY);
      ctx.lineTo(s * eyeX + r * 0.09, eyeY);
      ctx.stroke();
    }
  } else {
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(s * eyeX, eyeY, r * 0.095, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(s * eyeX - r * 0.03, eyeY - r * 0.035, r * 0.032, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#332629";
    }
  }

  // Cute mouth (open munching when eating, tiny :3 otherwise)
  if (state.eatTimer > 0 && Math.sin(timeSec * 18) > 0) {
    ctx.fillStyle = "#ff7696";
    ctx.beginPath();
    ctx.arc(0, -r * 0.34, r * 0.09, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(-r * 0.06, -r * 0.36, r * 0.06, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.arc(r * 0.06, -r * 0.36, r * 0.06, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();
  }

  ctx.restore();

  // Sleeping floating Zzz
  if (state.sleeping) {
    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
    ctx.font = `700 ${Math.round(r * 0.34)}px -apple-system, sans-serif`;
    for (let i = 0; i < 3; i++) {
      const p = ((timeSec * 0.5 + i * 0.33) % 1);
      ctx.globalAlpha = Math.sin(p * Math.PI);
      ctx.fillText("Z", px + r * (0.45 + p * 0.35), py - r * (1.05 + p * 0.85));
    }
    ctx.restore();
  }
}

function drawItemsAndParticles(w, h) {
  const floorPx = getFloorY(h) + (h - getFloorY(h)) * 0.25;

  // Treats
  ctx.save();
  ctx.font = "24px Apple Color Emoji, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const t of state.treats) {
    ctx.fillText(t.emoji, t.x * w, t.y * floorPx);
  }
  ctx.restore();

  // Yarn ball
  for (const b of state.balls) {
    const bx = b.x * w;
    const by = b.y * floorPx;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(b.rot);
    ctx.fillStyle = "#ff5b8d";
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffd0e0";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(-2, -2, 8, 0.2, 2.3);
    ctx.stroke();
    ctx.restore();
  }

  // Soap bubbles
  for (const bub of state.bubbles) {
    const bx = bub.x * w;
    const by = bub.y * h;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.fillStyle = "rgba(195, 238, 255, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(bx, by, bub.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath();
    ctx.arc(bx - bub.r * 0.35, by - bub.r * 0.35, bub.r * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Floating hearts / sparkles / crumbs
  for (const p of state.particles) {
    const alpha = Math.max(0, 1 - p.life / p.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    const x = p.x * w;
    const y = p.y * h;
    if (p.kind === "heart") {
      ctx.fillStyle = "#ff3b84";
      ctx.font = `${Math.round(16 * p.size)}px sans-serif`;
      ctx.fillText("♥", x, y);
    } else if (p.kind === "sparkle") {
      ctx.fillStyle = "#fff5a8";
      ctx.font = `${Math.round(15 * p.size)}px sans-serif`;
      ctx.fillText("✦", x, y);
    } else {
      ctx.fillStyle = "#ff8fa3";
      ctx.beginPath();
      ctx.arc(x, y, 3 * p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

let lastMs = performance.now();
let saveAccum = 0;

function tick(nowMs) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) * 0.001));
  lastMs = nowMs;
  const timeSec = nowMs * 0.001;

  // Stats gentle lifecycle
  if (state.sleeping) {
    state.energy = Math.min(100, state.energy + dt * 3.8);
    state.hunger = Math.max(15, state.hunger - dt * 0.25);
  } else {
    state.hunger = Math.max(15, state.hunger - dt * 0.35);
    state.happy = Math.max(20, state.happy - dt * 0.22);
    state.energy = Math.max(15, state.energy - dt * 0.24);
  }

  if (state.happyTimer > 0) state.happyTimer = Math.max(0, state.happyTimer - dt);
  if (state.eatTimer > 0) state.eatTimer = Math.max(0, state.eatTimer - dt);

  // Random blinking
  state.blinkTimer -= dt;
  if (state.blinkTimer <= 0) {
    state.blinkProgress = 0.14;
    state.blinkTimer = 2.2 + Math.random() * 3.4;
  }
  if (state.blinkProgress > 0) state.blinkProgress = Math.max(0, state.blinkProgress - dt);

  // Hop physics
  if (state.petHopY > 0 || state.petVelY !== 0) {
    state.petHopY += state.petVelY * dt;
    state.petVelY -= 1.4 * dt;
    if (state.petHopY <= 0) {
      state.petHopY = 0;
      state.petVelY = 0;
    }
  }

  // Treats gravity & eating
  for (const t of state.treats) {
    if (t.y < 1) {
      t.vy += 2.8 * dt;
      t.y = Math.min(1, t.y + t.vy * dt);
    }
  }
  if (!state.sleeping && state.treats.length > 0) {
    const target = state.treats[0];
    state.targetX = target.x;
    if (Math.abs(state.petX - target.x) < 0.05 && target.y >= 0.95) {
      state.treats.shift();
      state.hunger = Math.min(100, state.hunger + 22);
      state.happy = Math.min(100, state.happy + 8);
      state.eatTimer = 1.2;
      spawnParticles(state.petX, 0.72, "crumb", 7);
      spawnParticles(state.petX, 0.62, "heart", 4);
      sfx.munch();
    }
  }

  // Yarn ball physics & chase
  for (let i = state.balls.length - 1; i >= 0; i--) {
    const b = state.balls[i];
    b.vy += 2.2 * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.rot += b.vx * 8 * dt;

    if (b.x < 0.08 || b.x > 0.92) {
      b.vx *= -0.82;
      b.x = Math.max(0.08, Math.min(0.92, b.x));
    }
    if (b.y >= 1) {
      b.y = 1;
      b.vy = -Math.abs(b.vy) * 0.72;
      b.vx *= 0.88;
      b.bounces += 1;
      if (Math.abs(b.vy) < 0.12) b.vy = 0;
    }

    if (!state.sleeping) {
      state.targetX = b.x;
      if (Math.abs(state.petX - b.x) < 0.06 && b.y > 0.78) {
        b.vx = (state.petX < 0.5 ? 1 : -1) * (0.28 + Math.random() * 0.18);
        b.vy = -0.58;
        state.petVelY = 0.25;
        state.happy = Math.min(100, state.happy + 6);
        state.energy = Math.max(15, state.energy - 2);
        state.happyTimer = 1.1;
        spawnParticles(state.petX, 0.65, "heart", 3);
        sfx.bounce();
      }
    }

    if (b.bounces > 11 && Math.abs(b.vx) < 0.03) {
      state.balls.splice(i, 1);
    }
  }

  // Bubbles float
  for (let i = state.bubbles.length - 1; i >= 0; i--) {
    const bub = state.bubbles[i];
    bub.y += bub.vy * dt;
    bub.x += Math.sin(timeSec * 2.5 + bub.phase) * 0.03 * dt;
    if (bub.y < -0.06) state.bubbles.splice(i, 1);
  }

  // Particles
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.life += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.life >= p.maxLife) state.particles.splice(i, 1);
  }

  // Pet horizontal walk toward targetX
  if (!state.sleeping) {
    const dx = state.targetX - state.petX;
    if (Math.abs(dx) > 0.008) {
      state.facing = dx > 0 ? 1 : -1;
      const step = Math.sign(dx) * Math.min(Math.abs(dx), state.walkSpeed * dt);
      state.petX += step;
    }
  }

  saveAccum += dt;
  if (saveAccum > 2.5) {
    saveAccum = 0;
    updateHud();
    saveState();
  }

  const w = state.stageW;
  const h = state.stageH;
  drawRoom(w, h, timeSec);
  drawPet(w, h, timeSec);
  drawItemsAndParticles(w, h);
}

// Direct touch / pointer interactions on stage canvas
function handleStageTap(ev) {
  sfx.unlock();
  const rect = canvas.getBoundingClientRect();
  const x = ev.clientX - rect.left;
  const y = ev.clientY - rect.top;
  const nx = x / Math.max(1, rect.width);
  const ny = y / Math.max(1, rect.height);

  // Check if user tapped a soap bubble
  for (let i = state.bubbles.length - 1; i >= 0; i--) {
    const bub = state.bubbles[i];
    const dist = Math.hypot(x - bub.x * state.stageW, y - bub.y * state.stageH);
    if (dist <= bub.r + 12) {
      state.bubbles.splice(i, 1);
      spawnParticles(bub.x, bub.y, "sparkle", 6);
      state.happy = Math.min(100, state.happy + 3);
      sfx.pop();
      updateHud();
      return;
    }
  }

  // Check if user tapped or stroked the pet
  const floorY = getFloorY(state.stageH);
  const petPx = state.petX * state.stageW;
  const petPy = floorY + (state.stageH - floorY) * 0.14;
  const petR = getPetRadius(state.stageW, state.stageH);
  if (Math.hypot(x - petPx, y - petPy) <= petR * 1.15) {
    wakeUpIfNeeded();
    state.happy = Math.min(100, state.happy + 5);
    state.happyTimer = 1.4;
    if (state.petHopY === 0) state.petVelY = 0.22;
    spawnParticles(state.petX, 0.58, "heart", 4);
    sfx.chirp();
    updateHud();
    return;
  }

  // Otherwise pet walks to tapped room location
  wakeUpIfNeeded();
  state.targetX = Math.max(0.14, Math.min(0.86, nx));
  void ny;
}

canvas.addEventListener("pointerdown", handleStageTap);
canvas.addEventListener("pointermove", (ev) => {
  if (ev.buttons !== 1) return;
  const now = performance.now();
  if (now - state.lastPetRubMs < 220) return;
  const rect = canvas.getBoundingClientRect();
  const x = ev.clientX - rect.left;
  const y = ev.clientY - rect.top;
  const floorY = getFloorY(state.stageH);
  const petPx = state.petX * state.stageW;
  const petPy = floorY + (state.stageH - floorY) * 0.14;
  const petR = getPetRadius(state.stageW, state.stageH);
  if (Math.hypot(x - petPx, y - petPy) <= petR * 1.15) {
    state.lastPetRubMs = now;
    wakeUpIfNeeded();
    state.happy = Math.min(100, state.happy + 2);
    state.happyTimer = 1.2;
    spawnParticles(state.petX, 0.56, "heart", 2);
    sfx.chirp();
    updateHud();
  }
});

// Controls
actFeed.addEventListener("click", () => {
  dropTreat();
  updateHud();
});
actPlay.addEventListener("click", () => {
  tossBall();
  updateHud();
});
actWash.addEventListener("click", () => {
  spawnBubbles();
  updateHud();
});
actSleep.addEventListener("click", toggleSleep);

btnSpecies.addEventListener("click", () => {
  sfx.unlock();
  state.speciesIdx = (state.speciesIdx + 1) % SPECIES.length;
  state.happyTimer = 0.9;
  spawnParticles(state.petX, 0.58, "heart", 4);
  sfx.chirp();
  updateHud();
  saveState();
});

btnSound.addEventListener("click", () => {
  state.sound = !state.sound;
  sfx.enabled = state.sound;
  if (state.sound) sfx.chirp();
  updateHud();
  saveState();
});

tlClose.addEventListener("click", () => {
  state.treats = [];
  state.balls = [];
  state.bubbles = [];
  state.targetX = 0.5;
  updateHud();
});
tlMin.addEventListener("click", () => appEl.classList.toggle("hide-hud"));
tlZoom.addEventListener("click", () => {
  const docEl = document.documentElement;
  if (!document.fullscreenElement) {
    const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
    if (req) req.call(docEl).catch?.(() => {});
  } else {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) exit.call(document).catch?.(() => {});
  }
});

loadState();
updateHud();
requestAnimationFrame(tick);
