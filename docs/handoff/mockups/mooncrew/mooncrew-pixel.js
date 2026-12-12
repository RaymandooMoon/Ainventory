// Mooncrew pixel engine (mockup only): layered chibi sprites + a pixel isometric office.
// Sprites are 16x24 string maps; '.' is transparent. Layers stack BODY → OUTFIT → HAIR → ACC.
(function () {
  const INK = '#2B2D5C';

  const BODY = [
    '................', '................', '....oooooooo....', '...osssssssso...',
    '..osssssssssso..', '..osssssssssso..', '..ossossssosso..', '..ossossssosso..',
    '..oscsssssscso..', '...osssssssso...', '....oSSSSSSo....', '......osso......',
    '....oooooooo....', '...ouuuuuuuuo...', '..ouuuuuuuuuuo..', '..ouuuuuuuuuuo..',
    '..ouuuuuuuuuuo..', '..osuuuuuuuuso..', '...oppppppppo...', '...opppoopppo...',
    '...opppoopppo...', '...okkkookkko...', '...oooo..oooo...', '................',
  ];
  const WALK = {
    19: '...opppoopppo...', 20: '..opppo..oppo...', 21: '..okkko..okko...', 22: '..ooooo..oooo...',
  };

  const OUTFITS = {
    hoodie: { 11: '.....oTTTTo.....', 12: '....oTttttTo....', 13: '...otttttttto...', 14: '..ottttwwtttto..',
      15: '..otttttttttto..', 16: '..oTttTTTTttTo..', 17: '....TTTTTTTT....' },
    blazer: { 12: '....otwwwwto....', 13: '...ottwrrwtto...', 14: '..otttwrrwttto..', 15: '..ottttwwtttto..',
      16: '..ottttTTtttto..', 17: '....tttttttt....' },
    sweater: { 12: '....otttttto....', 13: '...otttttttto...', 14: '..owwwwwwwwwwo..', 15: '..otttttttttto..',
      16: '..oTTTTTTTTTTo..', 17: '....TTTTTTTT....' },
    labcoat: { 12: '....otaaaato....', 13: '...ottaaaatto...', 14: '..otttaaaattto..', 15: '..otttaaaattto..',
      16: '..ottTtaatTtto..', 17: '....tttttttt....', 18: '...otttttttto...' },
    apron: { 12: '....owwwwwwo....', 13: '...owttttttwo...', 14: '..owwttttttwwo..', 15: '..owwttttttwwo..',
      16: '..owwtTTTTtwwo..', 17: '....tttttttt....', 18: '...otttttttto...' },
  };

  const HAIR = {
    crop: { 1: '.....oooooo.....', 2: '....ohhhhhho....', 3: '...ohhhhhhhho...', 4: '..ohhhhHhhhhho..',
      5: '..ohHh....hHho..', 6: '..oh........ho..' },
    bob: { 1: '....oooooooo....', 2: '...ohhhhhhhho...', 3: '..ohhhhhhhhhho..', 4: '.ohhhhhhhhhhhho.',
      5: '.ohhhHhhhhhhhho.', 6: '.ohh........hho.', 7: '.ohh........hho.', 8: '.ohh........hho.',
      9: '.oHH........HHo.', 10: '..oo........oo..' },
    long: { 1: '....oooooooo....', 2: '...ohhhhhhhho...', 3: '..ohhhhhhhhhho..', 4: '.ohhhhhhhhhhhho.',
      5: '.ohhhHhhhhhhhho.', 6: '.ohh........hho.', 7: '.ohh........hho.', 8: '.ohh........hho.',
      9: '.ohh........hho.', 10: '.ohh........hho.', 11: '.ohh........hho.', 12: '.ohho......ohho.',
      13: '.ohho......ohho.', 14: '.oHHo......oHHo.', 15: '..oo........oo..' },
    bun: { 0: '......oooo......', 1: '.....ohhhho.....', 2: '....ohhhhhho....', 3: '...ohhhhhhhho...',
      4: '..ohhhhHhhhhho..', 5: '..ohHh....hHho..', 6: '..oh........ho..' },
    curly: { 0: '....oooooooo....', 1: '..oohhhhhhhhoo..', 2: '.ohhhHhhhhHhhho.', 3: 'ohhHhhhhhhhhHhho',
      4: 'ohhhhhHhhHhhhhho', 5: 'ohhh........hhho', 6: '.ohh........hho.', 7: '..oo........oo..' },
    beanie: { 0: '.......oo.......', 1: '......obbo......', 2: '....oobbbboo....', 3: '...obbbbbbbbo...',
      4: '..obbbbbbbbbbo..', 5: '..oBBBBBBBBBBo..', 6: '..oh........ho..' },
  };

  const ACC = {
    none: {},
    glasses: { 5: '...oooo..oooo...', 6: '...o..oooo..o...', 7: '...o..o..o..o...', 8: '...oooo..oooo...' },
    headphones: { 1: '....oddddddo....', 2: '...od......do...', 3: '..od........do..', 4: '..od........do..',
      5: '.oaao......oaao.', 6: '.oaao......oaao.', 7: '.oaao......oaao.', 8: '..oo........oo..' },
    badge: { 14: '........oooo....', 15: '........owwo....', 16: '........oaao....', 17: '........oooo....' },
    mug: { 15: '............ooo.', 16: '...........owwoo', 17: '...........owwo.', 18: '...........oooo.' },
  };

  const SKINS = [['#F6D7BE', '#E4B898'], ['#E9B98F', '#D39C70'], ['#C98B5E', '#AE7148'], ['#8D5A3B', '#74472D']];

  function palette(look) {
    const [s, S] = SKINS[look.skin % SKINS.length];
    return {
      o: INK, s, S, c: '#F29C8A', u: '#E8E4F0', p: '#3E4177', k: '#1E2042',
      t: look.top, T: shade(look.top, 0.78), w: '#FFFDF7', r: '#FF6F5E', a: look.accent || '#3FB8A0',
      h: look.hair, H: shade(look.hair, 0.75), b: look.hat || '#FF6F5E', B: shade(look.hat || '#FF6F5E', 0.75),
      d: '#4A4D7A',
    };
  }

  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
    const r = ch(n >> 16), g = ch((n >> 8) & 255), b = ch(n & 255);
    return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
  }

  function layerRows(layer, frame) {
    if (layer === 'body') return BODY.map((row, i) => (frame === 1 && WALK[i]) || row);
    return null;
  }

  // Returns ordered [rowsObject, ...] for a look. rows objects map rowIndex → string.
  function stack(look, opts = {}) {
    const only = opts.only;
    const want = (k) => !only || only.includes(k);
    const out = [];
    if (want('body')) out.push(Object.fromEntries(layerRows('body', opts.frame).map((r, i) => [i, r])));
    if (want('outfit') && OUTFITS[look.outfit]) out.push(OUTFITS[look.outfit]);
    if (want('hair') && HAIR[look.hairStyle]) out.push(HAIR[look.hairStyle]);
    if (want('acc') && ACC[look.acc]) out.push(ACC[look.acc]);
    return out;
  }

  function drawSprite(ctx, look, x, y, opts = {}) {
    const pal = palette(look);
    const rowsList = stack(look, opts);
    const maxRow = opts.cropRows ?? 24;
    for (const rows of rowsList) {
      for (const [ri, row] of Object.entries(rows)) {
        const r = Number(ri);
        if (r >= maxRow) continue;
        for (let cx = 0; cx < row.length; cx++) {
          const ch = row[cx];
          if (ch === '.' || !pal[ch]) continue;
          ctx.fillStyle = pal[ch];
          ctx.fillRect(x + cx, y + r, 1, 1);
        }
      }
    }
  }

  // ---------- pixel isometric primitives ----------
  function fillPoly(ctx, pts, color) {
    ctx.fillStyle = color;
    const ys = pts.map((p) => p[1]);
    const y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys));
    for (let y = y0; y < y1; y++) {
      const yc = y + 0.5, xs = [];
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
        if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) xs.push(ax + ((yc - ay) / (by - ay)) * (bx - ax));
      }
      xs.sort((m, n) => m - n);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const a = Math.round(xs[i]), b = Math.round(xs[i + 1]);
        if (b > a) ctx.fillRect(a, y, b - a, 1);
      }
    }
  }

  function line(ctx, a, b, color) {
    ctx.fillStyle = color;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const n = Math.max(Math.abs(dx), Math.abs(dy));
    for (let i = 0; i <= n; i++) {
      const t = n ? i / n : 0;
      ctx.fillRect(Math.floor(a[0] + dx * t), Math.floor(a[1] + dy * t), 1, 1);
    }
  }

  function makeIso(ox, oy) {
    const P = (x, y, z) => [ox + 2 * (x - y), oy + (x + y) - z];
    function box(x, y, z, w, d, h, c) {
      const top = [P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)];
      const left = [P(x, y + d, z + h), P(x + w, y + d, z + h), P(x + w, y + d, z), P(x, y + d, z)];
      const right = [P(x + w, y, z + h), P(x + w, y + d, z + h), P(x + w, y + d, z), P(x + w, y, z)];
      return (ctx) => {
        if (h > 0) { fillPoly(ctx, left, c.left); fillPoly(ctx, right, c.right); }
        fillPoly(ctx, top, c.top);
        if (c.edge) {
          line(ctx, top[3], top[2], c.edge);
          line(ctx, top[2], top[1], c.edge);
          if (h > 0) line(ctx, top[2], P(x + w, y + d, z), c.edge);
        }
      };
    }
    return { P, box };
  }

  function disc(ctx, cx, cy, r, color) {
    ctx.fillStyle = color;
    for (let y = -r; y <= r; y++) {
      const w = Math.floor(Math.sqrt(r * r - y * y) + 0.3);
      ctx.fillRect(cx - w, cy + y, 2 * w + 1, 1);
    }
  }

  function bubble(ctx, x, y, kind) {
    const fg = { '!': '#FF6F5E', '?': '#F2B843', '…': '#3FB8A0', '♥': '#FF6F5E' }[kind] || INK;
    ctx.fillStyle = INK; ctx.fillRect(x, y, 9, 8); ctx.fillRect(x + 3, y + 8, 2, 1);
    ctx.fillStyle = '#FFFDF7'; ctx.fillRect(x + 1, y + 1, 7, 6); ctx.fillRect(x + 3, y + 7, 2, 1);
    ctx.fillStyle = fg;
    if (kind === '!') { ctx.fillRect(x + 4, y + 2, 1, 3); ctx.fillRect(x + 4, y + 6, 1, 1); }
    else if (kind === '?') { ctx.fillRect(x + 3, y + 2, 3, 1); ctx.fillRect(x + 5, y + 3, 1, 1); ctx.fillRect(x + 4, y + 4, 1, 1); ctx.fillRect(x + 4, y + 6, 1, 1); }
    else { ctx.fillRect(x + 2, y + 4, 1, 1); ctx.fillRect(x + 4, y + 4, 1, 1); ctx.fillRect(x + 6, y + 4, 1, 1); }
  }

  const WOOD = { top: '#D9A877', left: '#B98656', right: '#A57448', edge: '#F0C996' };
  const DESK = { top: '#F7F0E1', left: '#D8CCB2', right: '#C4B79B', edge: '#FFFDF7' };
  const DARK = { top: '#3E4177', left: '#2B2D5C', right: '#24264D', edge: '#565A99' };

  // Draws an office; agents: [{look, at:[x,y], state:'working'|'break'|'blocked'|'walking'|'waiting', seat:true}]
  function drawOffice(ctx, spec, t) {
    const { W, D, H, ox, oy } = spec;
    const { P, box } = makeIso(ox, oy);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    // walls
    fillPoly(ctx, [P(0, 0, H), P(0, D, H), P(0, D, 0), P(0, 0, 0)], '#E9DDC4');
    fillPoly(ctx, [P(0, 0, H), P(W, 0, H), P(W, 0, 0), P(0, 0, 0)], '#F3E9D4');
    line(ctx, P(0, 0, H), P(0, D, H), INK); line(ctx, P(0, 0, H), P(W, 0, H), INK); line(ctx, P(0, 0, H), P(0, 0, 0), '#CDBF9F');
    fillPoly(ctx, [P(0, 0, 3), P(W, 0, 3), P(W, 0, 0), P(0, 0, 0)], '#D6C7A6');
    fillPoly(ctx, [P(0, 0, 3), P(0, D, 3), P(0, D, 0), P(0, 0, 0)], '#CBBB98');
    // window with night sky + moon on back-right wall
    const wx0 = spec.win[0], wx1 = spec.win[1], wz0 = H - 26, wz1 = H - 6;
    fillPoly(ctx, [P(wx0 - 1, 0, wz1 + 1), P(wx1 + 1, 0, wz1 + 1), P(wx1 + 1, 0, wz0 - 1), P(wx0 - 1, 0, wz0 - 1)], INK);
    fillPoly(ctx, [P(wx0, 0, wz1), P(wx1, 0, wz1), P(wx1, 0, wz0), P(wx0, 0, wz0)], '#2F3270');
    const sky = P((wx0 + wx1) / 2, 0, (wz0 + wz1) / 2);
    const tw = (i) => ((Math.floor(t / 400) + i) % 5 === 0 ? '#F2B843' : '#FFFDF7');
    [[-10, -6], [6, -9], [12, 2], [-4, 5], [-14, 3], [2, -3]].forEach(([dx, dy], i) => {
      ctx.fillStyle = tw(i); ctx.fillRect(sky[0] + dx, sky[1] + dy + Math.round(dx / 2), 1, 1);
    });
    disc(ctx, sky[0] + 4, sky[1] + 1, 5, '#F2B843');
    disc(ctx, sky[0] + 6, sky[1] - 1, 4, '#2F3270');
    line(ctx, P((wx0 + wx1) / 2, 0, wz1), P((wx0 + wx1) / 2, 0, wz0), INK);
    // floor
    fillPoly(ctx, [P(0, 0, 0), P(W, 0, 0), P(W, D, 0), P(0, D, 0)], WOOD.top);
    for (let y = 3; y < D; y += 4) line(ctx, P(0, y, 0), P(W, y, 0), '#CB9867');
    line(ctx, P(W, 0, 0), P(W, D, 0), INK); line(ctx, P(0, D, 0), P(W, D, 0), INK);
    fillPoly(ctx, [P(W, 0, 0), P(W, D, 0), P(W, D, -3), P(W, 0, -3)], WOOD.right);
    fillPoly(ctx, [P(0, D, 0), P(W, D, 0), P(W, D, -3), P(0, D, -3)], WOOD.left);
    // rug
    if (spec.rug) fillPoly(ctx, [P(...spec.rug[0], 0), P(spec.rug[1][0], spec.rug[0][1], 0), P(...spec.rug[1], 0), P(spec.rug[0][0], spec.rug[1][1], 0)], '#3FB8A0');

    const items = [];
    for (const prop of spec.props || []) items.push({ depth: depthOf(prop), draw: () => drawProp(ctx, P, box, prop, t) });
    for (const ag of spec.agents || []) items.push({ depth: ag.at[0] + ag.at[1] - 0.5, draw: () => drawAgent(ctx, P, ag, t) });
    items.sort((a, b) => a.depth - b.depth).forEach((i) => i.draw());
  }

  const SIZE = { desk: [10, 5], plant: [3, 3], shelf: [3, 12], coffee: [5, 4], door: [0, 0] };
  function depthOf(prop) {
    const [w, d] = SIZE[prop.type] || [0, 0];
    return prop.type === 'door' ? -1 : prop.at[0] + prop.at[1] + (w + d) / 2;
  }

  function drawProp(ctx, P, box, prop, t) {
    const [x, y] = prop.at;
    if (prop.type === 'desk') {
      box(x, y, 0, 1, 1, 7, DARK)(ctx); box(x + 9, y, 0, 1, 1, 7, DARK)(ctx);
      box(x, y + 4, 0, 1, 1, 7, DARK)(ctx); box(x + 9, y + 4, 0, 1, 1, 7, DARK)(ctx);
      box(x, y, 7, 10, 5, 1, DESK)(ctx);
      const on = prop.on !== false;
      const glow = on ? (Math.floor(t / 600) % 2 ? '#9BE3D3' : '#BFF0E4') : '#4A4D7A';
      box(x + 2, y + 1, 8, 1, 3, 6, { top: '#2B2D5C', left: '#2B2D5C', right: glow, edge: '#565A99' })(ctx);
      box(x + 6, y + 2, 8, 2, 2, 1, { top: '#FFFDF7', left: '#C4B79B', right: '#B5A889' })(ctx);
    } else if (prop.type === 'plant') {
      box(x, y, 0, 3, 3, 4, { top: '#5A3B2A', left: '#FF6F5E', right: '#D9574A' })(ctx);
      const p = P(x + 1.5, y + 1.5, 4);
      disc(ctx, p[0], p[1] - 5, 5, '#2E8C78'); disc(ctx, p[0] - 2, p[1] - 7, 3, '#3FB8A0'); disc(ctx, p[0] + 3, p[1] - 9, 2, '#57CDB4');
    } else if (prop.type === 'shelf') {
      box(x, y, 0, 3, 12, 22, { top: '#B98656', left: '#A57448', right: '#8C6038', edge: '#D9A877' })(ctx);
      const cols = ['#FF6F5E', '#F2B843', '#3FB8A0', '#F7F0E1', '#6E72C0'];
      for (let s = 0; s < 3; s++) for (let b = 0; b < 5; b++) {
        const z = 3 + s * 7, yy = y + 1 + b * 2;
        fillPoly(ctx, [P(x + 3, yy, z + 5), P(x + 3, yy + 1.5, z + 5), P(x + 3, yy + 1.5, z), P(x + 3, yy, z)], cols[(b + s * 2) % 5]);
      }
    } else if (prop.type === 'coffee') {
      box(x, y, 0, 5, 4, 9, { top: '#F7F0E1', left: '#D8CCB2', right: '#C4B79B', edge: '#FFFDF7' })(ctx);
      box(x + 1, y + 1, 9, 3, 2, 6, { top: '#3E4177', left: '#2B2D5C', right: '#565A99' })(ctx);
      const p = P(x + 4, y + 2, 13);
      ctx.fillStyle = '#F2B843'; ctx.fillRect(p[0], p[1], 1, 1);
      if (Math.floor(t / 500) % 2) { ctx.fillStyle = '#FFFDF7'; ctx.fillRect(p[0] - 3, p[1] - 6, 1, 2); ctx.fillRect(p[0] - 2, p[1] - 9, 1, 2); }
    } else if (prop.type === 'door') {
      fillPoly(ctx, [P(0, y, 18), P(0, y + 7, 18), P(0, y + 7, 0), P(0, y, 0)], '#2B2D5C');
      fillPoly(ctx, [P(0, y + 1, 17), P(0, y + 6, 17), P(0, y + 6, 0), P(0, y + 1, 0)], '#F2B843');
    }
  }

  function drawAgent(ctx, P, ag, t) {
    const [fx, fy] = P(ag.at[0], ag.at[1], 0);
    const bob = ag.state === 'working' ? (Math.floor(t / 250) % 2) : (ag.state === 'walking' ? 0 : Math.floor(t / 700) % 2);
    const frame = ag.state === 'walking' ? Math.floor(t / 220) % 2 : 0;
    const x = fx - 8, y = fy - 23 - (ag.seat ? 4 : 0) + (ag.state === 'working' ? 0 : -bob);
    // shadow
    ctx.fillStyle = 'rgba(43,45,92,0.25)'; ctx.fillRect(fx - 5, fy - 1, 10, 2);
    drawSprite(ctx, ag.look, x, y, { frame, cropRows: ag.seat ? 18 : 24 });
    if (ag.state === 'working' && bob) { ctx.fillStyle = palette(ag.look).s; ctx.fillRect(x + 3, y + 17, 1, 1); }
    const mark = { blocked: '!', waiting: '?', break: '♥' }[ag.state];
    if (mark) bubble(ctx, x + 11, y - 8 - (Math.floor(t / 400) % 2), mark);
  }

  function mount(canvas, scale, render) {
    const ctx = canvas.getContext('2d');
    canvas.style.width = canvas.width * scale + 'px';
    canvas.style.height = canvas.height * scale + 'px';
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches || /still/.test(location.hash);
    const loop = (t) => { render(ctx, t); if (!still) requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  window.Mooncrew = { drawSprite, drawOffice, mount, bubble, OUTFITS, HAIR, ACC, SKINS, INK };
})();
