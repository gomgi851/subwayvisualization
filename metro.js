// 지도 엔진: 실제 위치(p=0) <-> 노선도(p=1) 모핑, 이동·확대, 전국 보기, 역 이름 배치.
// 선·점·땅은 캔버스 한 장에, 글자만 SVG에 그린다(글자는 CSS로 꾸미고 부드럽게 나타난다).
(() => {
  const D = window.SUBWAY, LAND = window.LAND, NS = 'http://www.w3.org/2000/svg';
  const el = (tag, cls, parent) => { const e = document.createElementNS(NS, tag); if (cls) e.setAttribute('class', cls); parent?.append(e); return e; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const inOut = t => t < .5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2;
  const glide = t => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
  function trace(c, g, s, t, close) {
    const u = 1 - t;
    c.moveTo(g[0] * u + s[0] * t, g[1] * u + s[1] * t);
    for (let i = 2; i < g.length; i += 2) c.lineTo(g[i] * u + s[i] * t, g[i + 1] * u + s[i + 1] * t);
    if (close) c.closePath();
  }
  // 땅: 차분으로 적힌 고리를 푼다. gap보다 촘촘한 점은 건너뛴다(멀리서 볼 때 쓰는 가벼운 판)
  function shape(rings, gap, open) {
    const path = new Path2D();
    for (const r of rings) {
      if (gap && !open) {                 // 이 축척에서 점보다 작은 섬(독도는 따로 찍는다)
        let x = 0, y = 0, w = 0, h = 0, x0 = 0, y0 = 0; for (let i = 2; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; w = Math.max(w, x); h = Math.max(h, y); x0 = Math.min(x0, x); y0 = Math.min(y0, y); }
        if (Math.max(w - x0, h - y0) < gap * 20) continue;
      }
      let x = r[0], y = r[1], px = x, py = y; path.moveTo(x / 20, y / 20);
      for (let i = 2; i < r.length; i += 2) {
        x += r[i]; y += r[i + 1];
        if (gap && i + 2 < r.length && Math.abs(x - px) + Math.abs(y - py) < gap * 20) continue;
        path.lineTo(x / 20, y / 20); px = x; py = y;
      }
      if (!open) path.closePath();
    }
    return path;
  }

  window.createMetro = (host, opts = {}) => {
    const o = Object.assign({
      duration: 2200, delay: () => 0,      // (line, index) => 0..0.5, 노선별 출발 지연
      line: 1.8, ring: 1.25, dot: 1, node: 2.3, cap: 1, font: 11, fontNode: 12, // 화면 px (800px 지도 기준)
      pad: [24, 24, 24, 24],               // 위 오른쪽 아래 왼쪽
      color: {}, start: 0, maxZoom: 16,
      cover: () => 0,                      // 역 카드가 가리는 아래쪽 높이(px)
      onMode() {}, onSelect() {}, onOverview() {},
    }, opts);
    const C = Object.assign({ land: 'rgb(190 220 255/.09)', coast: 'rgb(214 232 255/.34)', metro: 'rgb(190 220 255/.1)', border: 'rgb(226 239 255/.5)', seoul: 'rgb(190 220 255/.1)', seoulEdge: 'rgb(255 255 255/.62)', river: 'rgb(140 205 255/.24)', capIn: '#0b2145', ink: '#fff' }, o.color);
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d'), svg = el('svg', 'm-text');
    canvas.className = 'm-canvas'; host.append(canvas, svg);
    const root = el('g', '', svg), places = el('g', 'm-places', root), labels = el('g', 'm-labels', root);

    const lines = D.lines.map(l => ({ ...l, paths: l.paths.map(p => {
      const g = [], s = []; p.edges.forEach((e, k) => { g.push(...e.g.slice(k && 2)); s.push(...e.s.slice(k && 2)); });
      return { g: Float32Array.from(g), s: Float32Array.from(s), loop: p.loop };
    }) }));
    const stations = D.stations.map(st => {
      const lineIds = [...new Set(st.dots.map(d => D.lines[d.l].id))], node = lineIds.length > 1;
      const xs = st.dots.map(d => d.s[0]), ys = st.dots.map(d => d.s[1]);
      const ax = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 0 : 1;
      const label = el('text', 'm-label' + (node ? ' is-node' : ''), labels);
      label.style.opacity = 0; label.textContent = st.n.replace('(경의중앙선)', ''); label.dataset.name = st.n;
      return { n: st.n, name: label.textContent, node, lineIds, label, dots: st.dots.map(d => ({ ...d, x: 0, y: 0 })).sort((a, b) => a.s[ax] - b.s[ax]) };
    });
    const names = LAND.names.map(([n, x, y]) => { const t = el('text', 'm-place', places); t.textContent = n; t.setAttribute('x', x); return { n, x, y, t, isle: n.endsWith('도') && n !== '경기도' }; });
    const ends = new Set(D.lines.flatMap(l => l.paths.flatMap(p => p.loop ? [] : [p.stops[0].n, p.stops.at(-1).n])));
    for (const s of stations) s.tier = s.lineIds.length > 2 || (!s.node && ends.has(s.n)) ? 0 : s.node ? 1 : 2; // 이름을 보여 주는 순서

    const levels = [[.12, 16], [.35, 6], [1.3, 1.5], [1e9, 0]].map(([z, gap]) => ({ z, land: shape(LAND.land, gap), metro: shape(LAND.metro, gap), border: shape(LAND.border, gap, true) })); // 확대 정도별 해안선
    const delays = D.lines.map((l, i) => clamp(o.delay(l, i), 0, .5)), span = 1 - Math.max(...delays);
    const ease = i => inOut(clamp((p - delays[i]) / span, 0, 1));
    let mode = o.start ? 's' : 'g', p = o.start, raf = 0, flying = false, frame = 0, view = { k: 1, x: 0, y: 0 }, W = 0, H = 0, fitK = 1, moved = false, timer = 0;
    let focus = null, lit = null, dim = 0, selected = null, hover = null, still2d = null;
    host.dataset.mode = mode;

    // 그래픽카드가 없거나 느린 기기: 움직이는 동안만 해상도를 낮추고 유리 흐림을 끈다(.is-lite). 멈추면 원래대로
    let slow = false, gaps = [], last = 0;
    const density = lite => { const q = lite ? 1 : Math.min(devicePixelRatio || 1, 2), w = Math.round(W * q), h = Math.round(H * q); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } };
    function motion(on, now) {
      if (!on) { last = 0; gaps = []; host.parentElement.classList.remove('is-lite'); density(false); render(); return; }
      if (last && !slow) { gaps.push(now - last); if (gaps.length > 10) gaps.shift(); slow = gaps.length > 9 && gaps.reduce((a, b) => a + b) / gaps.length > 26; }
      last = now; if (slow) lite();
    }

    // ---- 그리기 ----
    const unit = () => clamp(Math.min(W, H) / 800, .62, 1.5) * Math.max(view.k / fitK, .12) ** .5 / view.k; // 기준 1px의 도면 길이. 확대하면 천천히 굵어진다
    function place(ts) { for (const s of stations) for (const d of s.dots) { const t = ts[d.l]; d.x = lerp(d.g[0], d.s[0], t); d.y = lerp(d.g[1], d.s[1], t); } }
    function render() {
      const r = canvas.width / W, { k, x, y } = view, u = unit(), px = 1 / k, tm = inOut(p), rest = !(p % 1);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(r * k, 0, 0, r * k, r * x, r * y); ctx.lineJoin = ctx.lineCap = 'round';
      const fade = 1 - clamp(tm * 3, 0, 1);
      if (fade) {                         // 땅은 실제 위치에서만
        const q = levels.find(l => k <= fitK * l.z); ctx.globalAlpha = fade;
        ctx.fillStyle = C.land; ctx.fill(q.land, 'evenodd'); ctx.fillStyle = C.metro; ctx.fill(q.metro, 'evenodd');
        ctx.lineWidth = px; ctx.strokeStyle = C.coast; ctx.stroke(q.land); ctx.strokeStyle = C.border; ctx.stroke(q.border);
        for (const e of names) if (k < ({ 독도: .4, 울릉도: .035 }[e.n] ?? 0)) { ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(e.x, e.y, 1.6 * px, 0, 7); ctx.fill(); } // 이 축척에서 몇 px도 안 되는 섬은 점으로 찍는다
        ctx.globalAlpha = 1;
      }
      if (!rest) still2d = null;
      else if (still2d?.p !== p) {        // 멈춰 있을 때는 경로를 다시 만들지 않는다
        const mk = (g, s, c) => { const q = new Path2D(); trace(q, g, s, p, c); return q; };
        still2d = { p, seoul: mk(D.seoul.g, D.seoul.s, true), river: mk(D.river.g, D.river.s, true), lines: lines.map(l => l.paths.map(q => mk(q.g, q.s))) };
        place(lines.map(() => p));
      }
      const area = (key, fill, edge) => {
        ctx.fillStyle = fill; ctx.strokeStyle = edge;
        if (rest) { ctx.fill(still2d[key]); edge && ctx.stroke(still2d[key]); } else { ctx.beginPath(); trace(ctx, D[key].g, D[key].s, tm, true); ctx.fill(); edge && ctx.stroke(); }
      };
      ctx.lineWidth = px; area('seoul', C.seoul, C.seoulEdge); area('river', C.river);

      const ts = lines.map((_, i) => ease(i)); if (!rest) place(ts);
      const pass = (on, alpha) => {
        ctx.globalAlpha = alpha;
        lines.forEach((l, i) => {
          if (lit && (l.id === lit) !== on) return;
          ctx.strokeStyle = l.color;
          l.paths.forEach((q, j) => {
            ctx.lineWidth = o.line * u * (q.loop ? lerp(1, o.ring, tm) : 1);
            if (rest) ctx.stroke(still2d.lines[i][j]); else { ctx.beginPath(); trace(ctx, q.g, q.s, ts[i]); ctx.stroke(); }
          });
        });
        if (k < fitK * .3) return;        // 멀리서는 역을 그리지 않는다
        const m = 12 * u, x0 = -x / k - m, y0 = -y / k - m, x1 = (W - x) / k + m, y1 = (H - y) / k + m;
        const seen = stations.filter(s => (!lit || s.lineIds.includes(lit) === on) && s.dots.some(d => d.x > x0 && d.x < x1 && d.y > y0 && d.y < y1));
        const cap = s => { const [a, ...b] = s.dots; ctx.moveTo(a.x, a.y); b.length ? b.forEach(d => ctx.lineTo(d.x, d.y)) : ctx.lineTo(a.x + .01, a.y); };
        const caps = (list, al) => {
          ctx.globalAlpha = alpha * al; ctx.beginPath(); list.forEach(cap);
          ctx.strokeStyle = C.ink; ctx.lineWidth = (o.node + o.cap) * 2 * u; ctx.stroke(); ctx.strokeStyle = C.capIn; ctx.lineWidth = o.node * 2 * u; ctx.stroke();
        };
        const nodes = seen.filter(s => s.node), whole = [];
        for (const s of nodes) {          // 노선마다 출발이 달라 벌어진 환승 캡슐은 잠시 숨긴다
          let gap = 0; if (!rest) for (let i = 1; i < s.dots.length; i++) gap = Math.max(gap, Math.hypot(s.dots[i].x - s.dots[i - 1].x, s.dots[i].y - s.dots[i - 1].y));
          const al = rest ? 1 : clamp(2 - gap / 7, 0, 1); if (al === 1) whole.push(s); else if (al) caps([s], al);
        }
        caps(whole, 1); ctx.globalAlpha = alpha;
        const dot = (d, r) => { ctx.moveTo(d.x + r, d.y); ctx.arc(d.x, d.y, r, 0, 6.2832); };
        ctx.fillStyle = C.ink; ctx.beginPath(); for (const s of seen) if (!s.node) for (const d of s.dots) dot(d, o.dot * u); ctx.fill();
        lines.forEach((l, i) => { ctx.fillStyle = l.color; ctx.beginPath(); for (const s of nodes) for (const d of s.dots) if (d.l === i) dot(d, o.node * .5 * u); ctx.fill(); });
      };
      if (lit) pass(false, 1 - .9 * dim);
      if (selected) {                     // 고른 역: 뒤에 흰 빛을 깔아 환승 캡슐과 노선색 점은 그대로 보인다
        const [a, ...b] = selected.dots, r = selected.node ? o.node + o.cap : 2;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(a.x + .01, a.y); b.forEach(d => ctx.lineTo(d.x, d.y)); ctx.strokeStyle = C.ink;
        ctx.globalAlpha = .3; ctx.lineWidth = (r + 7) * 2 * u; ctx.stroke(); ctx.globalAlpha = 1; ctx.lineWidth = (r + 2) * 2 * u; ctx.stroke();
      }
      pass(true, 1);
    }
    const redraw = () => { frame ||= requestAnimationFrame(() => { frame = 0; if (!raf) render(); }); };
    // 움직이는 동안 글자는 SVG 전체를 그림처럼 옮긴다(글자마다 다시 배치하면 느리다). 멈추면 layout이 제자리에 다시 놓는다
    let laid = view;
    const apply = () => { const q = view.k / laid.k; svg.style.transform = `matrix(${q},0,0,${q},${view.x - laid.x * q},${view.y - laid.y * q})`; redraw(); };

    // ---- 역 이름: 선·점·다른 이름과 겹치지 않는 자리를 찾고, 자리가 없으면 확대할 때까지 숨긴다 ----
    const meas = document.createElement('canvas').getContext('2d'), wcache = new Map();
    const width = (s, px, e) => {
      const key = s + px; if (wcache.has(key)) return wcache.get(key);
      const cs = getComputedStyle(e); meas.font = `${cs.fontWeight} ${px}px ${cs.fontFamily}`;
      const w = meas.measureText(s).width; wcache.set(key, w); return w;
    };
    const cell = 6; let grid = null, gridKey = '';
    function lineGrid() {                 // 선이 지나는 칸. 화면이 그대로면(마우스만 움직이면) 다시 만들지 않는다
      const { k, x, y } = view, key = [mode, focus, k, x, y, W, H].join(); if (key === gridKey) return grid;
      const cols = Math.ceil(W / cell) + 2, rows = Math.ceil(H / cell) + 2, a = new Uint8Array(cols * rows);
      const mark = (X, Y) => { const c = (X / cell | 0) + 1, r = (Y / cell | 0) + 1; if (X > -cell && Y > -cell && c < cols && r < rows) a[r * cols + c] = 1; };
      for (const l of lines) if (!focus || l.id === focus) for (const q of l.paths) { // 흐려진 노선은 이름 자리를 막지 않는다
        const v = q[mode];
        for (let i = 0; i + 3 < v.length; i += 2) {
          const x1 = v[i] * k + x, y1 = v[i + 1] * k + y, x2 = v[i + 2] * k + x, y2 = v[i + 3] * k + y;
          if (Math.max(x1, x2) < 0 || Math.min(x1, x2) > W || Math.max(y1, y2) < 0 || Math.min(y1, y2) > H) continue;
          const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (cell * .7)) || 1;
          for (let j = 0; j <= n; j++) mark(lerp(x1, x2, j / n), lerp(y1, y2, j / n));
        }
      }
      gridKey = key; return grid = { a, cols, rows };
    }
    function layout() {
      if (!W) return;
      const m = mode, { k, x: vx, y: vy } = view, z = k / fitK, u = unit(), boxes = [], show = (e, on) => { const v = on ? '' : '0'; if (e.style.opacity !== v) e.style.opacity = v; };
      laid = view; svg.style.transform = ''; root.setAttribute('transform', `matrix(${k} 0 0 ${k} ${vx} ${vy})`); svg.style.setProperty('--px', 1 / k);
      for (const q of names) {
        const on = m === 'g' && (q.isle ? z < .5 || z > 3 : z < .9 && z > .16), f = q.isle ? 13 : 14; show(q.t, on); if (!on) continue;
        q.t.style.fontSize = f / k + 'px'; q.t.setAttribute('y', q.y + (q.isle ? 20 : 0) / k);
        const w = width(q.n, f, q.t) / 2, X = q.x * k + vx, Y = q.y * k + vy; boxes.push([X - w, Y - f, X + w, Y + 4]);
      }
      const { a, cols, rows } = lineGrid();
      const cost = b => {
        let c = b[0] < 2 || b[2] > W - 2 ? 50 : 0;
        for (const q of boxes) if (b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) return 99;
        const c0 = Math.max(0, (b[0] / cell | 0) + 1), c1 = Math.min(cols - 1, (b[2] / cell | 0) + 1), r1 = Math.min(rows - 1, (b[3] / cell | 0) + 1);
        for (let r = Math.max(0, (b[1] / cell | 0) + 1); r <= r1; r++) for (let q = c0; q <= c1; q++) c += a[r * cols + q];
        return c;
      };
      const max = z < .55 ? -2 : z < 1.5 ? 0 : z < 2.4 ? 1 : 2, rank = s => s === selected || s === hover ? -2 : focus ? s.lineIds.includes(focus) && z >= .55 ? -1 : 9 : s.tier; // 강조 중에는 그 노선의 역 이름만
      const list = [];
      for (const s of stations) {
        s.rank = rank(s); s.P = s.dots.map(d => [d[m][0] * k + vx, d[m][1] * k + vy]);
        if (s.rank <= max && s.P.some(q => q[0] > -80 && q[0] < W + 80 && q[1] > -40 && q[1] < H + 40)) list.push(s); else show(s.label, false);
        if (s.node && z >= .55 && s.rank < 9) { const r = o.node * u * k; for (const [x, y] of s.P) if (x > 0 && x < W && y > 0 && y < H) boxes.push([x - r, y - r, x + r, y + r]); } // 점 자리는 비워 둔다
      }
      list.sort((a, b) => a.rank - b.rank || b.lineIds.length - a.lineIds.length);
      for (const s of list) {
        const px = s.node ? o.fontNode : o.font, w = width(s.name, px, s.label), h = px * 1.15, r = (s.node ? o.node + o.cap : o.dot) * u * k + 3;
        const xs = s.P.map(q => q[0]), ys = s.P.map(q => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, g = r * .75;
        const cand = [[x1 + r, cy - h / 2], [x0 - r - w, cy - h / 2], [cx - w / 2, y1 + r], [cx - w / 2, y0 - r - h], [x1 + g, y1 + g - 2], [x1 + g, y0 - g - h + 2], [x0 - g - w, y1 + g - 2], [x0 - g - w, y0 - g - h + 2]];
        if (s.node) cand.push([x1 + r + 6, cy - h / 2], [x0 - r - w - 6, cy - h / 2], [x1 - 2, y1 + r + 2], [x0 + 2 - w, y1 + r + 2], [x1 - 2, y0 - r - h - 2], [x0 + 2 - w, y0 - r - h - 2]);
        let best = null, v = 1e9;
        for (let i = 0; i < cand.length && v >= .1; i++) { const [x, y] = cand[i], b = [x, y, x + w, y + h], c = cost(b) + i * .01; if (c < v) { v = c; best = b; } }
        const ok = s.rank === -2 || v < (s.node ? 9 : 1); show(s.label, ok); if (!ok) continue;
        boxes.push(best);
        s.label.setAttribute('x', (best[0] - vx) / k); s.label.setAttribute('y', (best[1] + px * .93 - vy) / k); s.label.style.fontSize = px / k + 'px';
      }
    }

    // ---- 이동·확대 ----
    function fit(b, max = 1e9, room = 1) {
      const [t, r, bt, l] = o.pad, k = Math.min(max, room * Math.min((W - l - r) / (b[2] - b[0]), (H - t - bt) / (b[3] - b[1])));
      return { k, x: l + (W - l - r) / 2 - (b[0] + b[2]) / 2 * k, y: t + (H - t - bt) / 2 - (b[1] + b[3]) / 2 * k };
    }
    const extent = m => { const b = [1e9, 1e9, -1e9, -1e9]; for (const q of lines.find(l => l.id === focus).paths) { const v = q[m]; for (let i = 0; i < v.length; i += 2) { b[0] = Math.min(b[0], v[i]); b[1] = Math.min(b[1], v[i + 1]); b[2] = Math.max(b[2], v[i]); b[3] = Math.max(b[3], v[i + 1]); } } return b; };
    const base = m => { const all = fit(D.view[m]); return focus ? fit(extent(m), all.k * 4, .9) : all; }; // 기본 화면: 고른 노선이 있으면 그 노선에 맞춘다
    const limits = () => [mode === 'g' ? fit(LAND.view).k * .8 : fitK * .5, fitK * o.maxZoom];
    let wide = false; const setWide = v => { if (v !== wide) o.onOverview(wide = v); };
    const lite = () => { host.parentElement.classList.add('is-lite'); density(true); };
    const settle = () => { clearTimeout(timer); if (slow) lite(); timer = setTimeout(() => { if (slow) motion(false); layout(); }, 120); };
    function halt() { if (!flying) return; cancelAnimationFrame(raf); raf = 0; flying = false; host.classList.remove('is-morphing'); motion(false); settle(); }
    function resize() {
      const r = host.getBoundingClientRect(); if (!r.width) return;
      W = r.width; H = r.height; density(false);
      const f = fit(D.view[mode]); fitK = f.k; if (raf) return; if (wide) view = fit(LAND.view); else if (!moved) view = base(mode);
      apply(); render(); layout();
    }
    function zoomAt(x, y, f) {
      halt(); if (raf) return; const k = clamp(view.k * f, ...limits()), q = k / view.k;
      view = { k, x: x - (x - view.x) * q, y: y - (y - view.y) * q }; moved = true; setWide(false); apply(); settle();
    }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    function fly(to, dur) {
      if (raf && !flying) return; cancelAnimationFrame(raf); clearTimeout(timer);
      const a = view, t0 = performance.now(), big = Math.abs(Math.log(to.k / a.k)) > 1; flying = true; host.classList.toggle('is-morphing', big);
      const step = now => {
        const f = reduced.matches ? 1 : clamp((now - t0) / dur, 0, 1), e = glide(f), k = a.k * (to.k / a.k) ** e, w = Math.abs(to.k / a.k - 1) < .01 ? e : (k - a.k) / (to.k - a.k);
        view = f === 1 ? to : { k, x: lerp(a.x, to.x, w), y: lerp(a.y, to.y, w) }; motion(true, now); apply(); render();
        if (f < 1) raf = requestAnimationFrame(step); else { raf = 0; flying = false; motion(false); layout(); host.classList.remove('is-morphing'); }
      };
      raf = requestAnimationFrame(step);
    }
    host.addEventListener('wheel', e => { e.preventDefault(); const r = host.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode ? .05 : .0016))); }, { passive: false });
    const ptr = new Map(); let drag = 0;
    host.addEventListener('pointerdown', e => { halt(); ptr.set(e.pointerId, [e.clientX, e.clientY]); if (ptr.size === 1) drag = 0; });
    host.addEventListener('pointermove', e => {
      const q = ptr.get(e.pointerId);
      if (!q) { if (e.pointerType === 'mouse') setHover(pick(e, 10)); return; }
      const dx = e.clientX - q[0], dy = e.clientY - q[1]; drag += Math.abs(dx) + Math.abs(dy);
      if (drag > 5 && !host.hasPointerCapture(e.pointerId)) host.setPointerCapture(e.pointerId);
      ptr.set(e.pointerId, [e.clientX, e.clientY]); if (raf) return;
      if (ptr.size === 2) {
        const other = [...ptr.entries()].find(([i]) => i !== e.pointerId)[1], r = host.getBoundingClientRect();
        const a = Math.hypot(q[0] - other[0], q[1] - other[1]), b = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
        zoomAt((e.clientX + other[0]) / 2 - r.left, (e.clientY + other[1]) / 2 - r.top, b / (a || 1));
      }
      const n = ptr.size; view = { k: view.k, x: view.x + dx / n, y: view.y + dy / n }; moved = true; setWide(false); apply(); settle();
    });
    for (const n of ['pointerup', 'pointercancel']) host.addEventListener(n, e => ptr.delete(e.pointerId));
    function pick(e, lim) {
      if (view.k < fitK * .3) return null;
      const r = host.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = null;
      for (const s of stations) for (const q of s.dots) { const d = Math.hypot(q[mode][0] * view.k + view.x - x, q[mode][1] * view.k + view.y - y); if (d < (best?.d ?? lim)) best = { s, d }; }
      return best?.s ?? null;
    }
    function setHover(s) { if (s === hover || raf) return; hover = s; host.style.cursor = s ? 'pointer' : ''; layout(); }
    host.addEventListener('click', e => { if (drag > 5 || raf) return; select(e.target.closest?.('.m-label')?.dataset.name ?? pick(e, 18)?.n ?? null); });
    host.addEventListener('pointerleave', () => setHover(null));

    // ---- 전환 ----
    function to(m, goalView) {
      const goal = m === 's' ? 1 : 0; if (m === mode && !raf && p === goal) return;
      halt(); mode = m; cancelAnimationFrame(raf); clearTimeout(timer); hover = null; host.classList.add('is-morphing'); host.dataset.mode = m; o.onMode(m);
      const p0 = p, t0 = performance.now(), v0 = view, home = fit(D.view[m]), dur = Math.max(1, o.duration * Math.abs(goal - p0)), k0 = fitK, f0 = focus, zoomed = !goalView && moved && view.k > fitK * 1.15;
      if (!zoomed) moved = false; setWide(!!goalView);
      const mid = s => { let x = 0, y = 0; for (const d of s.dots) { x += d.x; y += d.y; } return [x / s.dots.length, y / s.dots.length]; };
      let hold = null;                    // 확대한 채 전환하면 화면 가운데 역을 붙잡는다
      if (zoomed) for (const s of stations) { const [x, y] = mid(s), X = x * v0.k + v0.x, Y = y * v0.k + v0.y, d = Math.hypot(X - W / 2, Y - H / 2); if (s === selected && X > 0 && X < W && Y > 0 && Y < H) { hold = { s, d: -1, X, Y }; break; } if (!hold || d < hold.d) hold = { s, d, X, Y }; }
      const v1 = zoomed ? { k: v0.k / k0 * home.k } : goalView ?? base(m);
      const step = now => {
        const f = reduced.matches ? 1 : clamp((now - t0) / dur, 0, 1), e = inOut(f), k = v0.k * (v1.k / v0.k) ** e, w = Math.abs(v1.k / v0.k - 1) < .01 ? e : (k - v0.k) / (v1.k - v0.k);
        p = f === 1 ? goal : lerp(p0, goal, f); fitK = lerp(k0, home.k, e);
        if (hold) { place(lines.map((_, i) => ease(i))); const q = mid(hold.s); view = { k, x: hold.X - q[0] * k, y: hold.Y - q[1] * k }; } else view = f === 1 ? v1 : { k, x: lerp(v0.x, v1.x, w), y: lerp(v0.y, v1.y, w) };
        motion(true, now); render();
        if (f < 1) raf = requestAnimationFrame(step); else { raf = 0; motion(false); apply(); layout(); host.classList.remove('is-morphing'); if (focus !== f0) back(); }
      };
      raf = requestAnimationFrame(step);
    }
    let fadeRaf = 0;
    function setFocus(id) {               // 노선 하나만 강조
      focus = id; if (id) lit = id; 
      cancelAnimationFrame(fadeRaf); const d0 = dim, t0 = performance.now();
      const step = now => { const f = clamp((now - t0) / 220, 0, 1); dim = lerp(d0, focus ? 1 : 0, f); if (!dim && !focus) lit = null; redraw(); if (f < 1) fadeRaf = requestAnimationFrame(step); }; fadeRaf = requestAnimationFrame(step);
      back();
    }
    function select(name) {
      selected?.label.classList.remove('is-selected'); selected = stations.find(s => s.n === name) ?? null; selected?.label.classList.add('is-selected');
      if (!raf) layout(); redraw(); o.onSelect(selected && { id: selected.n, name: selected.name, lines: selected.lineIds.map(i => D.lines.find(l => l.id === i)) });
    }
    resize(); new ResizeObserver(resize).observe(host);
    document.fonts?.ready.then(() => { wcache.clear(); if (!raf) layout(); });
    const back = () => { if (raf && !flying) return; moved = false; setWide(false); fly(base(mode), 1000); };
    function show(name) {                 // 역을 고르고 그 자리로 간다
      select(name); if (!selected || (raf && !flying)) return;
      const k = Math.max(view.k, fitK * 3), [t, r, , l] = o.pad, b = Math.max(o.pad[2], o.cover()); let x = 0, y = 0; for (const d of selected.dots) { x += d[mode][0]; y += d[mode][1]; } x /= selected.dots.length; y /= selected.dots.length;
      moved = true; setWide(false); fly({ k, x: l + (W - l - r) / 2 - x * k, y: t + (H - t - b) / 2 - y * k }, 900);
    }
    return {
      get mode() { return mode; }, get progress() { return p; }, get focus() { return focus; }, get view() { return view; }, lines: D.lines, stations,
      to, toggle: () => to(mode === 'g' ? 's' : 'g'), setFocus, select, show, home: back,
      zoom(f) { if (raf && !flying) return; const k = clamp(view.k * f, ...limits()), q = k / view.k; moved = true; setWide(false); fly({ k, x: W / 2 - (W / 2 - view.x) * q, y: H / 2 - (H / 2 - view.y) * q }, 320); },
      overview() { if (wide) return back(); const v = fit(LAND.view); if (mode === 's') return to('g', v); if (raf && !flying) return; moved = false; setWide(true); fly(v, 1500); },
      setPad(pad) { o.pad = pad; resize(); },
    };
  };
})();
