import { clamp, curve, lerp, makeTrace } from './welcome-routes';
import styles from './first-entry.module.css';

const LEAD = 300;
const times = [100, 150, 210, 278, 345, 405, 454, 513, 594, 665];

// Local WebP sheets contain the transparent 448 × 560 views of the stand,
// 4 per row, 12 per sheet. Only keep the current sheet and two ahead decoded.
function frames(ctx: CanvasRenderingContext2D, signal: AbortSignal, finish: () => void) {
  const sheets = new Map<number, ImageBitmap>();
  const release = (n: number) => {
    sheets.get(n)?.close();
    sheets.delete(n);
  };
  signal.addEventListener('abort', () => sheets.forEach((_, n) => release(n)), { once: true });
  const load = async (n: number) => {
    const response = await fetch('/kaida/welcome-flight/' + n + '.webp', { signal });
    if (!response.ok) throw new Error('Missing welcome frames');
    const sheet = await createImageBitmap(await response.blob());
    if (signal.aborted) sheet.close();
    else sheets.set(n, sheet);
  };
  const ready = Promise.all([load(0), load(1), load(2)]);
  let current = 0,
    rendered = -1;
  function paint(frame: number) {
    if (rendered === frame) return true;
    const index = frame - 16,
      n = Math.floor(index / 12),
      sheet = sheets.get(n);
    if (!sheet) return false;
    if (n !== current) {
      release(current);
      current = n;
      if (n + 2 < 10)
        void load(n + 2).catch(() => {
          if (!signal.aborted) finish();
        });
    }
    const cell = index % 12;
    ctx.clearRect(0, 0, 448, 560);
    ctx.drawImage(sheet, (cell % 4) * 448, Math.floor(cell / 4) * 560, 448, 560, 0, 0, 448, 560);
    rendered = frame;
    if (frame === 126) release(current);
    return true;
  }
  return { ready, paint };
}

const coords = (el: HTMLElement | SVGSVGElement, x: number, y: number, w: number, h: number) =>
  Object.assign(el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
const xf = (el: HTMLElement, x: number, y: number, s: number) => {
  el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + s + ')';
};

type Flight = {
  main: HTMLElement;
  note: HTMLElement;
  layer: HTMLElement;
  card: HTMLElement;
  q: HTMLElement;
  inp: HTMLInputElement;
  text: string;
  signal: AbortSignal;
  finish: () => void;
};

export function playFlight({ main, note: caption, layer, card, q, inp, text, signal, finish }: Flight) {
  const space = layer.querySelector<HTMLElement>('[data-space]')!;
  const flight = space.querySelector<HTMLElement>('[data-stand]')!;
  const mark = flight.querySelector('svg')!;
  const photo = layer.querySelector('img')!;
  const img = flight.querySelector('canvas')!;
  const ctx = img.getContext('2d');
  if (!ctx || typeof createImageBitmap !== 'function') {
    finish();
    return;
  }
  const cardPhoto = card.querySelector('img')!;
  const [stamp, details, footer] = [styles.fresh, styles.details, styles.cardFooter].map(
    (name) => card.getElementsByClassName(name)[0] as HTMLElement,
  );
  const pane = main.getBoundingClientRect(),
    note = caption.getBoundingClientRect(),
    f = cardPhoto.getBoundingClientRect();
  const w = pane.width,
    h = pane.bottom - note.bottom,
    xpos = pane.left,
    ypos = note.bottom;
  if (
    h < 192 ||
    window.innerHeight <= 465 ||
    parseFloat(getComputedStyle(inp).fontSize) > 22 ||
    f.bottom > pane.bottom
  ) {
    finish();
    return;
  }
  const wh = Math.min(w, (h - 12) * 1.055);
  const cy = h * 0.5;
  const trace = makeTrace(space, flight);
  const pw = Math.min(w * 0.85, w - 48, Math.max(20, h - 26) / 0.7);
  const rw = pw / 0.85,
    cx = 0.376,
    cyJar = 0.516;
  const px = (176.3 - 224) / 448,
    py = (176.1 - 280) / 448;
  const shift = Math.max(0, 13 + (cyJar - 65.4 / 320) * pw - (cy + py * rw));
  const pinnedX = w * 0.5 + px * rw,
    pinnedY = cy + py * rw + shift;

  const target = { x: f.x - xpos, y: f.y - ypos, w: f.width, h: f.height };
  coords(layer, 0, note.bottom - pane.top, w, h);
  coords(space, 0, 0, w, h);
  coords(flight, 0, 0, 448, 560);
  coords(mark, 224 - (448 * 15.437) / 56.4, 280 - (448 * 22.82) / 56.4, (448 * 30.87) / 56.4, (448 * 45.64) / 56.4);

  const dx = target.x + cx * target.w - pinnedX,
    dy = target.y + cyJar * target.h - pinnedY;
  const round = getComputedStyle(cardPhoto).borderTopLeftRadius;
  const rad = Number.parseFloat(round) || 8;
  const draw = (clock: number, rendered: number) => {
    const t = Math.max(0, clock - LEAD);

    // Keep the same camera framing on narrow and short screens. In the last
    // render, the jar's axis is at x = 176.3 and its centre at y = 176.1.

    const settle = curve(t, 1440, 2010),
      zoom = 1.008;
    const width = lerp(wh, w, curve(t, 705, 1060)) + (rw * zoom - w) * settle;
    const height = width * 1.25;
    const lift = Math.max(0, 0.458 * w - 0.5 * h) * curve(t, 705, 1060) * (1 - curve(t, 1100, 1490));
    const offset =
      (h - height) * 0.5 -
      lift +
      0.025 * width * Math.sin(Math.PI * curve(t, 410, 1550)) +
      shift * curve(t, 1550, 2020);
    const travel = curve(t, 2290, 2940),
      land = curve(t, 2320, 2940);
    const tx = travel * dx,
      ty = travel * dy;
    const align = ((zoom - 1) * settle * rw) / 448;
    xf(flight, (w - width) / 2 + tx + (224 - 176.3) * align, offset + ty + (280 - 70) * align, width / 448);
    trace.draw(clock, t, w, width, offset, rendered);
    mark.style.opacity = String(1 - curve(t, 369, 430));
    img.style.opacity = String(curve(t, 255, 376));
    const trim = curve(t, 1730, 2100);
    const feather = (0.0375 + 0.053 * curve(t, 1570, 1860)) * (1 - curve(t, 1870, 2080));
    space.style.maskImage =
      feather > 0.001
        ? 'linear-gradient(to bottom,transparent 0%,black ' +
          feather * 100 +
          '%,black ' +
          (100 - feather * 100) +
          '%,transparent 100%)'
        : 'none';
    const edge = (clamp((w - width) / 35) * 12 + curve(t, 1660, 1870) * 7) * (1 - curve(t, 1830, 2070));
    flight.style.maskImage =
      edge > 0.1
        ? 'linear-gradient(to right,transparent,black ' + edge + '%,black ' + (100 - edge) + '%,transparent)'
        : 'none';
    const kScale = 448 / rw / zoom;
    const cropLeft = 176.3 - (0.376 * 0.85 * 448) / zoom,
      cropTop = 70 + (176.1 - 70 - (0.516 - 65.4 / 320) * 0.85 * 448) / zoom;
    const cropRight = 448 - cropLeft - (0.85 * 448) / zoom,
      cropBase = 560 - cropTop - (0.7 * 0.85 * 448) / zoom;
    flight.style.clipPath = trim
      ? 'inset(' +
        [cropTop, cropRight, cropBase, cropLeft].map((v) => (trim * v).toFixed(3) + 'px').join(' ') +
        ' round ' +
        kScale * rad * trim +
        'px)'
      : 'none';
    // One fully opaque plate under the photograph. Only the image changes
    // opacity, so the background cannot shine through the glass or paper.
    const sw = lerp(pw, target.w, land),
      sca = sw / 320;
    const a = pinnedX + tx - cx * sw,
      b = pinnedY + ty - cyJar * sw;
    xf(photo, a, b, sca);
    const crop = 1 - land;
    photo.style.clipPath = 'inset(' + 65.4 * crop + 'px 0px ' + 30.6 * crop + 'px 0px round ' + rad / sca + 'px)';
    const dissolve = curve(t, 2130, 2320);
    photo.style.opacity = String(t < 2940 ? dissolve : 0);
    space.style.opacity = String(t < 2320 ? 1 : 0);
    card.style.opacity = String(curve(t, 2600, 2820));
    cardPhoto.style.opacity = String(t >= 2940 ? 1 : 0);
    const showInfo = curve(t, 2810, 2965);
    details.style.opacity = String(showInfo);
    details.style.transform = 'translate3d(' + 14 * (1 - showInfo) + 'px,0,0)';
    footer.style.opacity = String(curve(t, 2740, 2980));
    stamp.style.opacity = String(curve(t, 2920, 3040));
    layer.style.visibility = t >= 2940 ? 'hidden' : 'visible';

    const word = text.slice(0, times.filter((k) => k <= clock).length);
    if (q.textContent !== word) q.textContent = word;
    q.style.opacity = String(1 - curve(t, 3160, 3340));

    inp.style.setProperty('--prompt', String(curve(t, 3340, 3570)));
  };

  const reel = frames(ctx, signal, finish);
  let raf = 0,
    previous = 0,
    elapsed = 0,
    stalled = 0;
  const timeout = window.setTimeout(finish, 2500);
  signal.addEventListener(
    'abort',
    () => {
      cancelAnimationFrame(raf);
      clearTimeout(timeout);
      trace.dispose();
      inp.style.removeProperty('--prompt');
      for (const part of [card, cardPhoto, details, stamp, footer]) {
        part.style.opacity = '';
        part.style.transform = '';
      }
    },
    { once: true },
  );

  // One clock drives the projected streets, render, glint, photo and query.
  // A late decode can hold the camera briefly, but never block the input.
  function tick(now: number) {
    const delta = previous ? now - previous : 0;
    previous = now;
    const next = elapsed + Math.min(42, delta);
    const frame = Math.max(16, Math.min(126, Math.round((next - LEAD) * 0.06)));
    if (!reel.paint(frame)) {
      stalled += delta;
      if (stalled > 500) {
        finish();
        return;
      }
    } else {
      stalled = 0;
      elapsed = next;
      draw(elapsed, frame);
    }
    if (elapsed < LEAD + 3570) raf = requestAnimationFrame(tick);
    else finish();
  }
  draw(0, 16);
  Promise.all([reel.ready, photo.decode()])
    .then(() => {
      if (signal.aborted) return;
      window.clearTimeout(timeout);
      layer.dataset.running = 'true';
      raf = requestAnimationFrame(tick);
    })
    .catch(() => {
      if (!signal.aborted) finish();
    });
}
