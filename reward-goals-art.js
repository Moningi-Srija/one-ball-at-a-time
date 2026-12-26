(function attach(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RewardGoalsArt = api;
})(typeof window !== 'undefined' ? window : null, function () {
  // Original SVG silhouettes: fixed geometry only, never user-supplied markup.
  const SHAPES = {
    gift: { body: ['M40 88H160V172Q100 184 40 172Z', 'M32 65H168V92H32Z', 'M99 64Q39 64 54 35Q72 17 100 62Q125 15 146 35Q160 61 101 64Z'], lines: ['M88 67V175M112 67V175', 'M100 63L73 95M100 63L127 95'] },
    book: { body: ['M37 41Q69 24 100 44Q131 24 163 41V168Q130 155 100 174Q69 155 37 168Z'], lines: ['M100 44V174', 'M50 58Q70 49 86 59M50 78Q70 69 86 79M50 98Q70 89 86 99M50 118Q70 109 86 119', 'M115 58Q135 49 151 59M115 78Q135 69 151 79M115 98Q135 89 151 99', 'M131 33V98L141 88L150 98V36'] },
    headphones: { body: ['M35 120V88A65 65 0 0 1 165 88V120H146V88A46 46 0 0 0 54 88V120Z', 'M28 101Q21 101 21 112V153Q21 165 35 165H54Q63 165 63 155V111Q63 101 54 101Z', 'M146 101Q137 101 137 111V155Q137 165 146 165H165Q179 165 179 153V112Q179 101 165 101Z'], lines: ['M45 108V157M155 108V157', 'M64 51Q100 22 136 51'] },
    trip: { body: ['M48 61H152Q165 61 165 74V162Q165 175 152 175H48Q35 175 35 162V74Q35 61 48 61Z'], lines: ['M76 61V40Q100 28 124 40V61', 'M65 65V172M135 65V172', 'M55 177V187M145 177V187', 'M83 98L117 84L127 110L93 124Z', 'M92 99L111 105M108 91L103 114'] },
  };
  // Fixed local artwork only. Progress is measured over the object's visible height,
  // not its transparent margins, so half-earned really reveals half the figure.
  const IMAGES = {
    nails: { href: '/assets/rewards/pink-pearl-nails-v1.png', y: 5, height: 200, top: 15, bottom: 195 },
    sports_bra: { href: '/assets/rewards/pink-racerback-v1.png', y: 5, height: 200, top: 15, bottom: 195 },
    cake: { href: '/assets/rewards/lava-cake-v1.png', y: 5, height: 200, top: 23, bottom: 188 },
    clock: {
      href: '/assets/rewards/digital-clock-v1.png', y: 63, height: 83.32, top: 71.65, bottom: 139.2,
      // Keep the product inside a clean silhouette, excluding stray edge pixels.
      silhouette: 'M27 71.65H173Q185 71.65 189 84L193 96V126Q193 139.2 180 139.2H22Q6.3 139.2 6.3 126V98Q6.3 94 8 89L13 78Q17 71.65 27 71.65Z',
    },
  };
  let sequence = 0;
  function imageFigure(make, svg, image, level, id) {
    const defs = make('defs');
    const fillClip = make('clipPath', { id, clipPathUnits: 'userSpaceOnUse' });
    const reveal = make('rect', { x: 0, y: 0, width: 200, height: 210, class: 'rg-image-level' });
    const fillY = image.bottom - (image.bottom - image.top) * level / 100;
    reveal.style.setProperty('--fill-y', `${fillY}px`);
    fillClip.append(reveal); defs.append(fillClip);
    const artwork = make('g');
    if (image.silhouette) {
      const silhouette = make('clipPath', { id: `${id}-silhouette`, clipPathUnits: 'userSpaceOnUse' });
      silhouette.append(make('path', { d: image.silhouette })); defs.append(silhouette);
      artwork.setAttribute('clip-path', `url(#${id}-silhouette)`);
    }
    const attrs = { href: image.href, x: 0, y: image.y, width: 200, height: image.height, preserveAspectRatio: 'xMidYMid meet' };
    artwork.append(make('image', { ...attrs, class: 'rg-image-ghost' }));
    // At zero there is no revealed layer, including at soft/antialiased edges.
    if (level > 0) {
      const earned = make('image', { ...attrs, class: 'rg-image-earned' });
      if (level < 100) earned.setAttribute('clip-path', `url(#${id})`);
      artwork.append(earned);
    }
    svg.setAttribute('class', 'rg-figure rg-figure-photo');
    svg.append(defs, artwork);
    return svg;
  }
  function figure(doc, shape, percent, colour) {
    const make = (tag, attrs = {}) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
      return node;
    };
    const level = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
    const id = `reward-fill-${++sequence}`;
    const svg = make('svg', { viewBox: '0 0 200 210', 'aria-hidden': 'true', focusable: 'false', class: 'rg-figure' });
    if (Object.hasOwn(IMAGES, shape)) return imageFigure(make, svg, IMAGES[shape], level, id);
    const art = Object.hasOwn(SHAPES, shape) ? SHAPES[shape] : SHAPES.gift;
    const defs = make('defs'), clip = make('clipPath', { id });
    art.body.forEach(d => clip.append(make('path', { d })));
    defs.append(clip); svg.append(defs);
    const background = make('g', { fill: '#fffafc' });
    art.body.forEach(d => background.append(make('path', { d })));
    svg.append(background);
    const clipped = make('g', { 'clip-path': `url(#${id})` });
    const liquid = make('g', { class: 'rg-liquid' });
    liquid.style.setProperty('--fill-y', `${190 * (1 - level / 100)}px`);
    liquid.append(make('rect', { x: 0, y: 0, width: 200, height: 210, fill: colour, opacity: .78 }));
    const wave = make('path', { d: 'M-200 0Q-175-10-150 0T-100 0T-50 0T0 0T50 0T100 0T150 0T200 0T250 0T300 0T350 0T400 0V20H-200Z', fill: colour, class: 'rg-wave' });
    liquid.append(wave); clipped.append(liquid); svg.append(clipped);
    const outline = make('g', { fill: 'none', stroke: '#624052', 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    [...art.body, ...art.lines].forEach(d => outline.append(make('path', { d })));
    svg.append(outline);
    return svg;
  }
  return { figure };
});
