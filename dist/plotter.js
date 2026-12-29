/* Plotter: a plain graphing grid for bookSHelf pages, in the style of a graphing question.
 * Laid out like MyOpenMath's graphing question: one toolbar under the grid (Clear All, Draw: Line, Dot, Eraser).
 * An optional translucent Paper starts blank; the student marks points onto it, then slides, turns or flips it.
 * The tool never says which move is right. An optional hidden Check compares the paper's marked points to a target and
 * says only "matches" or "does not match". No dependencies.
 *
 * Page use (the plugin loader mounts this slotless entry into the body):
 *   <div class="pl-inline" data-plotter-preset="parallel"></div>   the tool, built into the page where the div sits
 *   <a href="#plotter:parallel">label</a>   or   <button data-plotter data-plotter-preset="parallel">   opens it in a dialog
 */
(function (root) {
  "use strict";
  if (root.Plotter && root.Plotter.api >= 1) return;   // loaded twice on one page (a page plugin and an embedding app): keep the first

  /* Presets are plain data: grid range, a note, and an optional hidden `target` (the paper's marked points after the move).
   * A preset with no target shows no Check button. Nothing is pre-drawn: the student plots every figure. */
  var PRESETS = [
    { id: "blank", title: "Graphing grid", xr: [-10, 10], yr: [-10, 10],
      note: "Plot what the problem gives you. Turn on the paper to test a move." },
    { id: "triangle-mirror", title: "Graphing grid", xr: [0, 10], yr: [0, 7],
      note: "Plot the triangle and the mirror line from the coordinates in the step. Mark the corners on the paper, then move the paper.",
      target: [[9, 2], [6, 2], [9, 6]] },
    { id: "parallel", title: "Graphing grid", xr: [-3, 11], yr: [0, 7],
      note: "Plot the triangle and both mirror lines from the coordinates in the step. Mark the corners on the paper, then move the paper.",
      targets: [[[7, 1], [7, 4], [9, 1]], [[5, 1], [5, 4], [7, 1]], [[5, 1], [5, 4], [3, 1]]] },
    { id: "rhombus", title: "Graphing grid", xr: [-3, 9], yr: [-7, 7],
      note: "Plot the triangle from step 1. Mark its three corners on the paper, then flip the paper over y = 0 or half-turn it about (3, 0). Either move should make the same rhombus.",
      target: [[0, 0], [6, 0], [3, -4]] },
    { id: "kite", title: "Graphing grid", xr: [0, 40], yr: [0, 22],
      note: "Plot the eight anchor points of the kite. Mark them on the paper, then move the paper." },
    { id: "turn", title: "Graphing grid", xr: [-1, 9], yr: [-2, 8],
      note: "Plot the triangle from the coordinates in the step. Mark the corners on the paper, then move the paper.",
      target: [[4, 5], [0, 2], [2, -1]] },
  ];
  root.PLOTTER_PRESETS = PRESETS;

  var NS = "http://www.w3.org/2000/svg";
  var uid = 0;
  var M = 30;                       // margin around the plot, in viewBox units (room for tick labels)
  var DRAW = ["line", "point", "polygon", "erase"];
  var PAPER = ["mark", "slide", "turn", "flip"];
  var KEYS = { line: "L", point: "D", polygon: "P", erase: "E", paper: "T", mark: "M", slide: "S", turn: "R", flip: "F" };   // one key per tool; Ctrl+Z / Ctrl+Y undo and redo
  var LABEL = { point: "Dot", line: "Line", polygon: "Polygon", erase: "Eraser",
    mark: "Mark on paper", slide: "Slide", turn: "Turn", flip: "Flip", paper: "Paper", settings: "Settings", undo: "Undo", redo: "Redo" };

  var COLORS = ["blue", "orange", "teal", "gray", "purple", "red", "green", "pink", "yellow"];
  function colorOf(c) {               // a colour name -> its theme variable; #rrggbb as given; anything else -> the default
    if (typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c)) return c;
    return "var(--pl-c-" + (COLORS.indexOf(c) >= 0 ? c : "blue") + ")";
  }

  function h(tag, attrs, text) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function s(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    if (attrs) for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function num(v) { return Number(v.toFixed(4)); }
  function fmt(v) { var r = Number(v.toFixed(2)); return String(r === 0 ? 0 : r); }
  function pt(p) { return "(" + fmt(p[0]) + ", " + fmt(p[1]) + ")"; }

  function validScaleRange(r) {
    return Array.isArray(r) && r.length === 2 && r.every(Number.isFinite) && r[1] > r[0] &&
      Number.isFinite(r[1] - r[0]) && Number.isFinite(500 / (r[1] - r[0]));
  }
  function positiveStep(step) { return Number.isFinite(step) && step > 0; }
  function defaultStep(range) {
    var target = (range[1] - range[0]) / 10;
    var exp = Math.floor(Math.log10(target)), power = Math.pow(10, exp);
    var n = target / power;
    var factor = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return Number(factor + "e" + exp);
  }
  function decimals(step) {
    var parts = String(step).split("e"), frac = parts[0].split(".")[1] || "";
    return Math.min(100, Math.max(0, frac.length - Number(parts[1] || 0)));
  }
  function scaleTicks(range, step, maxIntervals) {
    // Advance by a multiple of the requested step when the grid would be too dense.
    // Compute from indices so decimal steps do not accumulate rounding error.
    var intervals = (range[1] - range[0]) / step;
    var spacing = step * Math.max(1, Math.ceil((intervals - 1e-9) / maxIntervals));
    if (!positiveStep(spacing)) spacing = defaultStep(range);
    var lo = range[0] / spacing, hi = range[1] / spacing;
    var first = Math.ceil(lo - 1e-9), last = Math.floor(hi + 1e-9);
    var ticks = [];
    for (var i = 0; i <= maxIntervals && first + i <= last; i++) {
      var value = (first + i) * spacing;
      if (i === 0 || value > ticks[ticks.length - 1]) ticks.push(value);
    }
    return ticks;
  }

  /* ---- affine maths: T = [a, b, c, d, e, f], x' = a x + c y + e, y' = b x + d y + f (y up) ---- */
  var I = [1, 0, 0, 1, 0, 0];
  function compose(A, B) {          // A after B
    return [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
      A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
  }
  function apply(T, p) { return [T[0] * p[0] + T[2] * p[1] + T[4], T[1] * p[0] + T[3] * p[1] + T[5]]; }
  function det(T) { return T[0] * T[3] - T[1] * T[2]; }
  function inverse(T) {
    var d = det(T), a = T[3] / d, b = -T[1] / d, c = -T[2] / d, dd = T[0] / d;
    return [a, b, c, dd, -(a * T[4] + c * T[5]), -(b * T[4] + dd * T[5])];
  }
  function translate(dx, dy) { return [1, 0, 0, 1, dx, dy]; }
  function rotateAbout(deg, c) {
    var r = deg * Math.PI / 180, co = Math.cos(r), si = Math.sin(r);
    return [co, si, -si, co, c[0] - co * c[0] + si * c[1], c[1] - si * c[0] - co * c[1]];
  }
  function reflectAcross(p, q) {
    var dx = q[0] - p[0], dy = q[1] - p[1], L = Math.sqrt(dx * dx + dy * dy), ux = dx / L, uy = dy / L;
    var a = 2 * ux * ux - 1, b = 2 * ux * uy, d = 2 * uy * uy - 1;
    return [a, b, b, d, p[0] - (a * p[0] + b * p[1]), p[1] - (b * p[0] + d * p[1])];
  }
  function foldScale(p, q, k) {     // squash everything across the line p-q by k: 1 leaves it, 0 is edge-on, -1 is the reflection
    var dx = q[0] - p[0], dy = q[1] - p[1], L = Math.sqrt(dx * dx + dy * dy), ux = dx / L, uy = dy / L;
    var a = ux * ux + k * uy * uy, b = (1 - k) * ux * uy, d = uy * uy + k * ux * ux;
    return [a, b, b, d, p[0] - (a * p[0] + b * p[1]), p[1] - (b * p[0] + d * p[1])];
  }
  function distSeg(px, py, a, b, infinite) {
    var dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    var t = L2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / L2 : 0;
    if (!infinite) t = Math.max(0, Math.min(1, t));
    var x = a[0] + t * dx, y = a[1] + t * dy;
    return Math.sqrt((px - x) * (px - x) + (py - y) * (py - y));
  }

  /* ------------------------------------------------------------------ the tool */
  var mounted = [], lastActive = null;       // every tool on the page, and the one the reader touched last: it gets the page-wide shortcuts
  function mount(host, opts) {
    opts = opts || {};
    var presets = opts.presets && opts.presets.length ? opts.presets : PRESETS;
    var preset = presets[0];
    for (var i = 0; i < presets.length; i++) if (presets[i].id === opts.preset) preset = presets[i];
    var targets = (preset.targets || (preset.target ? [preset.target] : [])).filter(function (t) { return t && t.length; });   // stays in this closure: never written to the DOM
    var id = "pl" + (++uid) + "-" + Math.random().toString(36).slice(2, 8);   // unique even beside another copy of this file (its own counter)
    /* The embed API (all opt-in; with none of these the tool is exactly the standalone one). An app that embeds the grid in a
       question passes the figure (given), the tools it allows, and reads the student's items back (state / onChange). */
    var tools = Array.isArray(opts.tools) ? opts.tools.filter(function (k, i, a) { return DRAW.indexOf(k) >= 0 && a.indexOf(k) === i; }) : DRAW.slice();   // the first one is active
    var given = Array.isArray(opts.given) ? opts.given : [];
    var picks = Array.isArray(opts.picks) ? opts.picks : [];
    var limits = opts.limits || {};
    var usePaper = opts.paper !== false, useSettings = opts.settings !== false, useNames = opts.names !== false, pageKeys = opts.pageKeys !== false;
    var scales = opts.scales && typeof opts.scales === "object" ? opts.scales : null;
    var embedded = !!(opts.tools || opts.given || opts.picks || opts.paper === false || opts.settings === false);

    var initialX = opts.xr || preset.xr || [-10, 10], initialY = opts.yr || preset.yr || [-10, 10];
    if (scales && !validScaleRange(initialX)) initialX = [-10, 10];
    if (scales && !validScaleRange(initialY)) initialY = [-10, 10];
    if (scales) { initialX = initialX.slice(); initialY = initialY.slice(); }
    var S = {
      xr: initialX.slice(), yr: initialY.slice(), snap: opts.snap > 0 ? opts.snap : 1,
      tool: tools[0] || "none", items: [], pending: [], hover: null, preview: null, down: false, drag: null, locked: false, picked: null,
      paper: false, T: I.slice(), marks: [], outlines: [], moves: [], center: null, hAng: 0, flipFrom: null,
      status: "", kb: null, kbOn: false, turnLive: null,
      names: {}, lblOff: {}, lbl: null, pdrag: null,     // lblOff: how far a name has been dragged from its usual spot, by position                 // a letter for every plotted position (A, B, C ...), and how many have been handed out
    };

    host.innerHTML = "";
    host.classList.add("pl-root");
    var root_ = h("section", { class: "pl" + (usePaper ? "" : " pl-nopaper") + (useSettings ? "" : " pl-nosettings") + (embedded ? " pl-embed" : "") + (opts.compact ? " pl-compact" : ""), "aria-label": opts.label || "Graphing grid" });
    host.appendChild(root_);
    var Hd = "h" + (opts.headingLevel || 3);
    if (opts.title !== false) {
      root_.appendChild(h(Hd, { class: "pl-title" }, preset.title || "Graphing grid"));
      if (preset.note) root_.appendChild(h("p", { class: "pl-note" }, preset.note));
    }

    /* toolbars */
    var ICON = {
      line: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><line x1="3" y1="21" x2="21" y2="3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="6" y="15" width="4" height="4" fill="var(--pl-accent)"/><rect x="14" y="5" width="4" height="4" fill="var(--pl-accent)"/></svg>',
      point: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="5.5" fill="currentColor"/></svg>',
      polygon: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><polygon points="5,19 12,4 20,16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><rect x="3" y="17" width="4" height="4" fill="var(--pl-accent)"/><rect x="10" y="2" width="4" height="4" fill="var(--pl-accent)"/><rect x="18" y="14" width="4" height="4" fill="var(--pl-accent)"/></svg>',
      paper: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path d="M6 3h8l5 5v13H6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14 3v5h5z" fill="var(--pl-accent)" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
      undo: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M9 8H4V3M4.5 8A8 8 0 1 1 4 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 1)"/></svg>',
      redo: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M15 8h5V3M19.5 8A8 8 0 1 0 20 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 1)"/></svg>',
      settings: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path d="M9.04 5.00 L9.50 1.80 L14.50 1.80 L14.96 5.00 L14.86 4.96 L17.45 3.02 L20.98 6.55 L19.04 9.14 L19.00 9.04 L22.20 9.50 L22.20 14.50 L19.00 14.96 L19.04 14.86 L20.98 17.45 L17.45 20.98 L14.86 19.04 L14.96 19.00 L14.50 22.20 L9.50 22.20 L9.04 19.00 L9.14 19.04 L6.55 20.98 L3.02 17.45 L4.96 14.86 L5.00 14.96 L1.80 14.50 L1.80 9.50 L5.00 9.04 L4.96 9.14 L3.02 6.55 L6.55 3.02 L9.14 4.96Z M15.2 12a3.2 3.2 0 1 0-6.4 0 3.2 3.2 0 0 0 6.4 0Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
      erase: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path d="M4 15 13 5l7 6-7 8H8z M8 19l-4-4 M10.5 8.5 16.5 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',
    };
    var btn = {};
    function addBtn(parent, key, label, extra) {
      var b = h("button", { type: "button", class: "pl-btn" + (extra ? " " + extra : ""), "data-key": key }, label);
      parent.appendChild(b); btn[key] = b; return b;
    }
    function iconBtn(parent, key) {
      var b = addBtn(parent, key, "", "pl-tool pl-icon");
      b.innerHTML = ICON[key]; b.setAttribute("aria-label", LABEL[key]); b.setAttribute("title", LABEL[key]);
      b.setAttribute("aria-pressed", "false");
      return b;
    }
    var bar = h("div", { class: "pl-bar", role: "toolbar", "aria-label": "Drawing tools" });
    var svgHolder = h("div", { class: "pl-svgholder" });
    var hint = h("p", { class: "pl-hint", hidden: "" });
    var svg = s("svg", { class: "pl-svg", tabindex: "0", role: "group", "aria-label":
      "Graph grid. Arrow keys move the cursor, Enter places or picks at the cursor, Escape cancels." + (picks.length ? " Rings mark the choices: move the cursor onto one and press Enter to choose it." : "") });
    svgHolder.appendChild(svg);
    var main = h("div", { class: "pl-main" }), side = h("div", { class: "pl-side" });   // the grid, and a right sidebar that holds Settings
    var left = h("div", { class: "pl-left" });                 // left sidebar: the steps (empty, so hidden, on narrow screens where they sit under the grid)
    main.appendChild(left); main.appendChild(svgHolder); main.appendChild(side);
    root_.appendChild(main);
    addBtn(bar, "clear", "Clear All");
    var undoBtn = addBtn(bar, "undo", "", "pl-icon"), redoBtn = addBtn(bar, "redo", "", "pl-icon");
    undoBtn.innerHTML = ICON.undo; redoBtn.innerHTML = ICON.redo;
    undoBtn.setAttribute("aria-label", LABEL.undo); redoBtn.setAttribute("aria-label", LABEL.redo);
    var drawTools = h("div", { class: "pl-draw" });
    bar.appendChild(drawTools);
    drawTools.appendChild(h("span", { class: "pl-drawlbl" }, "Draw:"));
    DRAW.forEach(function (k) { iconBtn(drawTools, k); });
    addBtn(bar, "close", "Close polygon");
    var setBtn = addBtn(side, "settings", "", "pl-icon");
    setBtn.innerHTML = ICON.settings; setBtn.setAttribute("aria-label", LABEL.settings); setBtn.setAttribute("title", LABEL.settings);
    setBtn.setAttribute("aria-expanded", "false"); setBtn.setAttribute("aria-haspopup", "true");
    DRAW.forEach(function (k) { if (tools.indexOf(k) < 0) btn[k].hidden = true; });
    if (!tools.length) { btn.clear.hidden = drawTools.hidden = true; undoBtn.hidden = redoBtn.hidden = !usePaper; }
    if (!useSettings) { setBtn.hidden = true; }
    root_.appendChild(bar);
    if (!embedded) root_.appendChild(h("p", { class: "pl-keys" }, "Keys: Ctrl+Z undo \u00B7 Ctrl+Y redo \u00B7 L line \u00B7 D dot \u00B7 P polygon \u00B7 E eraser \u00B7 T paper. With the paper on: M mark \u00B7 S slide \u00B7 R turn \u00B7 F flip."));

    /* settings menu: the grid size (the visible x and y range), a panel in the right sidebar: always shown when the screen is wide, an overlay that pops out of the gear when it is narrow */
    var cfg = h("div", { class: "pl-menu pl-cfg", role: "group", "aria-label": "Grid size", hidden: "" });
    var cin = {};
    function cfgField(row, label, key) {
      var lab = h("label", { class: "pl-cfglbl" }, label);
      var inp = h("input", { type: "number", step: scales ? "any" : "1", class: "pl-num", "data-cfg": key, "aria-label": label });
      lab.appendChild(inp); cin[key] = inp; row.appendChild(lab);
    }
    cfg.appendChild(h("p", { class: "pl-menutitle" }, "Grid size"));
    var rowX = h("div", { class: "pl-menurow" }), rowY = h("div", { class: "pl-menurow" }), rowB = h("div", { class: "pl-menurow pl-cfgbtns" });
    cfgField(rowX, "x from", "x0"); cfgField(rowX, "to", "x1"); cfgField(rowY, "y from", "y0"); cfgField(rowY, "to", "y1");
    cfg.appendChild(rowX); cfg.appendChild(rowY); cfg.appendChild(rowB);
    addBtn(rowB, "setgrid", "Set grid");
    addBtn(rowB, "resetgrid", "Reset grid");
    var cfgMsg = h("p", { class: "pl-cfgmsg", role: "status", "aria-live": "polite" });
    cfg.appendChild(cfgMsg);
    side.appendChild(cfg);

    var pbar = h("div", { class: "pl-bar pl-pbar", role: "toolbar", "aria-label": "Paper tools" });
    pbar.appendChild(h("p", { class: "pl-pbartitle" }, "Paper"));      // shown only when the toolbar is a card in the left sidebar (wide screens)
    var phead = h("div", { class: "pl-phead" });
    pbar.appendChild(phead); phead.appendChild(pbar.firstChild);
    var paperBtn = addBtn(phead, "paper", "", "pl-icon");               // the paper toggle sits with the paper tools; the other tools show only while the paper is on
    paperBtn.innerHTML = ICON.paper + '<span class="pl-togt">Off</span>'; paperBtn.setAttribute("aria-label", LABEL.paper); paperBtn.setAttribute("title", LABEL.paper);
    paperBtn.setAttribute("aria-pressed", "false");
    PAPER.forEach(function (k) { addBtn(pbar, k, LABEL[k], "pl-tool").setAttribute("aria-pressed", "false"); });
    var ccw = addBtn(pbar, "ccw", "\u21BA 15\u00B0"); ccw.setAttribute("aria-label", "Turn paper 15 degrees counterclockwise");
    var cw = addBtn(pbar, "cw", "\u21BB 15\u00B0"); cw.setAttribute("aria-label", "Turn paper 15 degrees clockwise");
    addBtn(pbar, "reset", "Reset paper");
    addBtn(pbar, "clearmarks", "Clear marks");
    addBtn(pbar, "togrid", "Mark image on grid");
    if (targets.length) addBtn(pbar, "check", "Check", "pl-primary");
    if (!usePaper) { pbar.hidden = true; paperBtn.hidden = true; }
    root_.appendChild(pbar);
    root_.appendChild(hint);

    var status = h("p", { class: "pl-status", role: "status", "aria-live": "polite" });
    root_.appendChild(status);
    var movesBox = h("div", { class: "pl-movesbox", hidden: "" });
    movesBox.appendChild(h("p", { class: "pl-movesh" }, "Steps"));
    var movesEmpty = h("p", { class: "pl-movesempty" }, "Turn on the paper, then slide, turn or flip it. Each move is listed here.");
    var movesList = h("ol", { class: "pl-moves" });
    movesBox.appendChild(movesEmpty); movesBox.appendChild(movesList);
    root_.appendChild(movesBox);

    /* ---- geometry between data and the drawing ---- */
    var U = 22, V = 22;
    // Scaled axes use independent units so a wide x range and a small y range can share a readable plot.
    var ml = scales ? 66 : M, mr = scales ? 24 : M, mt = scales ? 18 : M, mb = scales ? 36 : M;
    function layout() {
      var xs = S.xr[1] - S.xr[0], ys = S.yr[1] - S.yr[0];
      if (scales) { U = 410 / xs; V = 250 / ys; }
      else U = V = Math.max(8, Math.min(26, Math.floor(440 / Math.max(xs, ys * 1.15))));
    }
    function X(x) { return ml + (x - S.xr[0]) * U; }
    function Y(y) { return mt + (S.yr[1] - y) * V; }
    /* Tick numbers scale with the unit, because the corner is the constraint: the y "-1"
       ends 3 units left of the axis and the x "-1" is centred one unit left of it, so
       "−1" must be narrower than (U-3)/1.5 units to clear it. At U=16 a 13px label is
       3 units too wide and the pair overlapped on IM1 3.1; 10px clears it. */
    function tickFs() { return Math.max(8, Math.min(13, (U - 3) / 1.3)); }
    function W() { return ml + mr + (S.xr[1] - S.xr[0]) * U; }
    function Hh() { return mt + mb + (S.yr[1] - S.yr[0]) * V; }
    function snapV(v, lo, hi) {
      var st = S.snap, r = Math.round(v / st) * st;
      return num(Math.max(lo, Math.min(hi, r)));
    }
    function toDraw(e) {             // pointer -> drawing units
      var r = svg.getBoundingClientRect(), k = W() / r.width;
      return [(e.clientX - r.left) * k, (e.clientY - r.top) * k, k];
    }
    function toData(d) { return [S.xr[0] + (d[0] - ml) / U, S.yr[1] - (d[1] - mt) / V]; }
    function snapPt(d) {
      var p = toData(d);
      return [snapV(p[0], S.xr[0], S.xr[1]), snapV(p[1], S.yr[0], S.yr[1])];
    }
    function tol(d) { return 15 * d[2]; }     // 15 screen pixels, in drawing units

    /* ---- hit tests (drawing units) ---- */
    function segsOf(it) {
      var p = it.pts;
      if (it.kind === "segment" || it.kind === "line") return [[p[0], p[1]]];
      if (it.kind === "polygon") { var out = []; for (var i = 0; i < p.length; i++) out.push([p[i], p[(i + 1) % p.length]]); return out; }
      return [];
    }
    function itemDist(it, d) {
      var best = 1e9, i;
      if (it.kind === "point") return Math.hypot(d[0] - X(it.pts[0][0]), d[1] - Y(it.pts[0][1]));
      for (i = 0; i < it.pts.length; i++) best = Math.min(best, Math.hypot(d[0] - X(it.pts[i][0]), d[1] - Y(it.pts[i][1])));
      segsOf(it).forEach(function (sg) {
        best = Math.min(best, distSeg(d[0], d[1], [X(sg[0][0]), Y(sg[0][1])], [X(sg[1][0]), Y(sg[1][1])], it.kind === "line"));
      });
      return best;
    }
    function pickItem(d, lineOnly) {
      var best = null, bd = tol(d);
      S.items.forEach(function (it) {
        if (lineOnly && it.kind === "point") return;
        var dd = itemDist(it, d) - (it.kind === "point" ? 4 : 0);
        if (dd <= bd) { bd = dd; best = it; }
      });
      return best;
    }
    function pickMark(d) {
      var best = -1, bd = tol(d);
      S.marks.forEach(function (m, i) {
        var g = apply(S.T, m), dd = Math.hypot(d[0] - X(g[0]), d[1] - Y(g[1]));
        if (dd <= bd) { bd = dd; best = i; }
      });
      return best;
    }

    /* ---- actions ---- */
    function setStatus(t, kind) { S.status = t || ""; S.kind = t ? (kind || "") : ""; }
    function cancelPending() { S.pending = []; S.flipFrom = null; S.preview = null; }
    function selectTool(t) {
      S.tool = t; cancelPending(); S.down = false; setStatus("");
      render();
    }
    function nk(q) { return num(q[0]) + "," + num(q[1]); }
    function letter(i) {                                          // 0 -> A ... 25 -> Z, 26 -> AA
      var out = "", n = i + 1, r;
      while (n > 0) { r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
      return out;
    }
    function nameAt(q) {                                          // a new point takes the first letter nobody is using, so a deleted B comes back as B
      var k = nk(q), used = {}, i = 0, n;
      if (S.names[k]) return S.names[k];
      for (n in S.names) used[S.names[n]] = 1;
      while (used[letter(i)]) i++;
      return (S.names[k] = letter(i));
    }
    function pruneNames() {                                       // a name belongs to a plotted position: when nothing is plotted there any more, the name is free again
      var here = {}, k;
      S.items.forEach(function (it) { if (it.kind !== "line") it.pts.forEach(function (c) { here[nk(c)] = 1; }); });
      for (k in S.names) if (!here[k]) { delete S.names[k]; delete S.lblOff[k]; }
    }
    function movePoint(it, np) {                                  // drag a dot to a new crossing, taking its name and the name's offset along
      var ok = nk(it.pts[0]), nkey = nk(np), shared;
      if (ok === nkey || hasPoint(np)) return false;
      shared = S.items.some(function (o) { return o !== it && o.kind !== "line" && o.pts.some(function (c) { return nk(c) === ok; }); });
      if (S.names[ok] && !S.names[nkey]) S.names[nkey] = S.names[ok];
      if (S.lblOff[ok] && !S.lblOff[nkey]) S.lblOff[nkey] = S.lblOff[ok];
      if (!shared) { delete S.names[ok]; delete S.lblOff[ok]; }
      it.pts[0] = np;
      return true;
    }
    function addItem(kind, pts) {
      if (kind !== "line" && useNames) pts.forEach(nameAt);      // dots and polygon corners are named; a line is not
      S.items.push({ id: ++uid, kind: kind, pts: pts });
      var cap = limits[kind], mine = S.items.filter(function (it) { return it.kind === kind; });
      if (cap > 0 && mine.length > cap) S.items.splice(S.items.indexOf(mine[0]), 1);   // over the limit: the oldest of its kind goes
    }
    function hasPoint(p) {
      return S.items.some(function (it) { return it.kind === "point" && it.pts[0][0] === p[0] && it.pts[0][1] === p[1]; });
    }
    function logMove(m) {
      var last = S.moves[S.moves.length - 1];
      if (m.kind === "slide" && last && last.kind === "slide") {
        last.dx += m.dx; last.dy += m.dy;
        if (last.dx === 0 && last.dy === 0) S.moves.pop();
      } else if (m.kind === "turn" && last && last.kind === "turn" && last.c[0] === m.c[0] && last.c[1] === m.c[1]) {
        last.deg += m.deg;
        if (last.deg === 0) S.moves.pop();
      } else S.moves.push(m);
    }
    function moveText(m) {
      if (m.kind === "slide") {
        var parts = [];
        if (m.dx) parts.push(fmt(Math.abs(m.dx)) + (m.dx > 0 ? " right" : " left"));
        if (m.dy) parts.push(fmt(Math.abs(m.dy)) + (m.dy > 0 ? " up" : " down"));
        return "Slid " + parts.join(", ");
      }
      if (m.kind === "turn") return "Turned " + Math.abs(m.deg) + " degrees " + (m.deg > 0 ? "counterclockwise" : "clockwise") + " about " + pt(m.c);
      return "Flipped over the line through " + pt(m.p) + " and " + pt(m.q);
    }
    function turnBy(deg) {
      if (!S.center || !deg) return;
      S.T = compose(rotateAbout(deg, S.center), S.T);
      S.hAng += deg;
      logMove({ kind: "turn", deg: deg, c: S.center.slice() });
      setStatus(moveText({ kind: "turn", deg: deg, c: S.center }) + ".");
    }
    function slideBy(dx, dy) {
      if (!dx && !dy) return;
      S.T = compose(translate(dx, dy), S.T);
      logMove({ kind: "slide", dx: dx, dy: dy });
      setStatus(moveText({ kind: "slide", dx: dx, dy: dy }) + ".");
    }
    var foldTarget = null, reduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: true };
    function foldAnim(T0, p, q, T1) {      // the paper folds over the line: it narrows to an edge, then opens out face down
      var t0 = null, dur = 650;
      foldTarget = T1; S.T = T0;
      function step(ts) {
        if (foldTarget !== T1) return;    // the host already finished this fold
        if (t0 === null) t0 = ts;
        var k = Math.min(1, (ts - t0) / dur), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        S.T = k >= 1 ? T1 : compose(foldScale(p, q, Math.cos(Math.PI * e)), T0);
        if (k >= 1) foldTarget = null;
        render();
        if (k < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }
    /* One step can change both the drawing and the paper (image primes, renamed marks).
       Keep only committed work, never the view, tool, pending corners or question data. */
    function snapshot() {
      var marks = S.marks.map(function (m) { return [m, m.label, m.primes]; });  // JSON omits named properties on arrays
      return {
        graph: JSON.stringify({ items: S.items, names: S.names, lblOff: S.lblOff }),
        paper: JSON.stringify({ T: S.T, moves: S.moves, outlines: S.outlines, marks: marks })
      };
    }
    var hist = [snapshot()], hi = 0;
    function busy() { return !!(foldTarget || S.down || S.drag || S.pdrag || S.lbl); }
    function hasDraft() { return !!(S.pending.length || S.flipFrom); }
    function track() {
      if (busy()) return;
      var next = snapshot(), prev = hist[hi];
      if (next.graph === prev.graph && next.paper === prev.paper) return;
      hist.length = hi + 1; hist.push(next);
      if (hist.length > 200) hist.shift();
      hi = hist.length - 1;
    }
    function restoreGraph() {
      var g = JSON.parse(hist[hi].graph);
      S.items = g.items; S.names = g.names; S.lblOff = g.lblOff;
    }
    function goHist(i) {
      var draft = hasDraft();
      cancelPending();
      if (draft) { setStatus("Cancelled the unfinished step."); return; }
      var paperStep = hist[hi].graph === hist[i].graph;
      setStatus(i < hi ? "Undid the last step." : "Redid the step.");
      hi = i;
      restoreGraph();
      var p = JSON.parse(hist[hi].paper);
      S.T = p.T; S.moves = p.moves; S.outlines = p.outlines;
      S.marks = p.marks.map(function (row) { var m = row[0]; m.label = row[1]; m.primes = row[2]; return m; });
      if (paperStep) { S.paper = true; S.center = null; S.hAng = 0; }
    }
    function foldOver(p, q) {
      if (p[0] === q[0] && p[1] === q[1]) { setStatus("Pick two different points."); return; }
      var T0 = S.T;
      S.T = compose(reflectAcross(p, q), S.T);
      if (!reduceMotion.matches && window.requestAnimationFrame) foldAnim(T0, p, q, S.T);
      S.center = null; S.hAng = 0; S.flipFrom = null;
      logMove({ kind: "flip", p: p, q: q });
      setStatus(moveText({ kind: "flip", p: p, q: q }) + ".");
    }

    function tap(p, d) {           // p: snapped data point, d: drawing-unit position of the pointer
      setStatus("");
      var t = S.tool, it, i;
      if (!S.paper && PAPER.indexOf(t) >= 0) return;
      if (t === "point") {
        if (!hasPoint(p)) addItem("point", [p]);
      } else if (t === "line") {
        if (!S.pending.length) { S.pending = [p]; }
        else if (S.pending[0][0] === p[0] && S.pending[0][1] === p[1]) setStatus("");
        else { addItem("line", [S.pending[0], p]); S.pending = []; }
      } else if (t === "polygon") {
        var pe = S.pending;
        if (pe.length >= 3 && pe[0][0] === p[0] && pe[0][1] === p[1]) closePolygon();
        else if (!(pe.length && pe[pe.length - 1][0] === p[0] && pe[pe.length - 1][1] === p[1])) pe.push(p);
      } else if (t === "erase") {
        it = pickItem(d);
        if (it) S.items.splice(S.items.indexOf(it), 1);
        else if (S.paper && (i = pickMark(d)) >= 0) S.marks.splice(i, 1);
      } else if (t === "mark") {
        var poly = null;
        S.items.concat(givenPolys()).forEach(function (it2) {
          if (it2.kind !== "polygon" || poly) return;
          if (it2.pts.some(function (c) { return c[0] === p[0] && c[1] === p[1]; })) return;       // a corner click copies just that corner
          if (itemDist(it2, d) <= tol(d)) poly = it2;
        });
        if (poly) {
          poly.pts.forEach(markPoint);
          var inv2 = poly.pts.map(function (c) { return apply(inverse(S.T), c); });
          var key2 = inv2.map(function (c) { return c[0].toFixed(5) + "," + c[1].toFixed(5); }).join(";");
          if (!S.outlines.some(function (o) { return o.key === key2; })) S.outlines.push({ key: key2, pts: inv2 });
          setStatus("Copied the polygon onto the paper.");
        } else { markPoint(p); setStatus("Marked " + pt(p) + " on the paper."); }
      } else if (t === "turn") {
        S.center = p; S.hAng = 0; setStatus("Turn center at " + pt(p) + ".");
      } else if (t === "flip") {
        if (S.flipFrom) { foldOver(S.flipFrom, p); }
        else {
          it = pickItem(d, true);
          if (it && it.kind !== "point") {
            var sgs = segsOf(it), best = sgs[0], bd = 1e9;
            sgs.forEach(function (sg) {
              var dd = distSeg(d[0], d[1], [X(sg[0][0]), Y(sg[0][1])], [X(sg[1][0]), Y(sg[1][1])], it.kind === "line");
              if (dd < bd) { bd = dd; best = sg; }
            });
            foldOver(best[0], best[1]);
          } else { S.flipFrom = p; setStatus("First point " + pt(p) + ". Pick a second point."); }
        }
      }
    }
    function closePolygon() {
      if (S.pending.length < 3) return;
      addItem("polygon", S.pending.slice());
      S.pending = [];
    }
    function givenPolys() { return given.filter(function (g) { return g.kind === "polygon" && Array.isArray(g.pts); }).map(function (g) { return { kind: "polygon", pts: g.pts }; }); }
    function markPoint(p) {
      var dup = S.marks.some(function (m) {
        var g = apply(S.T, m); return Math.abs(g[0] - p[0]) < 1e-6 && Math.abs(g[1] - p[1]) < 1e-6; });
      if (dup) return;
      var m = apply(inverse(S.T), p);
      m.label = useNames ? nameAt(p) : ""; m.primes = 0;                          // a mark keeps the name of the point it was copied from; each image marked on the grid adds a prime
      S.marks.push(m);
    }

    function markImageOnGrid() {      // copy where the paper's marks are now onto the grid, as polygons and dots
      if (!S.marks.length) { setStatus("Mark some points on the paper first."); return; }
      var inv = inverse(S.T), polyCorners = [], added = 0;
      var cur = function (m) { var g = apply(S.T, m); return [num(g[0]), num(g[1])]; };
      var same = function (a, b) { return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6; };
      var image = {}, primed = [];                                // where each mark is now -> its name with one more prime
      S.marks.forEach(function (m) { image[nk(cur(m))] = m; });
      function nameImage(q) {                                     // a new image point gets A', then A'' the next time; a spot that already has a name keeps it
        var m = image[nk(q)];
        if (useNames && m && !S.names[nk(q)]) { S.names[nk(q)] = m.label + new Array(m.primes + 2).join("'"); primed.push(m); }
      }
      S.outlines.forEach(function (o) {
        var pts = o.pts.map(function (c) { var g = apply(S.T, c); return [num(g[0]), num(g[1])]; });
        pts.forEach(function (q) { polyCorners.push(q); });
        pts.forEach(nameImage);
        var dup = S.items.some(function (it) {
          return it.kind === "polygon" && it.pts.length === pts.length && pts.every(function (q, i) { return same(q, it.pts[i]); });
        });
        if (!dup) { addItem("polygon", pts); added++; }
      });
      S.marks.forEach(function (m) {
        var q = cur(m);
        if (polyCorners.some(function (c) { return same(c, q); }) || hasPoint(q)) return;
        nameImage(q); addItem("point", [q]); added++;
      });
      primed.forEach(function (m) { m.primes++; });
      setStatus(added ? "Marked the image on the grid." : "The image is already on the grid.");
    }
    function applyGrid() {
      var v = {};
      for (var k in cin) v[k] = cin[k].value.trim() === "" ? NaN : Number(cin[k].value);
      if (scales) {
        if (!validScaleRange([v.x0, v.x1]) || !validScaleRange([v.y0, v.y1])) {
          cfgMsg.textContent = "Each range needs finite bounds with the lower bound first."; return false;
        }
      } else {
        var bad = ["x0", "x1", "y0", "y1"].some(function (k) { return !isFinite(v[k]) || v[k] !== Math.round(v[k]); });
        if (bad) { cfgMsg.textContent = "Use whole numbers."; return false; }
        if (v.x1 - v.x0 < 2 || v.y1 - v.y0 < 2) { cfgMsg.textContent = "Each range needs at least 2 units."; return false; }
        if (v.x1 - v.x0 > 60 || v.y1 - v.y0 > 60) { cfgMsg.textContent = "Each range can be at most 60 units."; return false; }
      }
      S.xr = [v.x0, v.x1]; S.yr = [v.y0, v.y1]; S.kb = null; S.kbOn = false; cancelPending();
      cfgMsg.textContent = "Grid set to x " + v.x0 + " to " + v.x1 + ", y " + v.y0 + " to " + v.y1 + ".";
      return true;
    }
    function check() {
      if (!S.marks.length) { setStatus("Mark some points on the paper, then check.", "check"); return; }
      var cur = S.marks.map(function (m) { return apply(S.T, m); });
      var key = function (p) { return Math.round(p[0] * 1e4) + "," + Math.round(p[1] * 1e4); };
      var a = cur.map(key).sort();
      var same = targets.some(function (t) {                      // any one of the preset's right answers
        var b = t.map(key).sort();
        return a.length === b.length && a.every(function (v, i) { return v === b[i]; });
      });
      setStatus(same ? "Matches." : "Does not match.", "check");
    }

    /* ---- drawing ---- */
    var labelsGuessed = false;   // a label was placed by an estimate (the grid was out of layout): re-place it once the grid has a size
    function drawScaledAxis(grid, axes, horizontal, range, config) {
      var step = positiveStep(config.step) ? config.step : defaultStep(range);
      var precision = decimals(step), major = scaleTicks(range, step, 10);
      var left = X(S.xr[0]), right = X(S.xr[1]), top = Y(S.yr[1]), bottom = Y(S.yr[0]);
      function position(value) {
        value = Math.max(range[0], Math.min(range[1], value));
        return horizontal ? X(value) : Y(value);
      }
      function gridLine(pos, cls) {
        if (horizontal) s("line", { class: cls, x1: pos, y1: top, x2: pos, y2: bottom }, grid);
        else s("line", { class: cls, x1: left, y1: pos, x2: right, y2: pos }, grid);
      }

      var marks = major.map(position);
      if (positiveStep(config.minorStep)) {
        scaleTicks(range, config.minorStep, 40).map(position).forEach(function (pos) {
          if (!marks.some(function (mark) { return Math.abs(pos - mark) < 0.01; })) gridLine(pos, "pl-grid pl-minor");
        });
      }
      if (horizontal) s("line", { class: "pl-axis", x1: left, y1: bottom, x2: right, y2: bottom }, axes);
      else s("line", { class: "pl-axis", x1: left, y1: top, x2: left, y2: bottom }, axes);
      var labelRight = 0;
      major.forEach(function (value, i) {
        var pos = marks[i];
        gridLine(pos, "pl-grid");
        if (horizontal) s("line", { class: "pl-tickmark", x1: pos, y1: bottom, x2: pos, y2: bottom + 5 }, axes);
        else s("line", { class: "pl-tickmark", x1: left - 5, y1: pos, x2: left, y2: pos }, axes);
        if (config.labels === false) return;
        var t = s("text", { class: "pl-tick", x: horizontal ? pos : left - 9, y: horizontal ? bottom + 25 : pos + 5,
          "text-anchor": horizontal ? "middle" : "end", style: "font-size:16px" }, axes);
        t.textContent = value.toFixed(precision);
        var tw = t.getComputedTextLength();
        if (!tw) { tw = t.textContent.length * 11; labelsGuessed = true; }
        var maxWidth = horizontal ? right - left : left - 12;
        if (tw > maxWidth) {
          tw = maxWidth;
          t.setAttribute("textLength", tw);
          t.setAttribute("lengthAdjust", "spacingAndGlyphs");
        }
        if (horizontal) {
          var cx = Math.max(3 + tw / 2, Math.min(W() - 3 - tw / 2, pos));
          if (cx - tw / 2 < labelRight + 3) t.remove();
          else { t.setAttribute("x", cx); labelRight = cx + tw / 2; }
        }
      });
    }

    function drawLegacyGrid(g, w, hgt, x0, x1, y0, y1) {
      var v;
      for (v = Math.ceil(x0); v <= x1; v++) s("line", { class: "pl-grid", x1: X(v), y1: Y(y1), x2: X(v), y2: Y(y0) }, g);
      for (v = Math.ceil(y0); v <= y1; v++) s("line", { class: "pl-grid", x1: X(x0), y1: Y(v), x2: X(x1), y2: Y(v) }, g);
      s("rect", { class: "pl-frame", x: M, y: M, width: w - 2 * M, height: hgt - 2 * M }, g);
      var ax = Math.max(x0, Math.min(x1, 0)), ay = Math.max(y0, Math.min(y1, 0));
      s("line", { class: "pl-axis", x1: X(x0), y1: Y(ay), x2: X(x1), y2: Y(ay) }, g);
      s("line", { class: "pl-axis", x1: X(ax), y1: Y(y1), x2: X(ax), y2: Y(y0) }, g);
      var sx = U >= 16 ? 1 : U >= 9 ? 2 : 5, sy = sx, tx;
      // a view without the origin pins an axis to the grid's edge: on the top edge its numbers go above the grid, on the right edge to its right,
      // so they never sit on top of the other axis's numbers in the corner
      var xTop = ay === y1 && y1 < 0, yRight = ax === x1 && x1 < 0;
      for (v = Math.ceil(x0); v <= x1; v++) s("line", { class: "pl-tickmark", x1: X(v), y1: Y(ay) - 4, x2: X(v), y2: Y(ay) + 4 }, g);
      for (v = Math.ceil(y0); v <= y1; v++) s("line", { class: "pl-tickmark", x1: X(ax) - 4, y1: Y(v), x2: X(ax) + 4, y2: Y(v) }, g);
      /* Number placement, measured at the origin corner. The origin "0" sits in the
         y-label row hugged against the axis, and the x labels drop one row below the
         tick marks: at 13px the old "0" (18 below the axis) and the y "-1" (6 below
         its own gridline) were only 7 units apart and their glyphs overlapped. */
      for (v = Math.ceil(x0); v <= x1; v++) {
        if (v % sx !== 0) continue;
        var tstyle = "font-size:" + tickFs().toFixed(1) + "px";
        if (v === 0 && ax === 0 && ay === 0) tx = s("text", { class: "pl-tick", x: X(0) - 3, y: Y(ay) + 6, "text-anchor": "end", style: tstyle }, g);
        else if (v === 0) tx = s("text", { class: "pl-tick", x: X(v), y: Y(ay) + 22, "text-anchor": "middle", style: tstyle }, g);
        else tx = s("text", { class: "pl-tick", x: X(v), y: xTop ? Y(ay) - 8 : Y(ay) + 22, "text-anchor": "middle", style: tstyle }, g);
        tx.textContent = v;
      }
      for (v = Math.ceil(y0); v <= y1; v++) {
        if (v % sy !== 0 || (v === 0 && ax === 0 && ay === 0) || (xTop && v === y1)) continue;   // the top corner's row belongs to the x numbers
        s("text", { class: "pl-tick", x: yRight ? X(ax) + 6 : X(ax) - 3, y: Y(v) + 6, "text-anchor": yRight ? "start" : "end", style: "font-size:" + tickFs().toFixed(1) + "px" }, g).textContent = v;
      }
      s("text", { class: "pl-axl", x: X(x1) - 2, y: xTop ? Y(ay) + 16 : Y(ay) - 6, "text-anchor": "end", style: "font-size:" + (tickFs() + 2).toFixed(1) + "px" }, g).textContent = "x";
      s("text", { class: "pl-axl", x: yRight ? X(ax) - 7 : X(ax) + 7, y: xTop ? Y(y1) + (yRight ? 34 : 18) : Y(y1) + 12, "text-anchor": yRight ? "end" : "start", style: "font-size:" + (tickFs() + 2).toFixed(1) + "px" }, g).textContent = "y";
    }

    function render() {
      pruneNames();
      track();
      layout();
      var w = W(), hgt = Hh(), x0 = S.xr[0], x1 = S.xr[1], y0 = S.yr[0], y1 = S.yr[1];
      svg.setAttribute("viewBox", "0 0 " + w + " " + hgt);
      svg.setAttribute("data-u", U); svg.setAttribute("data-m", ml);
      svg.setAttribute("data-xmin", x0); svg.setAttribute("data-xmax", x1);
      svg.setAttribute("data-ymin", y0); svg.setAttribute("data-ymax", y1);
      svg.setAttribute("data-tool", S.tool);
      svg.classList.toggle("pl-drag", S.tool === "slide" || S.tool === "turn");
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      var cid = id + "-clip";
      var defs = s("defs", null, svg);
      var cp = s("clipPath", { id: cid }, defs);
      s("rect", { x: ml, y: mt, width: w - ml - mr, height: hgt - mt - mb }, cp);
      var g = s("g", { class: "pl-gridg" }, svg);
      if (scales) {
        var grid = s("g", null, g), axes = s("g", null, g);
        s("rect", { class: "pl-frame", x: ml, y: mt, width: w - ml - mr, height: hgt - mt - mb }, grid);
        drawScaledAxis(grid, axes, true, S.xr, scales.x || {});
        drawScaledAxis(grid, axes, false, S.yr, scales.y || {});
      } else drawLegacyGrid(g, w, hgt, x0, x1, y0, y1);

      var lineReach = scales ? Math.max(400, Math.hypot(x1 - x0, y1 - y0)) : 400;
      /* the figure the question gives (embed option `given`): under the student's work, never erasable, never in state() */
      if (given.length) {
        var gg = s("g", { class: "pl-given", "clip-path": "url(#" + cid + ")" }, svg), gl = s("g", { class: "pl-given-labels" }, svg);
        // a label goes right of its anchor if it fits in the drawing, else left, else as far in as it can (measured, not guessed)
        var placeLabel = function (t, text, ax, gap) {
          t.textContent = text;
          // out of layout (a hidden panel) the measure is 0: estimate from the text instead (14px bold italic serif)
          var tw = 0; try { tw = t.getComputedTextLength(); } catch (x) { tw = 0; }
          if (!(tw > 0)) { tw = text.length * 8.5; labelsGuessed = true; }
          if (ax + gap + tw <= w - 2) { t.setAttribute("x", ax + gap); t.setAttribute("text-anchor", "start"); }
          else if (ax - gap - tw >= 2) { t.setAttribute("x", ax - gap); t.setAttribute("text-anchor", "end"); }
          else { t.setAttribute("x", Math.max(2, w - 2 - tw)); t.setAttribute("text-anchor", "start"); }
        };
        var inside = function (x, y) { return [Math.max(ml + 4, Math.min(w - mr - 4, x)), Math.max(mt + 12, Math.min(hgt - mb - 4, y))]; };
        given.forEach(function (gv) {
          var col = colorOf(gv.color), st = "--pl-gc:" + col, cls = "pl-g pl-g-" + gv.kind + (gv.dashed ? " pl-dashed" : ""), a, b;
          if (gv.kind === "point" && gv.at) {
            s("circle", { class: cls, style: st, cx: X(gv.at[0]), cy: Y(gv.at[1]), r: 5 }, gg);
            if (gv.label) placeLabel(s("text", { class: "pl-glbl", style: st, y: inside(0, Y(gv.at[1]) - 9)[1] }, gl), gv.label, X(gv.at[0]), 9);
          } else if (gv.kind === "segment" && gv.from && gv.to) {
            s("line", { class: cls, style: st, x1: X(gv.from[0]), y1: Y(gv.from[1]), x2: X(gv.to[0]), y2: Y(gv.to[1]) }, gg);
          } else if (gv.kind === "line" && gv.through && gv.through.length === 2) {
            a = gv.through[0]; b = gv.through[1];
            var ddx = b[0] - a[0], ddy = b[1] - a[1], LL = Math.hypot(ddx, ddy) || 1, kk = lineReach / LL;
            s("line", { class: cls, style: st, x1: X(a[0] - ddx * kk), y1: Y(a[1] - ddy * kk), x2: X(a[0] + ddx * kk), y2: Y(a[1] + ddy * kk) }, gg);
          } else if (gv.kind === "polygon" && gv.pts && gv.pts.length) {
            s("polygon", { class: cls, style: st, points: gv.pts.map(function (q) { return X(q[0]) + "," + Y(q[1]); }).join(" ") }, gg);
          } else if (gv.kind === "text" && gv.at && gv.text) {
            placeLabel(s("text", { class: "pl-glbl", style: st, y: inside(0, Y(gv.at[1]))[1] }, gl), gv.text, X(gv.at[0]), 0);
          }
        });
      }
      if (picks.length) {
        var gk = s("g", { class: "pl-picks", "aria-hidden": "true" }, svg);
        picks.forEach(function (pk) {
          s("circle", { class: "pl-pick" + (S.picked === pk.id ? " pl-picked" : ""), "data-id": pk.id, cx: X(pk.at[0]), cy: Y(pk.at[1]), r: 11 }, gk);
        });
      }

      /* things the student drew */
      var gi = s("g", { class: "pl-items", "clip-path": "url(#" + cid + ")" }, svg);
      S.items.forEach(function (it) {
        var ig = s("g", { class: "pl-item", "data-kind": it.kind, "data-pts": it.pts.map(function (p) { return p[0] + "," + p[1]; }).join(";") }, gi);
        var p = it.pts, i;
        if (it.kind === "line") {
          var dx = p[1][0] - p[0][0], dy = p[1][1] - p[0][1], L = Math.hypot(dx, dy) || 1, k = lineReach / L;
          s("line", { class: "pl-shape", x1: X(p[0][0] - dx * k), y1: Y(p[0][1] - dy * k), x2: X(p[0][0] + dx * k), y2: Y(p[0][1] + dy * k) }, ig);
        } else if (it.kind === "polygon") {
          s("polygon", { class: "pl-shape pl-fill", points: p.map(function (q) { return X(q[0]) + "," + Y(q[1]); }).join(" ") }, ig);
        }
        for (i = 0; i < p.length; i++) {
          if (it.kind === "point") s("circle", { class: "pl-dot", cx: X(p[i][0]), cy: Y(p[i][1]), r: 6 }, ig);
          else s("rect", { class: "pl-anchor", x: X(p[i][0]) - 4.5, y: Y(p[i][1]) - 4.5, width: 9, height: 9 }, ig);
        }
      });

      /* names of the plotted points: letters, and primes on an image marked from the paper */
      var lg = s("g", { class: "pl-labels" }, svg), seen = {};
      S.items.forEach(function (it) {
        if (it.kind === "line") return;
        var cx = 0, cy = 0;
        it.pts.forEach(function (q) { cx += X(q[0]) / it.pts.length; cy += Y(q[1]) / it.pts.length; });
        it.pts.forEach(function (q) {
          var k = nk(q), lbl = S.names[k], dx = 1, dy = -1, L;
          if (!lbl || seen[k]) return;
          seen[k] = 1;
          if (it.kind === "polygon") { dx = X(q[0]) - cx; dy = Y(q[1]) - cy; }   // a corner's name sits outside the polygon
          L = Math.hypot(dx, dy) || 1;
          var tx = s("text", { class: "pl-plbl", x: X(q[0]) + dx / L * 15 + (S.lblOff[k] || [0, 0])[0], y: Y(q[1]) + dy / L * 15 + (S.lblOff[k] || [0, 0])[1], "text-anchor": "middle", "dominant-baseline": "central", "data-name": lbl, "data-k": k }, lg);
          tx.textContent = lbl;
        });
      });

      /* the paper */
      if (S.paper) {
        var gp = s("g", { class: "pl-paperg", "clip-path": "url(#" + cid + ")" }, svg);
        var ins = Math.min(2, (x1 - x0) / 4, (y1 - y0) / 4);          // the sheet is 2 units short of the grid on every side, so it never reads as a tint on the background
        var cs = [[x0 + ins, y0 + ins], [x1 - ins, y0 + ins], [x1 - ins, y1 - ins], [x0 + ins, y1 - ins]].map(function (c) { return apply(S.T, c); });
        var back = det(S.T) < 0;
        var sheet = s("polygon", { class: "pl-sheet" + (back ? " pl-back" : ""), "data-side": back ? "back" : "front",
          "data-t": S.T.map(function (n) { return Number(n.toFixed(6)); }).join(","),
          points: cs.map(function (c) { return X(c[0]) + "," + Y(c[1]); }).join(" ") }, gp);
        S.outlines.forEach(function (o) {
          s("polygon", { class: "pl-markpoly", "data-n": o.pts.length, points: o.pts.map(function (c) { var q = apply(S.T, c); return X(q[0]) + "," + Y(q[1]); }).join(" ") }, gp);
        });
        S.marks.forEach(function (m) {
          var q = apply(S.T, m), c = s("circle", { class: "pl-mark", cx: X(q[0]), cy: Y(q[1]), r: 6.5,
            "data-x": Number(q[0].toFixed(4)), "data-y": Number(q[1].toFixed(4)) }, gp);
          s("title", null, c).textContent = "Paper mark at " + pt(q);
        });
      }

      svg.appendChild(lg);                                        // the names stay above the paper's tint

      /* what is in progress */
      var go = s("g", { class: "pl-over" }, svg), cur = S.preview;
      if (S.tool === "polygon" && S.pending.length > 1) s("polyline", { class: "pl-pendline", points: S.pending.map(function (q) { return X(q[0]) + "," + Y(q[1]); }).join(" ") }, go);
      S.pending.forEach(function (q) {
        s("rect", { class: "pl-anchor pl-pend", x: X(q[0]) - 4.5, y: Y(q[1]) - 4.5, width: 9, height: 9 }, go);
      });
      if (S.flipFrom) s("circle", { class: "pl-pdot", cx: X(S.flipFrom[0]), cy: Y(S.flipFrom[1]), r: 6 }, go);
      if (S.paper && S.center) {
        s("circle", { class: "pl-center", cx: X(S.center[0]), cy: Y(S.center[1]), r: 7 }, go);
        if (S.tool === "turn") {
          var R = 3, ang = (S.hAng + (S.turnLive ? S.turnLive.delta - 0 : 0)) * Math.PI / 180;
          if (S.turnLive) ang = (S.turnLive.h0 + S.turnLive.delta) * Math.PI / 180;
          var hx = S.center[0] + R * Math.cos(ang), hy = S.center[1] + R * Math.sin(ang);
          s("line", { class: "pl-arm", x1: X(S.center[0]), y1: Y(S.center[1]), x2: X(hx), y2: Y(hy) }, go);
          var hd = s("circle", { class: "pl-handle", cx: X(hx), cy: Y(hy), r: 13 }, go);
          s("title", null, hd).textContent = "Turn handle";
          if (S.turnLive) s("text", { class: "pl-deg", x: X(hx) + 16, y: Y(hy) + 5 }, go).textContent = S.turnLive.delta + "°";
        }
      }
      var show = S.kbOn && S.kb ? S.kb : cur;
      if (show) {
        s("circle", { class: "pl-cursor", cx: X(show[0]), cy: Y(show[1]), r: 9 }, go);
        var tt = s("text", { class: "pl-clbl", visibility: S.kbOn ? "visible" : "hidden", x: Math.min(w - mr - 4, X(show[0]) + 12), y: Math.max(mt + 12, Y(show[1]) - 12) }, go);
        tt.textContent = pt(show);
        if (X(show[0]) + 12 > w - mr - 70) { tt.setAttribute("x", X(show[0]) - 12); tt.setAttribute("text-anchor", "end"); }
      }

      /* toolbar state */
      Object.keys(btn).forEach(function (k) {
        if (DRAW.indexOf(k) >= 0 || PAPER.indexOf(k) >= 0) btn[k].setAttribute("aria-pressed", S.tool === k ? "true" : "false");
      });
      paperBtn.setAttribute("aria-pressed", S.paper ? "true" : "false");
      paperBtn.querySelector(".pl-togt").textContent = S.paper ? "On" : "Off";
      Array.prototype.forEach.call(pbar.querySelectorAll("button"), function (b) { if (b !== paperBtn) b.hidden = !S.paper; });
      root_.classList.toggle("pl-locked", S.locked);
      Array.prototype.forEach.call(root_.querySelectorAll("button"), function (b) { if (S.locked) b.setAttribute("data-locked", ""); else b.removeAttribute("data-locked"); });
      var focused = document.activeElement, draft = hasDraft();
      btn.close.hidden = !(S.tool === "polygon" && S.pending.length >= 3);
      btn.ccw.hidden = btn.cw.hidden = !(S.paper && S.tool === "turn" && S.center);
      btn.clear.disabled = !S.items.length && !S.pending.length;
      undoBtn.disabled = S.locked || !!foldTarget || (!draft && hi === 0);
      redoBtn.disabled = S.locked || !!foldTarget || draft || hi === hist.length - 1;
      // A disabled button drops focus to the page, losing the next shortcut in a pageKeys:false embed.
      if (!S.locked && !foldTarget) {
        if (focused === btn.close && btn.close.hidden) btn.polygon.focus({ preventScroll: true });
        if ((focused === undoBtn || focused === redoBtn || focused === btn.clear) && focused.disabled) {
          var nextFocus = !undoBtn.disabled ? undoBtn : !redoBtn.disabled ? redoBtn : svg;
          nextFocus.focus({ preventScroll: true });
        }
      }
      btn.reset.disabled = !S.moves.length && !S.center;
      btn.clearmarks.disabled = !S.marks.length;
      btn.togrid.disabled = !S.marks.length;
      if (document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute("data-cfg")) { /* keep what the reader is typing */ }
      else { cin.x0.value = S.xr[0]; cin.x1.value = S.xr[1]; cin.y0.value = S.yr[0]; cin.y1.value = S.yr[1]; }
      hint.textContent = S.paper ? hintText() : "";
      hint.hidden = !S.paper || !hint.textContent;
      status.textContent = S.paper ? S.status : "";
      status.setAttribute("data-kind", S.paper ? S.kind || "" : "");
      var q;
      var hasMoves = !!(S.paper && S.moves.length);
      movesBox.hidden = !hasMoves; movesEmpty.hidden = hasMoves;      // wide screens always show the Steps panel (CSS), with the note until there is a move
      while (movesList.firstChild) movesList.removeChild(movesList.firstChild);
      S.moves.forEach(function (m) { movesList.appendChild(h("li", null, moveText(m))); });
      alignSide();
      changed();
    }
    var lastSig = "[]";
    function itemsOut() { return S.items.map(function (it) { return { kind: it.kind, pts: it.pts.map(function (q) { return [num(q[0]), num(q[1])]; }) }; }); }
    function changed() {                                         // tell the embedding app after every change the student makes (set() does not count)
      var sig = JSON.stringify(itemsOut());
      if (sig === lastSig) return;
      lastSig = sig;
      if (typeof opts.onChange === "function") { try { opts.onChange({ items: itemsOut() }); } catch (x) { /* the app's problem, not the grid's */ } }
    }
    /* The drawing keeps a margin around the grid for the tick numbers, so the visible grid starts below the svg's top edge.
       Drop the sidebar by that margin (scaled to the rendered size) so its top meets the top of the grid. */
    function alignSide() {
      var r = svg.getBoundingClientRect();
      if (!r.width) return;
      var k = r.width / W();
      side.style.marginTop = left.style.marginTop = "calc(0.4rem + " + (mt * k).toFixed(1) + "px)";
      left.style.maxHeight = Math.max(0, r.height - (mt + mb) * k).toFixed(1) + "px";   // the left column is never taller than the visible grid; the Steps card scrolls inside it
    }
    var ro = null;
    function onResize() {   // once the grid has a size, labels placed by an estimate are measured and placed again (render() aligns the sidebar too)
      if (labelsGuessed && svg.getBoundingClientRect().width) { labelsGuessed = false; render(); } else alignSide();
    }
    if (window.ResizeObserver) { ro = new ResizeObserver(onResize); ro.observe(svg); } else window.addEventListener("resize", onResize);
    function hintText() {
      switch (S.tool) {
        case "mark": return "Mark on paper: click a grid crossing or a corner to copy it onto the paper. Click a polygon's edge to copy the whole polygon.";
        case "slide": return "Slide: drag the paper. Or hold Shift and use the arrow keys.";
        case "turn": return S.center ? "Turn: drag the round handle to turn the paper about " + pt(S.center) + ". It snaps to 15 degrees. Click another crossing to move the center."
          : "Turn: click a grid crossing to be the turn center.";
        case "flip": return "Flip: click a line on the grid, or click two grid points, to fold the paper over that line.";
      }
      return "";
    }

    /* ---- naming points ---- */
    var lastTap = { k: "", t: 0 }, finishLabel = null;
    function editLabel(k) {
      var tx = svg.querySelector('.pl-plbl[data-k="' + k + '"]'), old = S.names[k];
      if (S.locked || !tx || old === undefined) return;
      var r = tx.getBoundingClientRect(), hr = svgHolder.getBoundingClientRect(), done = false;
      var inp = h("input", { type: "text", class: "pl-lblinput", "aria-label": "Point name", maxlength: "8" });
      inp.value = old;
      inp.style.left = (r.left + r.width / 2 - hr.left - 34) + "px"; inp.style.top = (r.top + r.height / 2 - hr.top - 17) + "px";
      svgHolder.appendChild(inp); inp.focus(); inp.select(); finishLabel = finish;
      function finish(save) {
        if (done) return; done = true; finishLabel = null;
        var v = inp.value.trim();
        inp.remove();
        if (save && v && v !== old) {
          S.names[k] = v;
          S.marks.forEach(function (m) { if (m.label === old) m.label = v; });   // an image of this point keeps following its name
          setStatus("Renamed " + old + " to " + v + ".");
        }
        if (save) render();
      }
      inp.addEventListener("keydown", function (e) {
        e.stopPropagation();
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault(); finish(e.key === "Enter"); svg.focus({ preventScroll: true });
        }
      });
      inp.addEventListener("blur", function () { finish(true); });
    }
    svg.addEventListener("dblclick", function (e) {            // the grid holds the pointer, so the event is aimed at the grid: use the name that was just pressed
      if (lastTap.k && Date.now() - lastTap.t < 600) { e.preventDefault(); editLabel(lastTap.k); }
    });

    /* ---- pointer ---- */
    function pickAt(d, p) {                                      // a click near a ring, or the keyboard cursor on its crossing, chooses it
      var best = null, bd = d ? tol(d) * 1.2 : 0.001;
      picks.forEach(function (pk) {
        var dd = d ? Math.hypot(d[0] - X(pk.at[0]), d[1] - Y(pk.at[1])) : Math.hypot(p[0] - pk.at[0], p[1] - pk.at[1]);
        if (dd <= bd) { bd = dd; best = pk; }
      });
      if (!best) return false;
      S.picked = best.id; setStatus("");
      if (typeof opts.onPick === "function") { try { opts.onPick(best.id); } catch (x) { /* ignore */ } }
      return true;
    }
    svg.addEventListener("pointerdown", function (e) {
      if (e.button > 0 || S.locked || busy()) return;
      S.kbOn = false;
      var d = toDraw(e);
      if (picks.length && pickAt(d)) { e.preventDefault(); render(); return; }
      svg.focus({ preventScroll: true });
      try { svg.setPointerCapture(e.pointerId); } catch (x) { /* synthetic pointers */ }
      var lt = e.target.closest && e.target.closest(".pl-plbl");
      if (!lt) lastTap = { k: "", t: 0 };
      if (lt) {                                                  // a point's name: drag it to move it, double-click it to rename it
        var lk = lt.getAttribute("data-k"), now = Date.now();
        S.lbl = { k: lk, x: d[0], y: d[1], o: (S.lblOff[lk] || [0, 0]).slice() };
        if (e.pointerType === "touch" && lastTap.k === lk && now - lastTap.t < 400) { S.lbl = null; editLabel(lk); }   // touch screens have no double-click event
        lastTap = { k: lk, t: now };
        e.preventDefault(); return;
      }
      if (S.paper && S.tool === "slide") {
        var p0 = toData(d);
        S.drag = { type: "slide", p0: p0, T0: S.T.slice(), dx: 0, dy: 0 };
        e.preventDefault(); return;
      }
      if (S.paper && S.tool === "turn" && S.center && e.target.closest && e.target.closest(".pl-handle")) {
        var c = toData(d), a = Math.atan2(c[1] - S.center[1], c[0] - S.center[0]) * 180 / Math.PI;
        S.drag = { type: "turn", T0: S.T.slice(), prev: a, acc: 0 };
        S.turnLive = { delta: 0, h0: S.hAng };
        e.preventDefault(); render(); return;
      }
      if (S.tool === "point") {                                  // with the Dot tool a dot can be grabbed and dragged to another crossing
        var grab = null, gd = Math.max(tol(d), 8 * d[2]);
        S.items.forEach(function (it) {
          if (it.kind !== "point") return;
          var dd = Math.hypot(d[0] - X(it.pts[0][0]), d[1] - Y(it.pts[0][1]));
          if (dd <= gd) { gd = dd; grab = it; }
        });
        if (grab) { S.pdrag = { item: grab, start: grab.pts[0] }; setStatus(""); e.preventDefault(); return; }
      }
      if (!S.paper && PAPER.indexOf(S.tool) >= 0) return;
      S.down = true; S.preview = snapPt(d); render();
    });
    svg.addEventListener("pointermove", function (e) {
      var d = toDraw(e);
      if (S.pdrag) { if (movePoint(S.pdrag.item, snapPt(d))) render(); return; }
      if (S.lbl) {
        S.lbl.moved = true;
        var offset = [S.lbl.o[0] + (d[0] - S.lbl.x), S.lbl.o[1] + (d[1] - S.lbl.y)];
        if (offset[0] || offset[1]) S.lblOff[S.lbl.k] = offset;
        else delete S.lblOff[S.lbl.k];
        render(); return;
      }
      if (S.drag && S.drag.type === "slide") {
        var p = toData(d), st = S.snap;
        var dx = num(Math.round((p[0] - S.drag.p0[0]) / st) * st), dy = num(Math.round((p[1] - S.drag.p0[1]) / st) * st);
        S.drag.dx = dx; S.drag.dy = dy;
        S.T = compose(translate(dx, dy), S.drag.T0);
        setStatus(dx || dy ? moveText({ kind: "slide", dx: dx, dy: dy }) : "");
        render();
      } else if (S.drag && S.drag.type === "turn") {
        var c = toData(d), a = Math.atan2(c[1] - S.center[1], c[0] - S.center[0]) * 180 / Math.PI, diff = a - S.drag.prev;
        while (diff > 180) diff -= 360;
        while (diff < -180) diff += 360;
        S.drag.acc += diff; S.drag.prev = a;
        var delta = Math.round(S.drag.acc / 15) * 15;
        S.turnLive.delta = delta;
        S.T = compose(rotateAbout(delta, S.center), S.drag.T0);
        setStatus(delta ? moveText({ kind: "turn", deg: delta, c: S.center }) : "");
        render();
      } else if (S.down) { S.preview = snapPt(d); render(); }

    });
    function endPointer(e, cancelled) {
      // Leave the same SVG text under the pointer for the second click of a double-click.
      if (S.lbl && !S.lbl.moved) { S.lbl = null; return; }
      if (S.lbl || S.pdrag) {
        if (cancelled || (S.pdrag && nk(S.pdrag.start) === nk(S.pdrag.item.pts[0]))) restoreGraph();
        S.lbl = S.pdrag = null;
        render(); return;
      }
      var d = toDraw(e);
      if (S.drag) {
        var dr = S.drag; S.drag = null;
        if (dr.type === "slide") {
          S.T = dr.T0;
          if (!cancelled) slideBy(dr.dx, dr.dy);
        } else {
          var delta = S.turnLive ? S.turnLive.delta : 0;
          S.T = dr.T0; S.turnLive = null;
          if (!cancelled) turnBy(delta);
        }
        render(); return;
      }
      if (!S.down) return;
      S.down = false;
      var p = S.preview || snapPt(d); S.preview = null;
      if (!cancelled) tap(p, d);
      render();
    }
    svg.addEventListener("pointerup", function (e) { endPointer(e, false); });
    svg.addEventListener("pointercancel", function (e) { endPointer(e, true); });
    /* ---- keyboard ---- */
    var viaPointer = false, kbEntered = false;                   // did the grid get focus from the keyboard (Tab) or from a click?
    function setKb(v) { kbEntered = v; svg.classList.toggle("pl-kb", v); }   // the focus ring shows only for keyboard focus, never after a click
    svg.addEventListener("pointerdown", function () { setKb(false); viaPointer = true; setTimeout(function () { viaPointer = false; }, 0); }, true);
    svg.addEventListener("focus", function () { setKb(!viaPointer); });
    svg.addEventListener("blur", function () { setKb(false); });
    svg.addEventListener("keydown", function (e) {
      var k = e.key, st = S.snap;
      if (S.locked || busy()) return;
      if (k === "Escape") { cancelPending(); setStatus(""); setKb(false); render(); return; }
      if (toolKey(e)) { e.stopPropagation(); return; }
      if (!kbEntered) return;                                     // focused by a click: the keys belong to the host page, not the keyboard cursor
      e.stopPropagation();
      var dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[k];
      if (dir) {
        e.preventDefault();
        if (e.shiftKey && S.paper && S.tool === "slide") { slideBy(dir[0], dir[1]); render(); return; }
        if (!S.kb) S.kb = [snapV(0, S.xr[0], S.xr[1]), snapV(0, S.yr[0], S.yr[1])];
        S.kb = [snapV(S.kb[0] + dir[0] * st, S.xr[0], S.xr[1]), snapV(S.kb[1] + dir[1] * st, S.yr[0], S.yr[1])];
        S.kbOn = true; render(); return;
      }
      if (k === "Enter" || k === " ") {
        e.preventDefault();
        if (!S.kb) S.kb = [snapV(0, S.xr[0], S.xr[1]), snapV(0, S.yr[0], S.yr[1])];
        S.kbOn = true;
        if (picks.length && pickAt(null, S.kb)) { render(); return; }
        if (PAPER.indexOf(S.tool) >= 0 && !S.paper) return;
        if (S.tool === "slide") return;
        tap(S.kb.slice(), [X(S.kb[0]), Y(S.kb[1]), 1]);
        render();
      }
    });
    svg.addEventListener("blur", function () { S.kbOn = false; kbEntered = false; render(); });

    /* ---- buttons ---- */
    bar.addEventListener("click", onBtn); pbar.addEventListener("click", onBtn); side.addEventListener("click", onBtn);   // the sidebar holds the gear and its menu
    // compact (embed option): lay out as on a narrow screen whatever the window's width, for a grid inside a narrow pane
    var wide = opts.compact ? { matches: false } : window.matchMedia ? window.matchMedia("(min-width: 60rem)") : { matches: false };   // wide: the panel is always out (see the CSS); narrow: an overlay
    function dockSteps() {                                       // wide: the Steps card in the left sidebar holds the hint, the moves and the status, and the paper tools are a card above it; narrow: all back under the grid
      if (wide.matches) { left.appendChild(pbar); left.appendChild(movesBox); movesBox.insertBefore(hint, movesEmpty); movesBox.appendChild(status); }
      else { root_.appendChild(pbar); root_.appendChild(hint); root_.appendChild(status); root_.appendChild(movesBox); }
    }
    dockSteps();
    if (wide.addEventListener) wide.addEventListener("change", dockSteps);
    function toggleSettings(open) {
      cfg.hidden = !open; setBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) cin.x0.focus();
    }
    function outsideClick(e) {                                   // narrow: a click anywhere else closes the overlay
      if (!wide.matches && !cfg.hidden && !cfg.contains(e.target) && !setBtn.contains(e.target)) toggleSettings(false);
    }
    if (useSettings) document.addEventListener("click", outsideClick);
    Object.keys(KEYS).forEach(function (k) {                      // advertise the shortcuts on the buttons: a corner letter, the tooltip and the accessible hint
      var b = btn[k], name = LABEL[k];
      if (!b) return;
      b.setAttribute("data-kbd", KEYS[k]); b.setAttribute("aria-keyshortcuts", KEYS[k]);
      b.setAttribute("title", name + " (" + KEYS[k] + ")");
      b.setAttribute("aria-label", name);
    });
    undoBtn.setAttribute("title", "Undo (Ctrl+Z)"); undoBtn.setAttribute("aria-keyshortcuts", "Control+Z Meta+Z");
    redoBtn.setAttribute("title", "Redo (Ctrl+Y or Ctrl+Shift+Z)"); redoBtn.setAttribute("aria-keyshortcuts", "Control+Y Control+Shift+Z Meta+Shift+Z");
    var byKey = {}; Object.keys(KEYS).forEach(function (k) { byKey[KEYS[k].toLowerCase()] = k; });
    function toolKey(e) {                                         // tool shortcuts work from the grid or any button, never while typing in a box
      var t = e.target, tag = t && t.tagName, k = e.key.length === 1 ? e.key.toLowerCase() : "", want = null;
      if (S.locked || busy() || e.defaultPrevented || e.altKey || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable)) return false;
      if (e.ctrlKey || e.metaKey) { if (k === "z") want = e.shiftKey ? "redo" : "undo"; else if (k === "y") want = "redo"; }
      else if (!e.shiftKey) want = byKey[k] || null;
      var b = want && btn[want];
      if (!b || b.hidden || b.disabled) return false;
      e.preventDefault(); b.click();
      return true;
    }
    root_.addEventListener("keydown", toolKey);
    if (pageKeys) mounted.push(root_);                             // pageKeys: false (an embedded grid) never takes the page-wide shortcuts
    if (pageKeys && host.closest && host.closest(".pl-modalbody")) lastActive = root_;       // a tool opened in a dialog is the one in front
    function claim() { if (pageKeys) lastActive = root_; }
    root_.addEventListener("pointerdown", claim, true); root_.addEventListener("focusin", claim);
    function pageKey(e) {                                          // nothing is focused (a fresh page, or a click on empty space): the keys still pick the tool
      if (!root_.isConnected) { document.removeEventListener("keydown", pageKey); mounted.splice(mounted.indexOf(root_), 1); if (lastActive === root_) lastActive = null; return; }
      if (e.target !== document.body && e.target !== document.documentElement) return;
      if ((lastActive && lastActive.isConnected ? lastActive : mounted[0]) !== root_) return;
      toolKey(e);
    }
    if (pageKeys) document.addEventListener("keydown", pageKey);
    root_.addEventListener("keydown", function (e) {              // a host (a slide deck) must not turn Space in a button, or any key typed in a box, into navigation
      var t = e.target, nav = e.key === " " || e.key.indexOf("Arrow") === 0 || e.key === "Home" || e.key === "End" || e.key === "PageUp" || e.key === "PageDown";
      if (nav && t && ((t.tagName === "INPUT") || (t.tagName === "BUTTON" && e.key === " "))) e.stopPropagation();
    });
    cfg.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (wide.matches) return; toggleSettings(false); setBtn.focus(); return; } if (e.key === "Enter" && e.target.closest && e.target.closest("input")) { e.preventDefault(); applyGrid(); render(); } });
    function onBtn(e) {
      var b = e.target.closest && e.target.closest("button[data-key]");
      if (!b || b.disabled || S.locked || busy()) return;
      var k = b.getAttribute("data-key");
      if (DRAW.indexOf(k) >= 0 || (PAPER.indexOf(k) >= 0)) { selectTool(k); return; }
      if (k === "clear") { S.items = []; S.names = {}; S.lblOff = {}; cancelPending(); setStatus(""); }
      else if (k === "paper") {
        S.paper = !S.paper;
        if (!S.paper && PAPER.indexOf(S.tool) >= 0) S.tool = tools[0] || "none";
        cancelPending(); setStatus(S.paper ? "Blank paper is on the grid. Mark points on it to copy them." : "");
      } else if (k === "undo") goHist(hi - 1);
      else if (k === "redo") goHist(hi + 1);
      else if (k === "reset") { S.T = I.slice(); S.moves = []; S.center = null; S.hAng = 0; S.flipFrom = null; setStatus("Paper reset."); }
      else if (k === "close") closePolygon();
      else if (k === "settings") toggleSettings(cfg.hidden);
      else if (k === "togrid") markImageOnGrid();
      else if (k === "setgrid") applyGrid();
      else if (k === "resetgrid") {
        S.xr = scales ? initialX.slice() : (preset.xr || [-10, 10]).slice(); S.yr = scales ? initialY.slice() : (preset.yr || [-10, 10]).slice(); S.kb = null; S.kbOn = false; cancelPending();
        cfgMsg.textContent = "Grid reset.";
      }
      else if (k === "clearmarks") { S.outlines = []; S.marks = []; setStatus("Marks cleared from the paper."); }
      else if (k === "cw") turnBy(-15);
      else if (k === "ccw") turnBy(15);
      else if (k === "check") check();
      render();
    }

    function endInteraction() {
      if (finishLabel) finishLabel(false);
      lastTap = { k: "", t: 0 };
      if (foldTarget) { S.T = foldTarget; foldTarget = null; }
      if (S.drag) S.T = S.drag.T0;
      if (S.pdrag || S.lbl) restoreGraph();
      S.down = false; S.drag = S.turnLive = S.pdrag = S.lbl = null;
      cancelPending();
    }
    render();
    return {
      host: host,
      state: function () { return { items: itemsOut() }; },
      set: function (items) {                                    // replace the student's items (the app's own copy, e.g. what was typed); no onChange
        endInteraction();
        S.items = []; S.names = {}; S.lblOff = {}; setStatus("");
        (items || []).forEach(function (it) {
          if (!it || DRAW.indexOf(it.kind) < 0 || it.kind === "erase" || !Array.isArray(it.pts)) return;
          var pts = it.pts.filter(function (q) { return Array.isArray(q) && isFinite(q[0]) && isFinite(q[1]); }).map(function (q) { return [num(+q[0]), num(+q[1])]; });
          if (pts.length) addItem(it.kind, pts);
        });
        pruneNames();
        hist = [snapshot()]; hi = 0;
        lastSig = JSON.stringify(itemsOut());
        render();
      },
      lock: function (done) { S.locked = !!done; endInteraction(); render(); },
      setPick: function (pid) { S.picked = pid == null ? null : pid; render(); },
      destroy: function () {
        document.removeEventListener("keydown", pageKey); document.removeEventListener("click", outsideClick);
        if (wide.removeEventListener) wide.removeEventListener("change", dockSteps);
        if (ro) ro.disconnect(); else window.removeEventListener("resize", onResize);
        var at = mounted.indexOf(root_); if (at >= 0) mounted.splice(at, 1);
        if (lastActive === root_) lastActive = null;
        host.innerHTML = ""; host.classList.remove("pl-root");
      },
    };
  }

  /* ---- dialog ---- */
  function openModal(opts) {
    opts = opts || {};
    var prev = document.activeElement;
    var ov = h("div", { class: "pl-overlay" }), dlg = h("div", { class: "pl-dialog", role: "dialog", "aria-modal": "true", "aria-label": "Graphing grid" });
    var close = h("button", { type: "button", class: "pl-btn pl-close" }, "Close");
    var body = h("div", { class: "pl-modalbody" });
    dlg.appendChild(close); dlg.appendChild(body); ov.appendChild(dlg); document.body.appendChild(ov);
    mount(body, { presets: opts.presets, preset: opts.preset, headingLevel: 2 });
    function done() {
      document.removeEventListener("keydown", onKey, true);
      ov.remove();
      if (prev && prev.focus) prev.focus();
      if (opts.onClose) opts.onClose();
    }
    function onKey(e) { if (e.key === "Escape") { e.preventDefault(); done(); } }
    document.addEventListener("keydown", onKey, true);
    close.addEventListener("click", done);
    ov.addEventListener("click", function (e) { if (e.target === ov) done(); });
    close.focus();
  }

  root.Plotter = { mount: mount, openModal: openModal, presets: PRESETS, api: 1 };

  /* ---- bookSHelf page-plugin wrapper ---- */
  if (root.BookshelfPlugins) {
    root.BookshelfPlugins.register("plotter", {
      mount: function (_slot, config) {
        config = config || {};
        document.documentElement.classList.add("pl-page-themed");   // follow the page's own light/dark choice, not the OS
        var presets = config.presets && config.presets.length ? config.presets : PRESETS;
        var isOpen = false;
        function open(pid) {
          if (isOpen) return;
          isOpen = true;
          openModal({ presets: presets, preset: pid, onClose: function () { isOpen = false; } });
        }
        var hosts = document.querySelectorAll(".pl-inline");
        for (var i = 0; i < hosts.length; i++) {
          var hs = hosts[i];
          if (hs.getAttribute("data-pl-mounted")) continue;
          hs.setAttribute("data-pl-mounted", "1");
          mount(hs, { presets: presets, headingLevel: 4, preset: hs.getAttribute("data-plotter-preset") || undefined });
        }
        document.addEventListener("click", function (ev) {
          var t = ev.target.closest && ev.target.closest('a[href^="#plotter"], [data-plotter]');
          if (!t) return;
          ev.preventDefault();
          var pid = t.getAttribute("data-plotter-preset");
          if (!pid && t.getAttribute("href")) { var m = t.getAttribute("href").match(/^#plotter(?::(.+))?$/); pid = m && m[1]; }
          open(pid || undefined);
        });
      },
    });
  }
})(typeof self !== "undefined" ? self : this);
