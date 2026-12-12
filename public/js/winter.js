document.addEventListener('DOMContentLoaded', () => {
  const STORAGE_KEY = 'pts_winter_prefs';

  const defaultPrefs = {
    enabled: false,
    character: 'penguin',
    hatColor: '#dc2626',
    scarfColor: '#2563eb',
    snowDensity: 60
  };

  let prefs = { ...defaultPrefs };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved) prefs = { ...defaultPrefs, ...saved };
  } catch (e) {}

  function savePrefs() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  }

  const winterToggleBtn = document.getElementById('winterToggle');
  const winterStatusText = document.getElementById('winter-status-text');
  const winterControls = document.getElementById('winter-controls');
  const hatColorInput = document.getElementById('wc-hat-color');
  const scarfColorInput = document.getElementById('wc-scarf-color');
  const snowSlider = document.getElementById('wc-snow-density');
  const snowValueLabel = document.getElementById('wc-snow-value');
  const charBtns = document.querySelectorAll('.wc-char-btn');

  // --- 1. Snow Canvas ---
  const snowCanvas = document.createElement('canvas');
  snowCanvas.id = 'winter-snow-canvas';
  document.body.appendChild(snowCanvas);
  const ctx = snowCanvas.getContext('2d');

  let flakes = [];
  let snowAnimId = null;

  function resizeCanvas() {
    snowCanvas.width = window.innerWidth;
    snowCanvas.height = window.innerHeight;
  }

  resizeCanvas();

  // --- 2. Top Garland ---
  const garland = document.createElement('div');
  garland.id = 'winter-garland';
  garland.setAttribute('aria-hidden', 'true');
  const bulbColors = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#ec4899'];
  const bulbCount = Math.max(14, Math.floor(window.innerWidth / 65));
  garland.innerHTML = Array.from({ length: bulbCount }, (_, i) => {
    const color = bulbColors[i % bulbColors.length];
    const delay = (i * 0.25) % 2;
    return `<span class="garland-bulb" style="--bulb-color:${color}; animation-delay:${delay}s;"></span>`;
  }).join('');
  document.body.appendChild(garland);

  // --- 3. Compact Throwable Companion ---
  const CHAR_W = 64;
  const CHAR_H = 76;
  const FLOOR_OFFSET = 2; // Компенсирует отступ внутри SVG, чтобы ботинки касались края экрана

  const companion = document.createElement('div');
  companion.id = 'winter-companion';
  companion.title = 'Drag & throw me! Double-click to stand upright';
  document.body.appendChild(companion);

  function getCharacterSVG() {
    const hat = prefs.hatColor;
    const scarf = prefs.scarfColor;
    const whiteOutline = 'stroke="#cbd5e1" stroke-width="1.8"';

    if (prefs.character === 'santa') {
      return `
        <svg viewBox="0 0 120 140" width="${CHAR_W}" height="${CHAR_H}" aria-hidden="true" style="display: block; filter: drop-shadow(0 2px 4px rgba(15, 23, 42, 0.22));">
          <!-- Rounded Boots -->
          <ellipse cx="44" cy="131" rx="13" ry="6.5" fill="#14161a"/>
          <ellipse cx="76" cy="131" rx="13" ry="6.5" fill="#14161a"/>
          <!-- Chubby Round Arms in Coat -->
          <ellipse cx="21" cy="92" rx="10" ry="18" transform="rotate(20 21 92)" fill="${scarf}"/>
          <ellipse cx="99" cy="92" rx="10" ry="18" transform="rotate(-20 99 92)" fill="${scarf}"/>
          <circle cx="17" cy="107" r="6.5" fill="#f8fafc" ${whiteOutline}/>
          <circle cx="103" cy="107" r="6.5" fill="#f8fafc" ${whiteOutline}/>
          <!-- Plump Round Coat Body -->
          <circle cx="60" cy="93" r="39" fill="${scarf}"/>
          <!-- White Coat Trim & Buttons -->
          <rect x="55" y="75" width="10" height="55" rx="5" fill="#f8fafc" ${whiteOutline}/>
          <rect x="24" y="122" width="72" height="10" rx="5" fill="#f8fafc" ${whiteOutline}/>
          <!-- Black Belt & Gold Buckle -->
          <rect x="22" y="96" width="76" height="9" rx="4" fill="#14161a"/>
          <rect x="52" y="94" width="16" height="13" rx="3" fill="none" stroke="#f59e0b" stroke-width="2.5"/>
          <!-- Round Face -->
          <circle cx="60" cy="52" r="26" fill="#fed7aa"/>
          <!-- Fluffy White Beard & Mustache -->
          <path d="M34 54 Q34 86 60 88 Q86 86 86 54 Q74 64 60 62 Q46 64 34 54 Z" fill="#f8fafc" ${whiteOutline}/>
          <!-- Eyes, Rosy Cheeks & Nose -->
          <circle cx="49" cy="47" r="2.8" fill="#14161a"/>
          <circle cx="71" cy="47" r="2.8" fill="#14161a"/>
          <circle cx="43" cy="53" r="3.5" fill="#fb7185" opacity="0.65"/>
          <circle cx="77" cy="53" r="3.5" fill="#fb7185" opacity="0.65"/>
          <circle cx="60" cy="53" r="4.2" fill="#f43f5e"/>
          <!-- Santa Hat -->
          <path d="M33 37 Q60 4 87 37 Z" fill="${hat}"/>
          <rect x="30" y="33" width="60" height="10" rx="5" fill="#f8fafc" ${whiteOutline}/>
          <circle cx="60" cy="10" r="8" fill="#f8fafc" ${whiteOutline}/>
        </svg>
      `;
    }

    // Chubby Black Penguin SVG
    return `
      <svg viewBox="0 0 120 140" width="${CHAR_W}" height="${CHAR_H}" aria-hidden="true" style="display: block; filter: drop-shadow(0 2px 4px rgba(15, 23, 42, 0.22));">
        <ellipse cx="44" cy="131" rx="13" ry="6.5" fill="#f59e0b"/>
        <ellipse cx="76" cy="131" rx="13" ry="6.5" fill="#f59e0b"/>
        <ellipse cx="60" cy="92" rx="38" ry="41" fill="#14161a" stroke="#2f3540" stroke-width="2"/>
        <ellipse cx="60" cy="96" rx="25" ry="31" fill="#f8fafc"/>
        <ellipse cx="22" cy="92" rx="9" ry="20" transform="rotate(18 22 92)" fill="#14161a" stroke="#2f3540" stroke-width="2"/>
        <ellipse cx="98" cy="92" rx="9" ry="20" transform="rotate(-18 98 92)" fill="#14161a" stroke="#2f3540" stroke-width="2"/>
        <circle cx="60" cy="52" r="29" fill="#14161a" stroke="#2f3540" stroke-width="2"/>
        <circle cx="49" cy="49" r="4.5" fill="#ffffff"/>
        <circle cx="71" cy="49" r="4.5" fill="#ffffff"/>
        <circle cx="50" cy="49" r="2" fill="#090a0d"/>
        <circle cx="70" cy="49" r="2" fill="#090a0d"/>
        <ellipse cx="60" cy="60" rx="8" ry="5" fill="#f59e0b"/>
        <path d="M33 36 Q60 4 87 36 Z" fill="${hat}"/>
        <rect x="30" y="32" width="60" height="10" rx="5" fill="#f8fafc" ${whiteOutline}/>
        <circle cx="60" cy="10" r="8" fill="#f8fafc" ${whiteOutline}/>
        <rect x="31" y="72" width="58" height="13" rx="6.5" fill="${scarf}"/>
        <path d="M67 83 L81 108 Q74 113 67 110 L56 85 Z" fill="${scarf}"/>
      </svg>
    `;
  }

  function renderCompanion() {
    companion.innerHTML = getCharacterSVG();
  }

  const phys = {
    x: window.innerWidth - CHAR_W - 24,
    y: window.innerHeight - CHAR_H + FLOOR_OFFSET,
    vx: 0,
    vy: 0,
    vr: 0,
    dragging: false,
    lastMouseX: 0,
    lastMouseY: 0,
    lastTime: 0,
    rotation: 0,
    standingUp: false,
    standUpTimer: null
  };

  let physAnimId = null;

  window.addEventListener('resize', () => {
    resizeCanvas();
    const maxX = window.innerWidth - CHAR_W - 10;
    const maxY = window.innerHeight - CHAR_H + FLOOR_OFFSET;
    phys.x = Math.max(10, Math.min(maxX, phys.x));
    phys.y = Math.max(10, Math.min(maxY, phys.y));
  });

  function syncFlakesCount() {
    const target = Number(prefs.snowDensity) || 60;
    while (flakes.length < target) {
      flakes.push({
        x: Math.random() * snowCanvas.width,
        y: Math.random() * snowCanvas.height,
        r: Math.random() * 2.4 + 1.1,
        speedY: Math.random() * 1.0 + 0.45,
        drift: Math.random() * 0.5 - 0.25,
        phase: Math.random() * Math.PI * 2
      });
    }
    if (flakes.length > target) {
      flakes.length = target;
    }
  }

  function renderSnow() {
    if (!prefs.enabled) return;
    ctx.clearRect(0, 0, snowCanvas.width, snowCanvas.height);

    const isLight =
      document.documentElement.getAttribute('data-theme') === 'light' ||
      document.body.classList.contains('light-theme');

    ctx.fillStyle = isLight ? 'rgba(148, 163, 184, 0.72)' : 'rgba(255, 255, 255, 0.8)';

    for (const f of flakes) {
      f.phase += 0.015;
      f.y += f.speedY;
      f.x += f.drift + Math.sin(f.phase) * 0.3;

      if (f.y > snowCanvas.height) {
        f.y = -5;
        f.x = Math.random() * snowCanvas.width;
      }
      if (f.x > snowCanvas.width) f.x = 0;
      if (f.x < 0) f.x = snowCanvas.width;

      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }

    snowAnimId = requestAnimationFrame(renderSnow);
  }

  function normalizeAngle(deg) {
    return ((((deg + 180) % 360) + 360) % 360) - 180;
  }

  function updatePhysics() {
    if (!prefs.enabled) return;

    const radius = CHAR_W * 0.5;
    const maxX = window.innerWidth - CHAR_W - 10;
    const floorY = window.innerHeight - CHAR_H + FLOOR_OFFSET;

    if (!phys.dragging) {
      phys.vy += 0.55;
      phys.x += phys.vx;
      phys.y += phys.vy;

      const onFloor = phys.y >= floorY;

      if (!onFloor) {
        phys.rotation += phys.vr;
        phys.vr *= 0.99;
      } else {
        phys.y = floorY;

        if (Math.abs(phys.vy) > 2.2) {
          phys.vy = -phys.vy * 0.58;
          phys.vr = (phys.vx / radius) * (180 / Math.PI) * 0.7;
        } else {
          phys.vy = 0;
        }

        phys.vx *= 0.91;
        if (Math.abs(phys.vx) < 0.15) phys.vx = 0;

        if (Math.abs(phys.vx) > 0) {
          phys.standingUp = false;
          const rollDeg = (phys.vx / radius) * (180 / Math.PI);
          phys.vr = rollDeg;
          phys.rotation += rollDeg;
        } else if (phys.vy === 0) {
          phys.vr = 0;
          if (!phys.standingUp && Math.abs(normalizeAngle(phys.rotation)) > 1) {
            if (!phys.standUpTimer) {
              phys.standUpTimer = setTimeout(() => {
                phys.rotation = normalizeAngle(phys.rotation);
                phys.standingUp = true;
                phys.standUpTimer = null;
              }, 450);
            }
          }
        }

        if (phys.standingUp) {
          phys.rotation += (0 - phys.rotation) * 0.16;
          if (Math.abs(phys.rotation) < 0.5) {
            phys.rotation = 0;
            phys.standingUp = false;
          }
        }
      }

      if (phys.y < 10) {
        phys.y = 10;
        phys.vy = -phys.vy * 0.65;
        phys.vr = -(phys.vx / radius) * (180 / Math.PI) * 0.5;
      }

      if (phys.x <= 10) {
        phys.x = 10;
        phys.vx = -phys.vx * 0.75;
        phys.vr = -(phys.vy / radius) * (180 / Math.PI) * 0.5;
      } else if (phys.x >= maxX) {
        phys.x = maxX;
        phys.vx = -phys.vx * 0.75;
        phys.vr = (phys.vy / radius) * (180 / Math.PI) * 0.5;
      }
    }

    companion.style.transform = `translate3d(${phys.x.toFixed(1)}px, ${phys.y.toFixed(1)}px, 0) rotate(${phys.rotation.toFixed(1)}deg)`;
    physAnimId = requestAnimationFrame(updatePhysics);
  }

  function onPointerDown(e) {
    if (e.type === 'mousedown') {
      e.preventDefault();
    }
    phys.dragging = true;
    phys.vx = 0;
    phys.vy = 0;
    phys.vr = 0;
    phys.standingUp = false;

    if (phys.standUpTimer) {
      clearTimeout(phys.standUpTimer);
      phys.standUpTimer = null;
    }

    document.body.style.userSelect = 'none';
    document.body.style.webkitUserSelect = 'none';

    const point = e.touches ? e.touches[0] : e;
    phys.lastMouseX = point.clientX;
    phys.lastMouseY = point.clientY;
    phys.lastTime = performance.now();
    companion.classList.add('grabbing');
  }

  function onPointerMove(e) {
    if (!phys.dragging) return;
    const point = e.touches ? e.touches[0] : e;
    const now = performance.now();
    const dt = Math.max(10, now - phys.lastTime);

    const dx = point.clientX - phys.lastMouseX;
    const dy = point.clientY - phys.lastMouseY;

    const maxX = window.innerWidth - CHAR_W - 10;
    const maxY = window.innerHeight - CHAR_H + FLOOR_OFFSET;

    phys.x = Math.max(10, Math.min(maxX, phys.x + dx));
    phys.y = Math.max(10, Math.min(maxY, phys.y + dy));

    phys.vx = Math.max(-24, Math.min(24, (dx / dt) * 14));
    phys.vy = Math.max(-24, Math.min(24, (dy / dt) * 14));
    phys.vr = Math.max(-14, Math.min(14, phys.vx * 0.85));

    phys.rotation = normalizeAngle(phys.rotation) * 0.85;

    phys.lastMouseX = point.clientX;
    phys.lastMouseY = point.clientY;
    phys.lastTime = now;
  }

  function onPointerUp() {
    if (!phys.dragging) return;
    phys.dragging = false;

    document.body.style.userSelect = '';
    document.body.style.webkitUserSelect = '';

    companion.classList.remove('grabbing');
  }

  companion.addEventListener('mousedown', onPointerDown);
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('mouseup', onPointerUp);

  companion.addEventListener('touchstart', onPointerDown, { passive: true });
  window.addEventListener('touchmove', onPointerMove, { passive: true });
  window.addEventListener('touchend', onPointerUp);

  companion.addEventListener('dblclick', () => {
    phys.vy = -5;
    phys.rotation = normalizeAngle(phys.rotation);
    phys.standingUp = true;
  });

  // --- Drawer Controls Sync ---
  function syncDrawerUI() {
    if (winterStatusText) winterStatusText.textContent = prefs.enabled ? 'On' : 'Off';
    if (winterControls) winterControls.classList.toggle('open', prefs.enabled);
    if (hatColorInput) hatColorInput.value = prefs.hatColor;
    if (scarfColorInput) scarfColorInput.value = prefs.scarfColor;
    if (snowSlider) snowSlider.value = prefs.snowDensity;
    if (snowValueLabel) snowValueLabel.textContent = prefs.snowDensity;

    charBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.char === prefs.character);
    });

    const scarfLabel = document.getElementById('wc-scarf-label');
    if (scarfLabel) {
      scarfLabel.textContent = prefs.character === 'santa' ? 'Coat color' : 'Scarf color';
    }
  }

  charBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      prefs.character = btn.dataset.char;
      savePrefs();
      syncDrawerUI();
      renderCompanion();
    });
  });

  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'wc-hat-color') {
      prefs.hatColor = e.target.value;
      savePrefs();
      renderCompanion();
    }
    if (e.target && e.target.id === 'wc-scarf-color') {
      prefs.scarfColor = e.target.value;
      savePrefs();
      renderCompanion();
    }
    if (e.target && e.target.id === 'wc-snow-density') {
      prefs.snowDensity = Number(e.target.value);
      if (snowValueLabel) snowValueLabel.textContent = prefs.snowDensity;
      savePrefs();
      syncFlakesCount();
    }
  });

  function applyWinterState() {
    syncDrawerUI();

    if (prefs.enabled) {
      snowCanvas.style.display = 'block';
      garland.style.display = 'flex';
      companion.style.display = 'block';
      syncFlakesCount();
      renderCompanion();
      resizeCanvas();
      cancelAnimationFrame(snowAnimId);
      cancelAnimationFrame(physAnimId);
      renderSnow();
      updatePhysics();
    } else {
      snowCanvas.style.display = 'none';
      garland.style.display = 'none';
      companion.style.display = 'none';
      cancelAnimationFrame(snowAnimId);
      cancelAnimationFrame(physAnimId);
    }
  }

  if (winterToggleBtn) {
    winterToggleBtn.addEventListener('click', () => {
      prefs.enabled = !prefs.enabled;
      savePrefs();
      applyWinterState();
    });
  }

  applyWinterState();
});