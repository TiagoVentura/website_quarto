/* Research map: papers as dots, shown in one or more views (settings.views):
     bubbles  themes as bubbles, lines between linked papers
     network  themes as hubs; a paper that speaks to two themes sits between them
     mindmap  the scholar in the centre, branches to themes, sub-themes and papers
     grid     themes by type of evidence (settings.evidence), with a country filter (settings.where)
     time     one row per theme, dots by year
   Reads #research-map-data, draws into .rmap. No dependencies. */
(function () {
  "use strict";
  const root = document.querySelector(".rmap");
  const here = new URL(".", document.currentScript.src).href; // figures sit next to this script
  const { settings, themes, papers, links } =
    JSON.parse(document.getElementById("research-map-data").textContent);

  const svgEl = (tag, attrs = {}, parent) => {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };
  const el = (tag, cls, text, parent) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ---- data helpers
  const members = themes.map((_, t) => papers.map((p, i) => i).filter(i => papers[i].theme === t));
  const linked = papers.map(() => new Set());
  const between = new Map(); // "a-b" -> number of links between themes a and b
  links.forEach(({ a, b }) => {
    linked[a].add(b); linked[b].add(a);
    const [s, t] = [papers[a].theme, papers[b].theme].sort((x, y) => x - y);
    if (s !== t) between.set(s + "-" + t, (between.get(s + "-" + t) || 0) + 1);
  });

  // ---- layouts
  const WIDE = { name: "wide", W: 1120, H: 350, r: 9, pad: 15 };
  const NARROW = { name: "narrow", W: 380, H: 590, r: 7, pad: 12 };
  const centre = (t, L) => L === WIDE ? [themes[t].x, themes[t].y] : [themes[t].xn, themes[t].yn];
  const bubbleR = (t, L) => (L === WIDE ? 23 : 18) + (L === WIDE ? 11 : 9) * Math.sqrt(members[t].length);

  function mapPositions(L) {
    const pos = [];
    const gap = 2 * L.r + 3;
    members.forEach((ids, t) => {
      const [cx, cy] = centre(t, L);
      // sunflower spiral, then push apart any pair that is still too close
      const pts = ids.map((_, k) => {
        const a = k * 2.39996 + t, d = gap * 0.56 * Math.sqrt(k + (ids.length > 1 ? 0.5 : 0));
        return [d * Math.cos(a), d * Math.sin(a)];
      });
      for (let step = 0; step < 200; step++) {
        pts.forEach((p, i) => pts.slice(i + 1).forEach(q => {
          const dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy) || 0.01;
          if (d < gap) {
            const m = (gap - d) / 2 / d;
            p[0] -= dx * m; p[1] -= dy * m; q[0] += dx * m; q[1] += dy * m;
          }
        }));
      }
      ids.forEach((id, k) => { pos[id] = [cx + pts[k][0], cy + pts[k][1]]; });
    });
    return pos;
  }

  const years = papers.map(p => p.pos);
  const y0 = Math.min(...years), y1 = Math.max(...years);
  // the timeline can be shorter on phones than the other views (settings.phone_timeline_height)
  const timeH = L => (L === NARROW && settings.phone_timeline_height) || L.H;
  function timeScale(L) {
    const left = L === WIDE ? 325 : 24, right = L.W - (L === WIDE ? 42 : 26);
    const top = L === WIDE ? 8 : 4, foot = settings.career ? 84 : 34;
    const rowH = (timeH(L) - top - foot) / themes.length;
    const step = (right - left) / Math.max(1, y1 - y0);
    return { top, rowH, step, left, right, foot, x: y => left + (y - y0) * step,
             y: t => top + rowH * (t + (L === WIDE ? 0.5 : 0.62)) };
  }
  function timePositions(L) {
    const S = timeScale(L), pos = [], gap = 2 * L.r * (L === WIDE ? 0.9 : 0.75) + 1.5;
    members.forEach((ids, t) => {
      const cells = new Map();
      ids.forEach(i => cells.set(papers[i].pos, [...(cells.get(papers[i].pos) || []), i]));
      cells.forEach((cell, year) => {
        // papers from the same year form a small grid that stays inside its year
        const room = Math.min(S.step, 2 * (L.W - S.right)); // keeps the last year inside the figure
        const cols = Math.max(Math.floor(room / gap), 1, Math.ceil(cell.length / 3));
        const rows = Math.ceil(cell.length / cols);
        cell.forEach((id, k) => {
          const row = Math.floor(k / cols), n = Math.min(cols, cell.length - row * cols);
          pos[id] = [S.x(year) + (k % cols - (n - 1) / 2) * gap, S.y(t) + (row - (rows - 1) / 2) * gap];
        });
      });
    });
    return pos;
  }

  // ---- mind map: rows first (one per paper), then every parent sits at the middle of its children
  const subs = themes.map((_, t) => [...new Set(members[t].map(i => papers[i].subtheme))]
    .map(name => ({ name, ids: members[t].filter(i => papers[i].subtheme === name) })));
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const MIND = { row: 35, subGap: 9, themeGap: 24, top: 26, theme: 128, sub: 252, dot: 326, text: 12 };

  function mindLayout(L) {
    if (L.mind) return L.mind;
    const M = { dots: [], themes: [], subs: themes.map(() => []) };
    if (L === WIDE) {
      const side = { left: [], right: [] };
      themes.forEach((th, t) => side[th.side || (t % 2 ? "right" : "left")].push(t));
      const size = ts => ts.reduce((h, t) => h + members[t].length * MIND.row + (subs[t].length - 1) * MIND.subGap, 0)
        + (ts.length - 1) * MIND.themeGap;
      M.H = Math.max(size(side.left), size(side.right)) + 2 * MIND.top;
      M.cx = L.W / 2; M.cy = M.H / 2;
      Object.entries(side).forEach(([name, ts]) => {
        const dir = name === "left" ? -1 : 1;
        let y = (M.H - size(ts)) / 2;
        ts.forEach(t => {
          subs[t].forEach((s, k) => {
            s.ids.forEach(i => { M.dots[i] = [M.cx + dir * MIND.dot, y + MIND.row / 2]; y += MIND.row; });
            M.subs[t][k] = [M.cx + dir * MIND.sub, mean(s.ids.map(i => M.dots[i][1]))];
            y += MIND.subGap;
          });
          y += MIND.themeGap - MIND.subGap;
          M.themes[t] = [M.cx + dir * MIND.theme, mean(M.subs[t].map(p => p[1])), dir];
        });
      });
    } else { // phones: the same tree, read from top to bottom
      let y = 62;
      M.cx = 70; M.cy = 20;
      themes.forEach((_, t) => {
        M.themes[t] = [16, y, 1]; y += 28;
        subs[t].forEach((s, k) => {
          M.subs[t][k] = [38, y]; y += 25;
          s.ids.forEach(i => { M.dots[i] = [60, y]; y += 33; });
          y += 2;
        });
        y += 14;
      });
      M.H = y - 10;
    }
    return (L.mind = M);
  }

  // Split text into lines that fit a width, measured in the page's own font
  function wrap(text, cls, width, layer) {
    const probe = svgEl("text", { class: cls }, layer), lines = [];
    text.split(" ").forEach(word => {
      const next = lines.length ? lines[lines.length - 1] + " " + word : word;
      probe.textContent = next;
      if (lines.length && probe.getComputedTextLength() <= width) lines[lines.length - 1] = next;
      else lines.push(word);
    });
    probe.remove();
    return lines;
  }

  function drawMind(layer) {
    const M = mindLayout(L), wide = L === WIDE;
    const curve = (a, b, width, color, g) => {
      const d = wide
        ? `M${a[0]},${a[1]} C${a[0] + (b[0] - a[0]) * 0.62},${a[1]} ${a[0] + (b[0] - a[0]) * 0.38},${b[1]} ${b[0]},${b[1]}`
        : `M${a[0]},${a[1]} V${b[1] - 9} Q${a[0]},${b[1]} ${a[0] + 9},${b[1]} H${b[0]}`;
      svgEl("path", { class: "limb", d, stroke: color, "stroke-width": width }, g);
    };
    if (!wide) { // trunk
      const last = M.themes[themes.length - 1];
      svgEl("path", { class: "limb", d: `M16,${M.cy} V${last[1]}`, stroke: "#c9ced1", "stroke-width": 4 }, layer);
    }
    const groups = themes.map((th, t) => {
      const g = svgEl("g", { class: "branch" }, layer), node = M.themes[t];
      if (wide) curve([M.cx, M.cy], node, 9, th.color, g);
      subs[t].forEach((s, k) => {
        const p = M.subs[t][k];
        if (wide) curve(node, p, 4.5, th.color, g); else curve(node, p, 3, th.color, g);
        s.ids.forEach(i => curve(p, M.dots[i], 1.8, th.color, g));
      });
      return g;
    });
    themes.forEach((th, t) => { // nodes and labels go above every branch
      const g = groups[t], [x, y, dir] = M.themes[t];
      svgEl("circle", { cx: x, cy: y, r: wide ? 9 : 7, fill: th.color }, g);
      if (wide) {
        const lines = th.label.split("|"), below = y > M.cy + 60;
        lines.forEach((s, k) => svgEl("text", { class: "mind-theme", x,
          y: below ? y + 25 + k * 17 : y - 17 - (lines.length - 1 - k) * 17, fill: th.color }, g).textContent = s);
      } else svgEl("text", { class: "mind-theme", x: x + 14, y: y + 5, fill: th.color }, g).textContent = th.label.replace("|", " ");
      subs[t].forEach((s, k) => {
        const [sx, sy] = M.subs[t][k];
        svgEl("circle", { cx: sx, cy: sy, r: wide ? 5.5 : 4, fill: th.color }, g);
        svgEl("text", { class: "mind-sub", x: wide ? sx : sx + 10, y: wide ? sy - 11 : sy + 4 }, g).textContent = s.name;
        s.ids.forEach(i => {
          const [dx, dy] = M.dots[i], tx = wide ? dx + dir * MIND.text : dx + 13;
          const room = wide ? (dir > 0 ? L.W - tx : tx) : L.W - tx;
          const lines = wrap(papers[i].short_title || papers[i].title, "leaf", room, layer);
          const text = svgEl("text", { class: "leaf", "text-anchor": wide && dir < 0 ? "end" : "start" }, g);
          lines.forEach((s2, n) => {
            svgEl("tspan", { x: tx, y: dy + 4 + (n - (lines.length - 1) / 2) * 14.5 }, text).textContent = s2;
          });
          text.addEventListener("pointerenter", () => { if (open === null) focusOn(i); });
          text.addEventListener("pointerleave", () => { if (open === null) focusOn(null); });
          text.addEventListener("click", e => { e.stopPropagation(); show(i); });
          leaves[i] = text;
        });
      });
    });
    const w = wide ? 138 : 132, h = wide ? 42 : 30;
    svgEl("rect", { class: "mind-centre", x: M.cx - w / 2, y: M.cy - h / 2, width: w, height: h, rx: 8 }, layer);
    svgEl("text", { class: "mind-title", x: M.cx, y: M.cy + 5 }, layer).textContent = settings.center || settings.self;
    return groups;
  }

  const views = settings.views || ["bubbles", "time"];

  // ---- grid: themes in rows, type of evidence in columns
  function gridScale(L) {
    const left = L === WIDE ? 325 : 0, head = L === WIDE ? 52 : 44, rowH = L === WIDE ? 56 : 66;
    const colW = (L.W - left) / settings.evidence.length;
    return { left, head, rowH, colW, H: head + rowH * themes.length + 6,
             x: c => left + colW * c + (L === WIDE ? 10 : 8), y: t => head + rowH * (t + (L === WIDE ? 0.5 : 0.64)) };
  }
  function gridPositions(L) {
    const S = gridScale(L), pos = [], gap = 2 * dotR() + (L === WIDE ? 3 : 1);
    members.forEach((ids, t) => settings.evidence.forEach((col, c) => {
      // one line per cell, so its length reads as a count; published first, then by year
      ids.filter(i => papers[i].evidence === col.id)
        .sort((a, b) => papers[a].working - papers[b].working || papers[a].pos - papers[b].pos)
        .forEach((id, k) => { pos[id] = [S.x(c) + dotR() + k * gap, S.y(t)]; });
    }));
    return pos;
  }
  function drawGrid(layer) {
    const S = gridScale(L);
    settings.evidence.forEach((col, c) => col.label.split("|").forEach((s, k) => {
      svgEl("text", { class: "col", x: S.x(c), y: (L === WIDE ? 18 : 14) + k * (L === WIDE ? 17 : 13) }, layer).textContent = s;
    }));
    return themes.map((th, t) => {
      const g = svgEl("g", { class: "row" }, layer), y0 = S.head + S.rowH * t;
      if (!t) svgEl("line", { x1: 0, x2: L.W, y1: y0, y2: y0 }, g);
      svgEl("line", { x1: 0, x2: L.W, y1: y0 + S.rowH, y2: y0 + S.rowH }, g);
      rowLabel(g, th, L === WIDE ? S.y(t) + 5 : y0 + 16);
      return g;
    });
  }

  // Theme name beside a row (phones: above it); wraps at "|" when it does not fit
  function rowLabel(g, th, y) {
    const x = L === WIDE ? 285 : 0;
    const text = svgEl("text", { x, y, fill: th.color }, g);
    text.textContent = th.label.replace("|", " ");
    if (L !== WIDE || text.getComputedTextLength() <= 280) return;
    text.remove();
    th.label.split("|").forEach((s, k, all) => {
      svgEl("text", { x, y: y + (k - (all.length - 1) / 2) * 17, fill: th.color }, g).textContent = s;
    });
  }

  // ---- network: papers hang from their theme, and from any other theme they speak to (papers.also)
  const themeIndex = new Map(themes.map((th, t) => [th.id, t]));
  const hubsOf = papers.map(p => [p.theme, ...(p.also || "").split("; ").filter(Boolean).map(id => themeIndex.get(id))]);
  const NET = { wide: { H: 590, hub: 60, r: 8, arm: 52 }, narrow: { H: 800, hub: 41, r: 6, arm: 30 } };

  function netLayout(L, layer) {
    if (L.net) return L.net;
    const K = NET[L.name], wide = L === WIDE;
    const hubs = themes.map(th => wide ? [th.hx, th.hy] : [th.hxn, th.hyn]);
    const mid = [mean(hubs.map(h => h[0])), mean(hubs.map(h => h[1]))];
    const probe = svgEl("text", { class: "tag" }, layer);
    const top = K.r + 2, bottom = K.r + (wide ? 18 : 15); // room above the dot, and below it for the label
    const nodes = papers.map((p, i) => {
      probe.textContent = p.label || p.title;
      return { i, half: Math.max(K.r, probe.getComputedTextLength() / 2) + (wide ? 5 : 2) };
    });
    probe.remove();
    themes.forEach((_, t) => { // papers with one theme fan out on the side facing away from the middle
      const alone = nodes.filter(n => hubsOf[n.i].length === 1 && hubsOf[n.i][0] === t);
      const out = Math.atan2(hubs[t][1] - mid[1], hubs[t][0] - mid[0]);
      alone.forEach((n, k) => {
        const a = out + (k - (alone.length - 1) / 2) * 0.95;
        n.home = [hubs[t][0] + (K.hub + K.arm) * Math.cos(a), hubs[t][1] + (K.hub + K.arm) * Math.sin(a)];
      });
    });
    nodes.forEach((n, k) => {
      const hs = hubsOf[n.i];
      if (hs.length > 1) {
        const rest = 0.48 / (hs.length - 1);
        n.home = [0, 1].map(d => hs.reduce((s, t, m) => s + hubs[t][d] * (m ? rest : 0.52), 0));
      }
      n.x = n.home[0] + (k % 3 - 1) * 6; n.y = n.home[1] + (k % 5 - 2) * 6; // fixed nudge, so the layout never changes
    });
    for (let step = 0; step < 900; step++) {
      const pull = step < 700 ? 0.04 : 0;
      nodes.forEach(n => { n.x += (n.home[0] - n.x) * pull; n.y += (n.home[1] - n.y) * pull; });
      nodes.forEach((a, k) => nodes.slice(k + 1).forEach(b => { // keep dot + label boxes apart
        const ox = a.half + b.half - Math.abs(a.x - b.x), oy = top + bottom + 5 - Math.abs(a.y - b.y);
        if (ox <= 0 || oy <= 0) return;
        if (oy < ox) { const s = (a.y < b.y || (a.y === b.y && a.i < b.i) ? 1 : -1) * oy / 2; a.y -= s; b.y += s; }
        else { const s = (a.x < b.x ? 1 : -1) * ox / 2; a.x -= s; b.x += s; }
      }));
      nodes.forEach(n => {
        hubs.forEach(([hx, hy]) => { // keep the box outside every hub
          const px = clamp(hx, n.x - n.half, n.x + n.half), py = clamp(hy, n.y - top, n.y + bottom);
          let dx = px - hx, dy = py - hy; const d = Math.hypot(dx, dy), min = K.hub + (wide ? 12 : 5);
          if (d >= min) return;
          if (d < 0.01) { dx = n.x - hx || 1; dy = n.y - hy; }
          const len = Math.hypot(dx, dy) || 1;
          n.x += dx / len * (min - d) * 0.6; n.y += dy / len * (min - d) * 0.6;
        });
        n.x = clamp(n.x, n.half, L.W - n.half); n.y = clamp(n.y, top + 2, K.H - bottom - 2);
      });
    }
    const dots = [];
    nodes.forEach(n => { dots[n.i] = [n.x, n.y]; });
    return (L.net = { hubs, dots });
  }

  function drawNet(layer) {
    const K = NET[L.name], wide = L === WIDE, { hubs, dots: at } = netLayout(L, layer);
    const lines = svgEl("g", {}, layer);
    papers.forEach((p, i) => {
      spokes[i] = svgEl("g", { class: "spoke" }, lines);
      hubsOf[i].forEach((t, m) => {
        const [hx, hy] = hubs[t], [x, y] = at[i], bend = m ? 0.1 : 0.06;
        svgEl("path", { class: m ? "also" : "main", d: `M${hx},${hy} Q${(hx + x) / 2 - (y - hy) * bend},${(hy + y) / 2 + (x - hx) * bend} ${x},${y}`,
          stroke: themes[t].color, "stroke-width": m ? 1.5 : 2.6, "stroke-dasharray": m ? "2 5" : "none" }, spokes[i]);
      });
    });
    papers.forEach((p, i) => {
      const tag = svgEl("text", { class: "tag", x: at[i][0], y: at[i][1] + K.r + (wide ? 14 : 11) }, layer);
      tag.textContent = p.label || p.title;
      tag.addEventListener("pointerenter", () => { if (idle()) focusOn(i); });
      tag.addEventListener("pointerleave", () => { if (idle()) focusOn(null); });
      tag.addEventListener("click", e => { e.stopPropagation(); show(i); });
      tags[i] = tag;
    });
    return themes.map((th, t) => {
      const g = svgEl("g", { class: "hub", tabindex: 0, role: "button",
        "aria-label": `${th.label.replace("|", " ")}: show links to other themes` }, layer), [x, y] = hubs[t], lh = wide ? 16 : 12;
      svgEl("circle", { cx: x, cy: y, r: K.hub, fill: th.color }, g);
      (th.hub_label || th.label).split("|").forEach((s, k, all) => {
        svgEl("text", { x, y: y + (wide ? 4.5 : 3.5) + (k - (all.length - 1) / 2) * lh }, g).textContent = s;
      });
      g.addEventListener("pointerenter", () => { if (idle()) focusHub(t); });
      g.addEventListener("pointerleave", () => { if (idle()) focusOn(null); });
      g.addEventListener("click", e => { e.stopPropagation(); pin(t); });
      g.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pin(t); }
      });
      return g;
    });
  }

  // ---- page skeleton
  if (settings.heading) el("h2", "", settings.heading, root);
  const lede = settings.lede ? el("p", "lede", settings.lede + " ", root) : null;
  if (lede && settings.all_url) { el("a", "", "All papers", lede).href = settings.all_url; lede.append("."); }
  const stage = el("div", "stage", null, root);
  const svg = svgEl("svg", { role: "group", "aria-label": "Map of research papers" }, stage);
  const card = el("div", "card", null, stage);
  card.hidden = true;
  card.setAttribute("role", "dialog");
  const foot = el("div", "foot", null, root);
  if (!views.includes("bubbles")) root.insertBefore(foot, stage); // tall views: controls stay in sight
  const legend = el("div", "", null, foot);
  el("span", "key full", null, legend); legend.append("Published");
  el("span", "key", null, legend); legend.append("Working paper");
  const toggle = el("div", "", null, foot);
  const buttons = {};
  const NAMES = { network: "Map", bubbles: "Map", mindmap: "Map", grid: "Methods", time: "Timeline" };
  views.forEach((id, i) => {
    const label = (settings.view_names || {})[id] || NAMES[id];
    if (i) el("span", "sep", " · ", toggle);
    buttons[id] = el("button", "", label, toggle);
    buttons[id].type = "button";
    buttons[id].onclick = () => { close(); view = id; place(); };
  });

  const note = el("p", "note", "Solid lines show a paper's main theme. Click a paper or a theme to see dotted lines to the other themes it speaks to.", root);

  // country filter, shown above every view when settings.where is given
  const countries = papers.map(p => (p.countries || "").split("; ").filter(Boolean));
  const matches = { All: () => true, "Multi-country": i => countries[i].length > 1 };
  (settings.where || []).forEach(c => { matches[c] = i => countries[i].includes(c); });
  let where = "All";
  const filter = el("div", "where", null, root);
  filter.hidden = !settings.where;
  if (settings.where) root.insertBefore(filter, stage);
  filter.append("Where:");
  const chips = ["All", ...(settings.where || []), "Multi-country"].map(name => {
    const b = el("button", "", `${name} ${papers.filter((_, i) => matches[name](i)).length}`, filter);
    b.type = "button";
    b.onclick = () => { where = where === name ? "All" : name; applyWhere(); };
    return { name, b };
  });
  function applyWhere() {
    chips.forEach(({ name, b }) => b.setAttribute("aria-pressed", name === where));
    [dots, tags, spokes, leaves].forEach(gs => gs.forEach((g, i) =>
      g.classList.toggle("dim", !matches[where](i))));
  }

  // ---- drawing
  let view = views[0], L = null, pos = [], open = null, pinned = null; // open: paper whose card is up; pinned: theme that was clicked
  const idle = () => open === null && pinned === null;
  let linkLayer, tip, dots = [], leaves = [], tags = [], spokes = [], layers = {}, themed = [];

  const height = () => view === "network" ? NET[L.name].H : view === "mindmap" ? mindLayout(L).H : view === "grid" ? gridScale(L).H : view === "time" ? timeH(L) : L.H;
  const positions = () => view === "network" ? L.net.dots : view === "mindmap" ? mindLayout(L).dots
    : view === "grid" ? gridPositions(L) : view === "time" ? timePositions(L) : mapPositions(L);
  // dots whose title is already on screen need no label, and only some views show links
  const titled = () => view === "mindmap";
  const showsLinks = () => view === "bubbles" || view === "time";

  function draw() {
    svg.replaceChildren();
    leaves = []; tags = []; spokes = [];
    layers = {};
    themed = []; // one list of nodes per view, in theme order
    const paint = { network: drawNet, bubbles: drawBubbles, mindmap: drawMind, grid: drawGrid, time: drawTime };
    views.forEach(id => {
      layers[id] = svgEl("g", { class: "layer" }, svg);
      themed.push(paint[id](layers[id]));
    });
    linkLayer = svgEl("g", {}, svg);
    drawDots();
  }

  function drawBubbles(mapLayer) {
    between.forEach((n, key) => {
      const [a, b] = key.split("-").map(Number);
      const [ax, ay] = centre(a, L), [bx, by] = centre(b, L);
      const mx = (ax + bx) / 2, my = (ay + by) / 2, len = Math.hypot(bx - ax, by - ay);
      // bend every line gently towards the middle of the figure
      const bend = len * 0.1 * (my < L.H / 2 ? 1 : -1);
      svgEl("path", { class: "edge", d: `M${ax},${ay} Q${mx},${my + bend} ${bx},${by}`,
                      "stroke-width": 1 + n * 1.1 }, mapLayer);
    });

    return themes.map((th, t) => {
      const [cx, cy] = centre(t, L), r = bubbleR(t, L);
      svgEl("circle", { cx, cy, r, fill: "#fdfdfd" }, mapLayer); // hides the lines when the bubble fades
      const g = svgEl("g", { class: "theme" + (members[t].length < 8 ? " small" : "") }, mapLayer);
      svgEl("circle", { cx, cy, r, style: `fill: color-mix(in srgb, ${th.color} 10%, white)` }, g);
      const lines = th.label.split("|"), lh = L === WIDE ? 20 : 15;
      const above = L === NARROW || th.label_pos === "above";
      lines.forEach((s, k) => {
        const y = above ? cy - r - 10 - (lines.length - 1 - k) * lh : cy + r + 19 + k * lh;
        svgEl("text", { x: cx, y, fill: th.color }, g).textContent = s;
      });
      return g;
    });

  }

  function drawTime(timeLayer) {
    const S = timeScale(L);
    const rowNodes = themes.map((th, t) => {
      const g = svgEl("g", { class: "row" }, timeLayer);
      const yb = S.top + S.rowH * (t + 1);
      if (!t) svgEl("line", { x1: 0, x2: L.W, y1: S.top, y2: S.top }, g);
      svgEl("line", { x1: 0, x2: L.W, y1: yb, y2: yb }, g);
      rowLabel(g, th, L === WIDE ? S.y(t) + 5 : S.top + S.rowH * t + 15);
      return g;
    });
    const every = y1 - y0 <= 8 ? 1 : L === WIDE ? 2 : 4;
    for (let y = y1; y >= y0; y--) {
      if ((y1 - y) % every === 0)
        svgEl("text", { class: "tick", x: S.x(y), y: timeH(L) - S.foot + 26 }, timeLayer).textContent = y;
    }

    // optional career line under the years; each stage covers whole years
    (settings.career || []).forEach(c => {
      const from = c.from === undefined ? y0 : Math.max(c.from, y0);
      const to = c.to === undefined ? y1 : Math.min(c.to, y1);
      if (from > to) return;
      const edge = L.W - S.right, gapX = L === WIDE ? 5 : 3, y = timeH(L) - S.foot + 42;
      const xa = Math.max(S.x(from - 0.5), S.left - edge) + gapX;
      const xb = Math.min(S.x(to + 0.5), L.W) - gapX;
      const g = svgEl("g", { class: "stage-of-career" }, timeLayer);
      svgEl("line", { x1: xa, x2: xb, y1: y, y2: y }, g);
      const lines = c.label.split("|");
      const text = L === WIDE && xb - xa > 200 ? [lines.join(", ")] : lines;
      text.forEach((s, k) => {
        svgEl("text", { x: (xa + xb) / 2, y: y + 17 + k * 14 }, g).textContent = s;
      });
    });

    return rowNodes;
  }

  function drawDots() {
    dots = papers.map((p, i) => {
      const color = themes[p.theme].color;
      const g = svgEl("g", { class: "dot", tabindex: 0, role: "button",
        "aria-label": `${p.title}. ${p.venue}${p.year_label ? ", " + p.year_label : ""}` }, svg);
      svgEl("circle", { class: "hit", r: L.r + 2 }, g);
      svgEl("circle", { class: "mark", stroke: color, fill: p.working ? "#fff" : color }, g);
      g.addEventListener("pointerenter", () => { if (idle()) focusOn(i); });
      g.addEventListener("pointerleave", () => { if (idle()) focusOn(null); });
      g.addEventListener("focus", () => { if (idle()) focusOn(i); });
      g.addEventListener("blur", () => { if (idle()) focusOn(null); });
      g.addEventListener("click", e => { e.stopPropagation(); show(i); });
      g.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); show(i); }
      });
      return g;
    });
    tip = svgEl("text", { class: "tip" }, svg);
  }

  const dotR = () => view === "network" ? NET[L.name].r + 1 : view === "mindmap" ? 7 : view === "grid" ? (L === WIDE ? 9 : 6.5) : view === "bubbles" ? L.r : L.r * (L === WIDE ? 0.9 : 0.75);

  function place() {
    pos = positions();
    svg.setAttribute("viewBox", `0 0 ${L.W} ${height()}`);
    for (const id in layers) layers[id].classList.toggle("off", id !== view);
    for (const id in buttons) buttons[id].setAttribute("aria-pressed", id === view);
    dots.forEach((g, i) => {
      g.style.transform = `translate(${pos[i][0]}px, ${pos[i][1]}px)`;
      g.lastChild.setAttribute("r", dotR() - 1);
    });
    note.hidden = view !== "network";
    applyWhere();
    focusOn(null);
  }

  // Mark the papers and themes that stay lit; everything else fades
  function light(near, on, i) {
    root.classList.toggle("opened", !idle()); // dotted lines show only after a click
    dots.forEach((g, j) => {
      g.classList.toggle("on", near.has(j));
      g.classList.toggle("hot", j === i);
      g.lastChild.setAttribute("r", j === i ? dotR() + (titled() ? 2 : 4) : dotR() - 1);
    });
    leaves.forEach((g, j) => g.classList.toggle("on", j === i));
    [tags, spokes].forEach(gs => gs.forEach((g, j) => g.classList.toggle("on", near.has(j))));
    themed.forEach(ns => ns.forEach((g, t) => g.classList.toggle("on", on.has(t))));
  }

  // Hovering a hub lights its own papers; clicking it adds the papers and themes it shares lines with
  function focusHub(t) {
    focusOn(null);
    root.classList.add("active");
    const near = new Set(papers.map((_, i) => i).filter(i => idle() ? hubsOf[i][0] === t : hubsOf[i].includes(t)));
    light(near, new Set(idle() ? [t] : [...near].flatMap(i => hubsOf[i])), null);
  }

  function pin(t) {
    const again = pinned === t;
    close();
    if (again) return;
    pinned = t;
    focusHub(t);
  }

  // Highlight paper i and the papers linked to it; null clears
  function focusOn(i) {
    linkLayer.replaceChildren();
    tip.textContent = "";
    root.classList.toggle("active", i !== null);
    const near = i === null ? new Set()
      : view === "network" ? new Set([i])
      : new Set([i, ...(showsLinks() ? linked[i] : members[papers[i].theme])]);
    light(near, view === "network" && i !== null ? new Set(open === null ? [hubsOf[i][0]] : hubsOf[i]) : new Set([...near].map(j => papers[j].theme)), i);
    if (i === null) return;
    const [x, y] = pos[i];
    if (showsLinks()) linked[i].forEach(j => svgEl("line", { class: "link", x1: x, y1: y, x2: pos[j][0], y2: pos[j][1] }, linkLayer));
    if (titled()) return;
    const t = papers[i].title, max = L === WIDE ? 60 : 44;
    tip.textContent = t.length > max ? t.slice(0, max).trimEnd() + "…" : t;
    const half = tip.getComputedTextLength() / 2;
    tip.setAttribute("x", clamp(x, half + 4, L.W - half - 4));
    tip.setAttribute("y", y - L.r - 9);
  }

  function show(i) {
    const p = papers[i];
    open = i;
    pinned = null;
    focusOn(i);
    card.replaceChildren();
    card.setAttribute("aria-label", p.title);
    const x = el("button", "x", "×", card);
    x.type = "button";
    x.setAttribute("aria-label", "Close");
    x.onclick = () => close(true);
    const top = el("div", "top", null, card);
    if (p.figure) { const im = el("img", "", null, top); im.alt = ""; im.src = here + "figures/" + p.figure; }
    const body = el("div", "", null, top);
    el("p", "cat", themes[p.theme].label.replace("|", " "), body).style.color = themes[p.theme].color;
    el("h3", "", p.title, body);
    const by = el("p", "by", null, body);
    p.authors.forEach((a, k) => { if (k) by.append(", "); el(a === settings.self ? "b" : "span", "", a, by); });
    el("br", "", null, by);
    el(p.working ? "span" : "i", "", p.venue, by);
    if (p.year_label) by.append(", " + p.year_label);
    if (p.summary) el("p", "sum", p.summary, card);
    const go = el("p", "go", null, card);
    const add = (label, url) => {
      if (!url) return;
      if (go.childNodes.length) el("span", "sep", " · ", go);
      const a = el("a", "", label, go); a.href = url; a.target = "_blank"; a.rel = "noopener";
    };
    add("Abstract and links →", p.details_url);
    add("Read the paper ↗", p.url);
    card.hidden = false;
    // beside the dot, on whichever side has more room
    const k = stage.clientWidth / L.W, px = pos[i][0] * k, w = card.offsetWidth, off = 24;
    card.style.left = clamp(px < stage.clientWidth / 2 ? px + off : px - off - w, 0, stage.clientWidth - w) + "px";
    card.style.top = (L === WIDE
      ? Math.max(0, clamp(pos[i][1] * k - card.offsetHeight / 2, 0, stage.clientHeight - card.offsetHeight))
      : clamp(pos[i][1] * k + off, 0, Math.max(0, stage.clientHeight - card.offsetHeight))) + "px";
    if (view === "network") clearOfLines(i, k, w, card.offsetHeight, off);
    // grow the card out of the dot that was clicked
    const py = pos[i][1] * k;
    card.style.transformOrigin = `${px - card.offsetLeft}px ${py - card.offsetTop}px`;
    card.classList.remove("pop");
    void card.offsetWidth; // restart the animation when moving from one card to another
    card.classList.add("pop");
    x.focus({ preventScroll: true });
  }

  // On the network, move the card to the spot that hides least of the paper's own lines and themes
  function clearOfLines(i, k, w, h, off) {
    const W = stage.clientWidth, H = stage.clientHeight, [px, py] = pos[i].map(v => v * k);
    const pts = [...spokes[i].children].flatMap(path => {
      const len = path.getTotalLength();
      return Array.from({ length: 21 }, (_, s) => path.getPointAtLength(len * s / 20)).map(q => [q.x * k, q.y * k]);
    });
    const inX = x => clamp(x, 0, W - w), inY = y => clamp(y, 0, Math.max(0, H - h));
    const now = [card.offsetLeft, card.offsetTop];
    const spots = [now];
    [px + off, px - off - w, 0, W - w].forEach(x =>
      [py - h / 2, py + off, py - off - h, 0, H - h].forEach(y => spots.push([inX(x), inY(y)])));
    const cost = ([x, y]) => {
      const hides = ([a, b], m) => a > x - m && a < x + w + m && b > y - m && b < y + h + m;
      return (hides([px, py], 8) ? 100 : 0) + pts.filter(q => hides(q, 0)).length
        + Math.hypot(x + w / 2 - px, y + h / 2 - py) / 1000; // ties go to the nearest spot
    };
    const [x, y] = spots.reduce((best, s) => cost(s) < cost(best) ? s : best);
    card.style.left = x + "px";
    card.style.top = y + "px";
  }

  function close(refocus) {
    if (pinned !== null) { pinned = null; focusOn(null); }
    if (open === null) return;
    const i = open;
    open = null;
    card.hidden = true;
    focusOn(null);
    if (refocus) dots[i].focus({ preventScroll: true });
  }
  document.addEventListener("keydown", e => { if (e.key === "Escape") close(true); });
  document.addEventListener("click", e => { if (!card.contains(e.target)) close(); });

  function resize() {
    const next = root.clientWidth <= 640 ? NARROW : WIDE;
    if (next === L) return;
    close();
    L = next;
    draw();
    place();
  }
  new ResizeObserver(resize).observe(root);
  resize();
  // label widths depend on the font, so lay out again once web fonts have loaded
  document.fonts.ready.then(() => {
    [WIDE, NARROW].forEach(l => { delete l.net; delete l.mind; });
    L = null;
    resize();
  });
})();
