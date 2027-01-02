/* Every number of months on /ceo/ comes from this list and the clock. Nothing else on the page holds one.
   A month counts from its first day, in Seoul, wherever the reader is. A month shared by two jobs belongs to the later one.
   Used twice: the worker writes the page with it, and the browser checks it again (a page opened last month, a local copy). */
(() => {
  const JOBS = [
    { id: 'kpmg', g: 'pre', from: '2011.09', to: '2012.03' },
    { id: 'jb', g: 'pre', from: '2012.03', to: '2013.03' },
    { id: 'fac', g: 'fac', acc: true, from: '2018.05', to: '2019.09' },
    { id: 'erp', g: 'erp', from: '2019.09', to: '2021.04' },
    { id: 'pres', g: 'pres', from: '2021.04', to: '2022.07' },
    { id: 'aud', g: 'aud', acc: true, from: '2022.08', to: '2023.08' },
    { id: 'rep', g: 'rep', acc: true, from: '2023.09', to: null },
  ];
  const GROUPS = ['fac', 'erp', 'pres', 'aud', 'rep'], TOP = 14, GAP = 2.2;
  const num = (s) => { const [y, m] = s.split('.').map(Number); return y * 12 + m - 1; };
  const pad = (n) => String(n).padStart(2, '0');
  /** Months since year 0 in Seoul (UTC+9, no summer time). */
  const monthOf = (now) => { const d = new Date(+now + 9 * 36e5); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
  const dayOf = (now) => new Date(+now + 9 * 36e5).getUTCDate();

  /* the beads of two accounts side by side on the tray: the split of the columns that keeps both piles low */
  const tray = (bins) => {
    let best = null;
    for (let cols = 21; !best; cols++) for (let a = 1; a < cols; a++) {
      const h = [Math.ceil(bins[0] / a), Math.ceil(bins[1] / (cols - a))], max = Math.max(...h), gap = Math.abs(h[0] - h[1]);
      if (max <= 7 && (!best || max < best.max || max === best.max && gap < best.gap)) best = { c: [a, cols - a], max, gap };
    }
    return best.c;
  };

  const data = (now) => {
    const cur = monthOf(now), year = Math.floor(cur / 12), list = [];
    JOBS.forEach((job, j) => {
      const next = JOBS[j + 1], end = Math.min(cur, job.to ? num(job.to) : cur, next ? num(next.from) - 1 : Infinity);
      for (let m = num(job.from); m <= end; m++) list.push({ m, g: job.g, acc: !!job.acc || job.g === 'pre' });
    });
    const count = (f) => list.filter(f).length, total = list.length, pre = count((b) => b.g === 'pre');
    const first = Math.floor(list[pre].m / 12), years = [];
    for (let y = first; y <= year; y++) {
      const by = (f) => count((b) => Math.floor(b.m / 12) <= y && f(b)), ta = by(() => true), erp = by((b) => !b.acc);
      years.push({ y, now: y === year, ta, erp, acc: ta - erp, cap: pre, re: ta - pre });
    }
    const last = years[years.length - 1], ends = years.map((v) => v.ta), rows = [];
    ends.forEach((e, i) => { let n = e - (i ? ends[i - 1] : 0); const k = Math.ceil(n / TOP); for (let r = k; r > 0; r--) { const c = Math.ceil(n / r); rows.push(c); n -= c; } });
    const side = (bins, binOf) => {
      const c = tray(bins), u = [0, c[0] + .5 + GAP], k = [0, 0], bin = list.map((b, i) => binOf(b, i));
      return { place: bin.map((b) => { const n = k[b]++; return [u[b], Math.floor(n / c[b]), n % c[b]]; }), bin, count: bins, cols: c, u };
    };
    const a = side([last.erp, last.acc], (b) => b.acc ? 1 : 0), b = side([pre, total - pre], (_, i) => i < pre ? 0 : 1);
    const units = Math.max(a.u[1] + a.cols[1], b.u[1] + b.cols[1]) + .5, mark = (f) => list.map((v, i) => f(v, i) ? '1' : '0').join('');
    const pick = {}, sum = {};
    years.forEach((v) => { pick[v.y] = mark((_, i) => i < v.ta); sum[v.y] = v.ta; });
    Object.assign(pick, { erp: mark((v) => !v.acc), acc: mark((v) => v.acc), cap: mark((_, i) => i < pre), re: mark((_, i) => i >= pre), ta: mark(() => true), te: mark(() => true) });
    Object.assign(sum, { erp: last.erp, acc: last.acc, cap: pre, re: total - pre, ta: total, te: total });
    return { month: `${year}-${pad(cur % 12 + 1)}`, day: dayOf(now), total, years, rows, ends, glass: pre, split: GROUPS.map((g) => [g, count((v) => v.g === g)]), units: Math.round(units * 10) / 10, side: { a, b }, pick, sum };
  };

  const two = (ko, en) => `<span lang="ko">${ko}</span><span lang="en">${en}</span>`;
  const EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const job = (id) => JOBS.find((j) => j.id === id);
  const when = (id) => { const j = job(id); return two(`${j.from} ~ ${j.to || '지금'}`, `${j.from} to ${j.to || 'now'}`); };
  /* the tray and the pile without 3D: the same beads in the same places, as plain circles */
  const still = (d, kind) => {
    const at = [], r = .5, H = .8661;
    let w, h;
    if (kind === 'pile') {
      w = TOP; h = 1 + (d.rows.length - 1) * H; let k = 0;
      d.rows.forEach((n, j) => { for (let c = 0; c < n; c++, k++) at.push([w / 2 + c - (n - 1) / 2 + (n === d.rows[0] || n === d.rows[1] ? 0 : j % 2 ? -.25 : .25), h - r - j * H]); });
    } else { w = d.units; h = 6.3; d.side[kind].place.forEach(([u, row, col]) => at.push([u + r + col + (row % 2) * .5, h - r - row * H])); }
    const top = Math.min(0, ...at.map((p) => p[1] - r));
    return `<svg viewBox="0 ${top.toFixed(2)} ${w} ${(h - top).toFixed(2)}" preserveAspectRatio="xMidYMax meet">${at.map(([x, y], i) => `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r=".48" fill="url(#bead-${i === d.total - 1 ? 'g' : i < d.glass ? 'c' : 's'})"/>`).join('')}</svg>`;
  };

  const render = (d) => {
    const last = d.years[d.years.length - 1], [y, m] = d.month.split('-').map(Number), ym = `${y}.${pad(m)}`;
    const head = (v) => v.now ? ym : v.y;
    const back = [...d.years].reverse(), cells = (k) => back.map((v) => `<td>${k && v[k] ? v[k] : '-'}</td>`).join(''), none = back.map(() => '<td></td>').join('');
    const pk = (k, t) => `<button type="button" class="pk" data-k="${k}">${t}</button>`;
    const row = (cls, name, note, body) => `<tr class="${cls}"><th scope="row">${name}</th><td class="n">${note}</td>${body}</tr>`;
    const bins = (s, names) => [0, 1].map((i) => `<p style="left:${(s.u[i] / d.units * 100).toFixed(3)}%;width:${((s.cols[i] + .5) / d.units * 100).toFixed(3)}%"><span>${names[i]}</span> <b>${s.count[i]}</b></p>`).join('');
    const cnt = (n) => `<b aria-hidden="true">${n}</b><span class="sr">${two(`구슬 ${n}개`, `${n} beads`)}</span>`;
    const T = { acc: two('회계', 'Accounting'), ta: two('자산총계', 'Total assets'), te: two('부채와 자본총계', 'Total liabilities and equity'), cap: two('자본금', 'Share capital'), re: two('이익잉여금', 'Retained earnings') };
    const out = {
      total: String(d.total),
      pile: d.years.map((v, i) => `<li style="--n:${d.rows.reduce((a, n, r) => a + (d.rows.slice(0, r + 1).reduce((x, q) => x + q, 0) <= (i ? d.ends[i - 1] : 0) ? 1 : 0), 0) + (i ? -1 : -.5)}"><b${v.now ? ' class="ym"' : ''}>${v.now ? ym : v.y}</b><b>${v.ta}</b></li>`).join(''),
      /* the two dates of an interim statement: today, and the end of the year before */
      per: two(`<span>${y}년 ${m}월 ${d.day}일 현재</span><span>${y - 1}년 12월 31일 현재</span>`, `<span>As of ${EN[m - 1]} ${d.day}, ${y}</span><span>As of December 31, ${y - 1}</span>`),
      binsa: bins(d.side.a, ['ERP', T.acc]), binsb: bins(d.side.b, [T.cap, T.re]),
      table: `<table><thead><tr><th scope="col">${two('과목', 'Item')}</th><th scope="col" class=n>${two('주석', 'Note')}</th>${back.map((v) => `<th scope="col">${pk(v.y, head(v))}</th>`).join('')}</tr></thead><tbody>${[
        row('g', two('자산', 'Assets'), '', none), row('c', pk('erp', 'ERP'), 1, cells('erp')), row('c', pk('acc', T.acc), 2, cells('acc')), row('c', 'iNVTRY', 3, cells()), row('tt', pk('ta', T.ta), '', cells('ta')),
        row('s', two('부채', 'Liabilities'), '', cells()), row('g', two('자본', 'Equity'), '', none), row('c', pk('cap', T.cap), 4, cells('cap')), row('c', pk('re', T.re), '', cells('re')), row('tt', pk('te', T.te), '', cells('ta'))].join('\n')}</tbody></table>`,
      notecap: two(`졸업 전에 일한 ${d.glass}개월(${job('kpmg').from} ~ ${job('jb').to})을 출발 밑천으로 보고 자본금에 적었습니다.`, `I entered the ${d.glass} months I worked before graduating (${job('kpmg').from} to ${job('jb').to}) as share capital: what I started with.`),
      noteunit: two(`단위: 그해 12월 말까지 일한 개월 수입니다. ${y}년은 이번 달까지이고, 이번 달도 한 달로 셉니다. 겹치는 달은 한 번만 셌습니다.`, `Unit: months worked by the end of each December. ${y} runs up to this month, which counts as a full one. A month shared by two jobs is counted once.`),
    };
    d.split.forEach(([, n], i) => { out[`cnt${i}`] = cnt(n); }); out.cnt5 = cnt(d.glass);
    GROUPS.forEach((g, i) => { out[`when${i}`] = when(g); }); out.whenjb = when('jb'); out.whenkpmg = when('kpmg');
    if (last.ta !== d.total) throw new Error('the last column is not the total');
    return out;
  };
  /** The page as text, with every {{M:name}} filled. */
  const fill = (html, now) => { const d = data(now), r = render(d); return html.replace(/\{\{M:(\w+)\}\}/g, (all, k) => k === 'month' ? d.month : k === 'rows' ? String(d.rows.length) : r[k] ?? all); };
  /** In the browser: the numbers for the scripts, and the words again when the page was written in another month. */
  const apply = (doc, now) => {
    const d = data(now), root = doc.documentElement;
    if (root.dataset.month !== d.month) { const r = render(d); doc.querySelectorAll('[data-m]').forEach((e) => { e.innerHTML = r[e.dataset.m]; }); root.dataset.month = d.month; }
    else doc.querySelectorAll('[data-m=per]').forEach((e) => { e.innerHTML = render(d).per; });
    root.style.setProperty('--rows', d.rows.length); root.style.setProperty('--units', d.units);
    doc.querySelectorAll('[data-still]').forEach((e) => { e.innerHTML = still(d, e.dataset.still); });
    return d;
  };
  globalThis.CEO_MONTHS = { JOBS, data, render, fill, apply, monthOf };
})();
