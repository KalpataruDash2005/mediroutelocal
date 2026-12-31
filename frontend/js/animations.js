/* BakBak Animation Library — adapted for MediRoute */

document.documentElement.classList.add('js');

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = matchMedia('(pointer: fine)').matches;
const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
const lerp = (a, b, t) => a + (b - a) * t;

/* Base: shared RAF loop and smoothed scroll */
const scroll = { y: window.scrollY, velocity: 0, dirty: true };
const frames = new Set();
const scrollFrames = new Set();
const onFrame = (fn) => frames.add(fn);
const onScrollFrame = (fn) => scrollFrames.add(fn);
let last = performance.now();
addEventListener('scroll', () => { scroll.dirty = true; }, { passive: true });
addEventListener('resize', () => { scroll.dirty = true; }, { passive: true });
requestAnimationFrame(function loop(now) {
  const dt = Math.min((now - last) / 16.667, 3);
  last = now;
  const before = scroll.y;
  scroll.y = reduce ? window.scrollY : lerp(scroll.y, window.scrollY, 1 - Math.pow(0.88, dt));
  scroll.velocity = scroll.y - before;
  frames.forEach((fn) => fn(dt, now));
  if (scroll.dirty || Math.abs(scroll.velocity) > 0.01) {
    scrollFrames.forEach((fn) => fn(dt, now));
    if (Math.abs(scroll.velocity) <= 0.01 && Math.abs(scroll.y - window.scrollY) < 0.5) {
      scroll.y = window.scrollY;
      scroll.velocity = 0;
      scroll.dirty = false;
    }
  }
  requestAnimationFrame(loop);
});

/* 2. Trailing cursor (pointer only) */
if (finePointer && !reduce) {
  const cursor = document.getElementById('cursor');
  if (cursor) {
    const dot = cursor.querySelector('.cursor-dot');
    const ring = cursor.querySelector('.cursor-ring');
    const label = cursor.querySelector('.cursor-label');
    let x = innerWidth / 2;
    let y = innerHeight / 2;
    let rx = x;
    let ry = y;
    document.documentElement.classList.add('has-cursor');
    addEventListener('pointermove', (e) => {
      x = e.clientX;
      y = e.clientY;
      const target = e.target.closest?.('[data-cursor], a, button');
      const text = target?.dataset.cursor ?? '';
      label.textContent = text;
      cursor.classList.toggle('has-label', Boolean(text));
      cursor.classList.toggle('is-link', Boolean(target) && !text);
    });
    onFrame(() => {
      rx = lerp(rx, x, 0.18);
      ry = lerp(ry, y, 0.18);
      dot.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      ring.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
    });
  }
}

/* 3. Scroll progress bar */
{
  const bar = document.getElementById('progress');
  if (bar) {
    onScrollFrame(() => {
      const max = document.documentElement.scrollHeight - innerHeight;
      bar.style.transform = `scaleX(${clamp(scroll.y / Math.max(max, 1))})`;
    });
  }
}

/* 4. Expanding pill navbar */
{
  const pill = document.querySelector('.nav-pill');
  const toggle = pill?.querySelector('.nav-toggle');
  if (pill && toggle) {
    const setOpen = (open) => {
      pill.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', () => setOpen(!pill.classList.contains('is-open')));
    document.addEventListener('click', (e) => {
      if (!pill.contains(e.target) || e.target.closest('a, button[data-auth]')) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') setOpen(false);
    });
  }
}

/* 5. Hide header on scroll down */
{
  const header = document.getElementById('top');
  if (header) {
    let lastY = scrollY;
    addEventListener('scroll', () => {
      const pillOpen = header.querySelector('.nav-pill')?.classList.contains('is-open');
      header.classList.toggle('is-hidden', scrollY > lastY && scrollY > 480 && !pillOpen);
      lastY = scrollY;
    }, { passive: true });
  }
}

/* 7. Rolling button label (must run before 8. Magnetic buttons) */
document.querySelectorAll('.btn:not([data-no-roll]):not(.is-soon)').forEach((button) => {
  const text = button.textContent.trim();
  if (!text) return;
  const roll = Object.assign(document.createElement('span'), { className: 'roll' });
  const a = Object.assign(document.createElement('span'), { textContent: text });
  const b = Object.assign(document.createElement('span'), { className: 'roll-b', textContent: text });
  b.setAttribute('aria-hidden', 'true');
  roll.append(a, b);
  button.replaceChildren(roll);
});

/* 8. Magnetic buttons */
if (finePointer && !reduce) {
  document.querySelectorAll('[data-magnetic]').forEach((el) => {
    const strength = Number(el.dataset.magnetic) || 0.3;
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.translate = `${(e.clientX - r.left - r.width / 2) * strength}px ${(e.clientY - r.top - r.height / 2) * strength}px`;
    });
    el.addEventListener('pointerleave', () => { el.style.translate = ''; });
  });
}

/* 9. Letters and words rising (must run before 10. Letters dodging) */
{
  const mask = (text, n) => {
    const m = Object.assign(document.createElement('span'), { className: 'mask' });
    const c = Object.assign(document.createElement('span'), { className: 'char', textContent: text });
    c.style.setProperty('--n', n);
    m.append(c);
    return m;
  };
  const seen = new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    entry.target.classList.add('is-in');
    seen.unobserve(entry.target);
  }), { threshold: 0.2 });

  document.querySelectorAll('[data-split]').forEach((el) => {
    const words = el.textContent.trim().split(/\s+/);
    let n = 0;
    el.textContent = '';
    words.forEach((text, i) => {
      const word = Object.assign(document.createElement('span'), { className: 'word' });
      if (el.dataset.split === 'chars') {
        Array.from(text).forEach((letter) => word.append(mask(letter, n++)));
      } else {
        word.append(mask(text, i));
      }
      el.append(word, i < words.length - 1 ? ' ' : '');
    });
    if (el.getBoundingClientRect().top < innerHeight * 0.94) {
      el.classList.add('is-in');
    } else {
      seen.observe(el);
    }
  });
}

/* 10. Letters dodging the pointer */
if (finePointer && !reduce) {
  let px = -9999;
  let py = -9999;
  addEventListener('pointermove', (e) => { px = e.clientX; py = e.clientY; });
  const masks = [...document.querySelectorAll('.hero .mask')].map((el) => ({ el, v: 0 }));
  if (masks.length) {
    onFrame(() => {
      if (scroll.y > innerHeight) return;
      masks.forEach((item) => {
        const r = item.el.parentElement.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        item.v = lerp(item.v, clamp(1 - Math.hypot(px - cx, py - cy) / 240), 0.14);
        item.el.style.translate = `0 ${-item.v * 0.16}em`;
        item.el.style.rotate = `${item.v * (cx < px ? 1 : -1) * 7}deg`;
      });
    });
  }
}

/* 11. Scroll parallax */
if (!reduce) {
  const layers = document.querySelectorAll('[data-depth]');
  if (layers.length) {
    onScrollFrame(() => {
      if (innerWidth <= 900) {
        layers.forEach((el) => el.style.removeProperty('--py'));
        return;
      }
      layers.forEach((el) => {
        const r = el.parentElement.getBoundingClientRect();
        const offset = (r.top + r.height / 2 - innerHeight / 2) * Number(el.dataset.depth);
        el.style.setProperty('--py', `${offset.toFixed(1)}px`);
      });
    });
  }
}

/* 12. Drag and throw */
if (finePointer && !reduce) {
  document.querySelectorAll('[data-drag]').forEach((el) => {
    let x = 0;
    let y = 0;
    let vx = 0;
    let vy = 0;
    let sx = 0;
    let sy = 0;
    let dragging = false;
    const apply = () => {
      el.style.setProperty('--dx', `${x}px`);
      el.style.setProperty('--dy', `${y}px`);
    };
    const release = () => {
      dragging = false;
      el.classList.remove('is-dragging');
    };
    el.addEventListener('pointerdown', (e) => {
      dragging = true;
      el.setPointerCapture(e.pointerId);
      sx = e.clientX - x;
      sy = e.clientY - y;
      el.classList.add('is-dragging');
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const nx = e.clientX - sx;
      const ny = e.clientY - sy;
      vx = nx - x;
      vy = ny - y;
      x = nx;
      y = ny;
      apply();
    });
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    onFrame(() => {
      if (dragging || Math.abs(vx) + Math.abs(vy) < 0.1) return;
      x += vx;
      y += vy;
      vx *= 0.93;
      vy *= 0.93;
      apply();
    });
  });
}

/* 14. Fade-up on scroll */
{
  const seen = new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    entry.target.classList.add('is-in');
    seen.unobserve(entry.target);
  }), { threshold: 0.15, rootMargin: '0px 0px -6% 0px' });
  document.querySelectorAll('[data-reveal]').forEach((el) => {
    if (el.getBoundingClientRect().top < innerHeight * 0.94) el.classList.add('is-in');
    else seen.observe(el);
  });
}

/* 15. 3D tilt */
if (finePointer && !reduce) {
  document.querySelectorAll('[data-tilt]').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--ry', `${((e.clientX - r.left) / r.width - 0.5) * 10}deg`);
      card.style.setProperty('--rx', `${((e.clientY - r.top) / r.height - 0.5) * -10}deg`);
    });
    card.addEventListener('pointerleave', () => {
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
    });
  });
}

/* 17. Voice bars */
document.querySelectorAll('[data-bars]').forEach((box) => {
  for (let i = 0; i < Number(box.dataset.bars); i++) {
    const bar = document.createElement('span');
    bar.style.setProperty('--bd', `${-Math.random() * 1.4}s`);
    bar.style.setProperty('--bs', `${1 + Math.random() * 0.9}s`);
    box.append(bar);
  }
});

/* 18. Pinned horizontal scroll */
if (!reduce) {
  const section = document.getElementById('pinned');
  if (section) {
    const track = section.querySelector('.pin-track');
    const bar = section.querySelector('.pin-progress i');
    let top = 0;
    let distance = 1;
    let lastW = 0;
    const measure = () => {
      if (innerWidth === lastW) return;
      lastW = innerWidth;
      if (innerWidth <= 900) {
        section.classList.remove('is-pinned');
        section.style.height = '';
        track.style.transform = '';
        [...track.children].forEach((card) => { card.style.rotate = ''; });
        return;
      }
      section.classList.add('is-pinned');
      distance = Math.max(1, track.scrollWidth - innerWidth);
      section.style.height = `${distance + innerHeight}px`;
      top = section.getBoundingClientRect().top + scrollY;
    };
    measure();
    new ResizeObserver(measure).observe(document.documentElement);
    onScrollFrame(() => {
      if (innerWidth <= 900) return;
      const p = clamp((scroll.y - top) / distance);
      track.style.transform = `translate3d(${-p * distance}px, 0, 0)`;
      if (bar) bar.style.transform = `scaleX(${p})`;
      const lean = clamp(scroll.velocity * 0.18, -4, 4);
      [...track.children].forEach((card) => { card.style.rotate = `${lean}deg`; });
    });
  }
}

/* 21. Number pop */
export function setTally(el, value) {
  if (!el) return;
  el.textContent = value;
  el.classList.remove('is-pop');
  void el.offsetWidth;
  el.classList.add('is-pop');
}

{
  const speedEl = document.getElementById('drv-speed-tally');
  if (speedEl && !reduce) {
    const speeds = [62, 64, 59, 66, 62];
    let idx = 0;
    setInterval(() => {
      idx = (idx + 1) % speeds.length;
      setTally(speedEl, speeds[idx]);
    }, 3200);
  }
}

/* 22. Confetti burst */
export function burst(x, y, colors = ['#0757d6', '#0a0b0d', '#f4722b', '#86efac']) {
  if (reduce) return;
  for (let i = 0; i < 48; i++) {
    const piece = document.createElement('i');
    const size = 6 + Math.random() * 8;
    piece.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${size}px;height:${size * 0.6}px;background:${colors[i % colors.length]};z-index:250;pointer-events:none;border-radius:2px`;
    document.body.append(piece);
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
    const power = 140 + Math.random() * 280;
    const dx = Math.cos(angle) * power;
    const dy = Math.sin(angle) * power;
    const spin = (Math.random() - 0.5) * 900;
    piece.animate([
      { transform: 'translate(0, 0)', opacity: 1 },
      { transform: `translate(${dx}px, ${dy}px) rotate(${spin * 0.6}deg)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${dx * 1.15}px, ${dy + 340}px) rotate(${spin}deg)`, opacity: 0 }
    ], { duration: 1500 + Math.random() * 700, easing: 'cubic-bezier(.2,.7,.3,1)' }).onfinish = () => piece.remove();
  }
}

/* 23. Scroll-lit headline */
{
  const headline = document.querySelector('[data-scrub]');
  if (headline) {
    const words = headline.textContent.trim().split(/\s+/).map((text) =>
      Object.assign(document.createElement('span'), { className: 'sw', textContent: text })
    );
    headline.replaceChildren(...words.flatMap((w) => [w, ' ']));
    if (!reduce) {
      onScrollFrame(() => {
        const r = headline.getBoundingClientRect();
        const p = clamp((innerHeight * 0.85 - r.top) / (innerHeight * 0.5 + r.height * 0.6));
        words.forEach((w, i) => {
          w.style.opacity = 0.16 + 0.84 * clamp(p * words.length * 1.1 - i);
        });
      });
    }
  }
}
