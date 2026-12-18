// Frame times, in milliseconds, match the approved v5 camera and its 60 fps render.
export const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const curve = (x: number, s: number, e: number) => {
  const u = clamp((x - s) / (e - s));
  return u * u * (3 - 2 * u);
};
export const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

// All coordinates are invented. They are local to the question mark, with the
// origin at the centre of the little roof. The two lines meet behind that roof.
export function makeTrace(space: HTMLElement, flight: HTMLElement) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('data-streets', '');
  svg.setAttribute('viewBox', '-236 -372 472 514');
  svg.setAttribute('width', '472');
  svg.setAttribute('height', '514');
  space.insertBefore(svg, flight);
  const add = <T extends keyof SVGElementTagNameMap>(
    par: Element,
    tag: T,
    attrs: Record<string, string | number>,
  ) => {
    const el = document.createElementNS(ns, tag);
    for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, String(val));
    par.appendChild(el);
    return el;
  };
  const defs = add(svg, 'defs', {});
  const fade = add(defs, 'radialGradient', { id: 'welcome-falloff', cx: '.5', cy: '.5', r: '.5' });
  for (const [at, a] of [
    [0, 1],
    [0.51, 1],
    [0.73, 0.8],
    [0.9, 0.3],
    [1, 0],
  ])
    add(fade, 'stop', { offset: at, 'stop-color': 'white', 'stop-opacity': a });
  const fadeMask = add(defs, 'mask', {
    id: 'welcome-cityFade',
    maskUnits: 'userSpaceOnUse',
    x: -226,
    y: -362,
    width: 452,
    height: 503,
  });
  add(fadeMask, 'ellipse', { cx: 5, cy: -110, rx: 206, ry: 205, fill: 'url(#welcome-falloff)' });
  const tint = add(defs, 'linearGradient', { id: 'welcome-tint', x1: '0%', y1: '0%', x2: '35%', y2: '100%' });
  for (const [at, c] of [
    [0, '#6440e6'],
    [0.48, '#8328da'],
    [1, '#9900cc'],
  ])
    add(tint, 'stop', { offset: at, 'stop-color': c });
  const town = add(svg, 'g', { mask: 'url(#welcome-cityFade)' });
  const streets = add(town, 'g', { fill: 'none', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
  const avenues = [
    'M-136 -354V-135Q-136 -127 -130 -121L-86 -77Q-81 -72 -81 -64V123',
    'M-237 -77H23Q52 -77 72 -97L92 -117Q99 -124 110 -124H240',
    'M-81 -315V-77 M-228 -193H-107 M-210 -146H-136 M-136 -222H-44',
    'M-225 -36H-51Q-42 -36 -35 -29L-11 -5Q-6 0 2 0H236',
    'M-210 63H230 M-107 -269V-98 M-136 -127H-81 M-180 -299V94 M-136 -77V64',
    'M133 -324V-132Q133 -124 127 -118L105 -96Q99 -90 99 -82V-50Q99 -39 88 -39H69Q61 -39 55 -33L29 -7Q22 0 12 0H0',
    'M61 -330V-86 M99 -296V-124 M-195 -269H214 M61 -222H240 M61 -176H230',
    'M61 -86V-39H234 M99 -84H211 M168 -293V0 M-39 -36L-138 63 M99 -39V100 M22 0V92 M-136 0H-221',
    'M-136 -127V-77 M133 -124V0 M22 33H216 M-180 -269L-224 -313 M-44 -317V-222',
  ];
  const path = avenues.join(' ');
  add(streets, 'path', { d: path, stroke: '#c5b6de', 'stroke-width': 9, opacity: 0.54 });
  add(streets, 'path', { d: path, stroke: '#ffffff', 'stroke-width': 6.7, opacity: 0.99 });
  const sweep = add(svg, 'g', { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  const pip = (g: SVGElement, x: number, y: number, r: number, fill: string, stroke = 'none', weight = 0) =>
    add(g, 'circle', { cx: x, cy: y, r, fill, stroke, 'stroke-width': weight });
  function from(
    x: number,
    y: number,
    d: string,
    start: number,
    finish: number,
    colour: string,
    ink: string,
    thickness: number,
  ) {
    const group = add(sweep, 'g', {});
    const track = add(group, 'g', { fill: 'none' });
    const casing = add(track, 'path', { d, stroke: 'white', 'stroke-width': thickness + 2.8 });
    const line = add(track, 'path', { d, stroke: ink, 'stroke-width': thickness });
    const len = line.getTotalLength();
    for (const p of [casing, line]) p.setAttribute('stroke-dasharray', len + ' ' + (len + 4));
    const head = add(group, 'g', {});
    pip(head, 0, 0, thickness * 1.06, colour, 'white', 1.85);
    const origin = add(group, 'g', {});
    const echo = pip(origin, 0, 0, 16, colour);
    const ring = pip(origin, 0, 0, 10, 'none', colour, 0.95);
    pip(origin, 0, 0, 6.1, colour, '#fff', 2.8);
    return (clock: number) => {
      const show = curve(clock, start - 160, start + 26);
      group.style.opacity = String(show);
      if (!show) return;
      const dt = clamp((clock - start) / (finish - start));
      const u = dt * 0.49 + 0.51 * dt * dt * (3 - 2 * dt);
      const dis = u * len,
        tip = line.getPointAtLength(dis);
      for (const p of [casing, line]) p.setAttribute('stroke-dashoffset', String(len - dis));
      track.style.opacity = String(curve(clock, start, start + 25));
      head.setAttribute('transform', 'translate(' + tip.x + ' ' + tip.y + ')');
      head.style.opacity = String(curve(clock, start + 7, start + 85) * curve(len - dis, 14, 45));
      const lead = curve(clock, start - 90, start + 270);
      origin.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + (0.48 + 0.52 * show) + ')');
      echo.setAttribute('r', String(12 + 4 * lead));
      echo.style.opacity = String(0.15 - 0.055 * lead);
      ring.setAttribute('r', String(7 + 17 * lead));
      ring.style.opacity = String(0.46 * (1 - lead));
    };
  }
  const east = from(
    133,
    -176,
    'M133 -176V-132Q133 -124 127 -118L105 -96Q99 -90 99 -82V-50Q99 -39 88 -39H69Q61 -39 55 -33L29 -7Q22 0 12 0H0',
    415,
    1595,
    '#9366e3',
    '#ab7dea',
    3.65,
  );
  const west = from(
    -136,
    -193,
    'M-136 -193V-135 Q-136 -127 -130 -121L-86 -77 Q-81 -72 -81 -64V-46 Q-81 -36 -71 -36 H-51 Q-42 -36 -35 -29L-11 -5 Q-6 0 2 0',
    260,
    1615,
    '#6440e6',
    'url(#welcome-tint)',
    4.45,
  );
  const arrive = add(svg, 'g', { transform: 'matrix(1 0 -.129 1 0 0)' });
  const glow = pip(arrive, 0, 0, 28, '#9900cc');
  const rim = pip(arrive, 0, 0, 28, 'none', '#a13cc9', 1.32);
  // The point of the mark is the pavilion roof. A single gleam follows it
  // in its own projected plane 5.26 world units above the streets.
  const roof = add(space, 'svg', { 'data-glint': '', width: 192, height: 192, viewBox: '-6 -6 12 12' });
  roof.style.cssText =
    'position:absolute;top:0;left:0;pointer-events:none;transform-origin:0 0;overflow:visible;opacity:0';
  const palette = add(roof, 'defs', {});
  const light = add(palette, 'radialGradient', { id: 'welcome-reflex', cx: '48%', cy: '47%', r: '53%' });
  for (const [at, c, a] of [
    [0, '#fff9ff', 0.94],
    [0.31, '#ffeaff', 0.83],
    [0.66, '#f9caff', 0.57],
    [0.9, '#f9ccff', 0.28],
    [1, '#f0adff', 0],
  ])
    add(light, 'stop', { offset: at, 'stop-color': c, 'stop-opacity': a });
  const plane = add(roof, 'g', { transform: 'matrix(1 0 -.129 1 0 0)' });
  const shine = pip(plane, 0, 0, 4.31, 'url(#welcome-reflex)');
  const specular = pip(plane, 0, 0, 4.16, 'none', '#fff1ff', 0.075);
  const soft = pip(plane, 0, 0, 5.9, 'url(#welcome-reflex)');

  // Follow the camera optically as it tips off the overhead view.
  // The fictitious streets are one flat ground plane, behind the market.
  const rad = Math.PI / 180,
    rot = 9 * rad,
    rc = Math.cos(rot),
    rs = Math.sin(rot),
    units = 56.4 / 360;
  let hidden = false;
  const draw = (clock: number, t: number, w: number, width: number, offset: number, frame: number) => {
    if (t > 1410) {
      if (!hidden) {
        svg.style.display = 'none';
        roof.style.display = 'none';
        hidden = true;
      }
      return;
    }

    const cam = frame < 16 || t < 270 ? t : (frame * 1000) / 60;
    const move = curve(cam, 395, 1600),
      dolly = curve(cam, 220, 940),
      sn = Math.sin(Math.PI * move);
    const pitch = rad * (76 * move),
      yaw = rad * (13 * sn + 5.7 * move);
    const cp = Math.cos(pitch),
      sp = Math.sin(pitch),
      ca = Math.cos(yaw),
      sa = Math.sin(yaw);
    const span = lerp(56.4, 12.15, move) - 1.7 * dolly * (1 - move);
    const lens = 49 + 87 * (1 - move) ** 3,
      dist = (span * lens) / 36;
    const aimZ = lerp(5.26, 2.55, move);
    const project = (X: number, Y: number, Z: number) => {
      const x = X - 3.337 * (1 - move),
        y = Y - lerp(18.48, -0.56, move),
        cz = aimZ - Z;
      const v = x * sa - y * ca;
      const z = (dist - sp * v + cp * cz) / dist;
      return [
        ((x * ca + y * sa) * width) / span + w * 0.5 * z,
        ((v * cp + sp * cz) * width) / span + (offset + width * (0.625 + 0.033 * sn * sn)) * z,
        z,
      ];
    };
    const mount = (element: SVGSVGElement, fn: (x: number, y: number) => number[]) => {
      const o = fn(0, 0),
        a = fn(1, 0).map((v, i) => v - o[i]),
        b = fn(0, 1).map((v, i) => v - o[i]);
      element.style.transform =
        'matrix3d(' + [a[0], a[1], 0, a[2], b[0], b[1], 0, b[2], 0, 0, 1, 0, o[0], o[1], 0, o[2]].join(',') + ')';
    };
    mount(svg, (i, j) =>
      project(
        ((i - 236) * rc - (j - 372) * rs) * units,
        (-(j - 372) * rc - (i - 236) * rs) * units,
        5.26 * (1 - curve(cam, 355, 775)),
      ),
    );
    town.style.opacity = String(0.62 * curve(clock, 85, 424) * (1 - curve(t, 604, 1190)));
    sweep.style.opacity = String(1 - curve(t, 1130, 1315));
    east(clock);
    west(clock);
    // The sweep lands during the descent. Carry its light out along the ground
    // and let the roof catch the reflection before the close-up of the stand.
    const ripple = curve(t, 1120, 1400),
      arrived = curve(t, 1120, 1205);
    rim.setAttribute('r', String(25 + 22 * ripple));
    rim.style.opacity = String(0.76 * arrived * (1 - ripple));
    glow.setAttribute('r', String(26 + 18 * ripple));
    glow.style.opacity = String(0.22 * arrived * (1 - ripple));
    const flash = curve(t, 1130, 1210) * (1 - curve(t, 1210, 1405));
    if (flash > 0) mount(roof, (i, j) => project(i / 16 - 6, 6 - j / 16, 5.26));
    roof.style.opacity = String(flash * 0.72);
    shine.setAttribute('r', String(2.3 + 2 * curve(t, 1130, 1220)));
    specular.setAttribute('r', String(3.62 + 0.45 * curve(t, 1130, 1210)));
    specular.style.opacity = String(0.8 * (1 - curve(t, 1210, 1330)));
    soft.style.opacity = String(0.18 * curve(t, 1150, 1220));
  };
  return {
    draw,
    dispose() {
      svg.remove();
      roof.remove();
    },
  };
}
