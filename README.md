# transformaSHion: Tracing Paper

A coordinate-grid tool for slides, turns and flips. Lay a sheet of tracing paper over a grid, mark points on it,
then slide it, turn it about a center you pick, or flip it over a mirror line you pick. The tool shows where every
mark went. It never names the single move that connects two figures: working that out is the student's job.

No dependencies, no build step to use it. Open `index.html`, or `dist/tracing-paper.html` (one self-contained file).

## What a student can do

- **Lay the paper down**, then **trace the figure** (or mark points by clicking the grid).
- **Slide:** drag the paper, press an arrow key on the grid, or type how far.
- **Turn:** pick a center (click, or type it), set an angle, turn counterclockwise or clockwise.
- **Flip:** pick a mirror (x-axis, y-axis, y = x, `x =` a number, `y =` a number, any two clicked points, or one of the
  setup's own mirrors) and flip the paper. A flipped paper is drawn face down, hatched.
- See a table of every mark (where it was marked, where it is now, how far it moved) and the list of moves so far.
  Undo, or put the paper back.
- **Check a prediction** (when a setup has checks): type the points you expect, get "Matches" or "Does not match yet".
  It never shows the answer.

Works with a mouse, touch and keyboard, in light and dark themes, and respects reduced motion (moves land instantly).

## Use it in your own page

```html
<link rel="stylesheet" href="dist/tracing-paper.css">
<div id="app"></div>
<script src="dist/tracing-paper.js"></script>
<script>
  TracingPaper.mount(document.getElementById("app"), { presets: [ /* see below */ ], preset: "id-to-start-on" });
  // or, as a dialog:  TracingPaper.openModal({ presets: [...], preset: "id", onClose: function () {} });
</script>
```

`mount` returns `{ setPreset(idOrIndex), state(), destroy() }`.

### A setup is plain data

```js
{ id: "parallel", title: "Two flips, parallel mirrors", note: "Shown under the title.",
  xr: [-3, 11], yr: [0, 7],                                   // the grid's x and y range (integers)
  shapes: [{ name: "triangle", pts: [[-1, 1], [-1, 4], [1, 1]], role: "pre", closed: true }],   // role "ref" = dashed outline only
  guides: [{ type: "v", a: 2 }, { type: "v", a: 6 }],         // mirror buttons and faint lines; also "h" (b), "diag", "line" (p, q)
  center: [4, 2],                                             // optional starting center
  checks: [{ label: "After x = 2, then x = 6", answer: [[7, 1], [7, 4], [9, 1]] }] }   // optional; the Check box appears when present
```

`src/presets.js` has seven worked setups (from a high-school geometry unit on rigid motions).

## The plotter: a plain graphing grid (newer style)

`src/plotter.js` and `src/plotter.css` are the same idea laid out like a MyOpenMath graphing question. The grid starts
empty and nothing is pre-drawn: the student plots every figure.

- **Draw:** Line, Dot, Polygon and Eraser, plus Clear All. Clicks snap to grid points.
- **Undo and Redo** beside Clear All step through drawing and paper changes in order. Undo cancels an unfinished
  line, polygon or mirror first. Each completed shape, drag, rename, erasure, Clear All or image copied from the
  paper takes one step. Stepping through a paper move brings the sheet back into view. Use Ctrl+Z to undo and
  Ctrl+Y or Ctrl+Shift+Z to redo (on Mac, Cmd+Z and Cmd+Shift+Z).
- **Paper** (the sheet-with-a-dog-ear button): turn it on, then mark points on it (click a grid crossing or a corner; click a polygon's edge to copy the
  whole polygon), and slide, turn or flip the paper. The paper's table and the list of moves stay under the grid.
- **Mark image on grid:** after moving the paper, copies where its marks are now onto the grid as polygons and dots.
- **Grid size** (the gear button, Settings): sets the x and y range (whole numbers, 2 to 60 units each); Reset grid restores the setup's own.
- **Check** (only on a setup that has a hidden `target`): compares the paper's marked points to the target and says only
  "Matches." or "Does not match." The target is never in the page.

```html
<link rel="stylesheet" href="dist/plotter.css">
<div id="app"></div>
<script src="dist/plotter.js"></script>
<script>Plotter.mount(document.getElementById("app"), { presets: Plotter.presets, preset: "parallel" });</script>
```

### Embedding the plotter in a question

Every option below is opt-in; without them the tool is the standalone one. The embedding app grades on its own side, so no
option ever carries an answer.

```js
var h = Plotter.mount(el, {
  xr: [-1, 11], yr: [-1, 8], snap: 1,              // whole-number ranges; the click and keyboard step
  given: [                                         // the question's figure, under the student's work, never erasable, not in state()
    { kind: "polygon", pts: [[1, 2], [4, 2], [1, 6]], color: "blue" },
    { kind: "segment", from: [5, 0], to: [5, 7], color: "#a065df", dashed: true },
    { kind: "line", through: [[0, 0], [1, 1]], color: "teal" },
    { kind: "point", at: [1, 2], label: "A" }, { kind: "text", at: [5, 7], text: "Mirror" } ],
  tools: ["point"], limits: { point: 1 },          // which draw tools show (first is active); keep only the newest N of a kind
  picks: [{ id: "a", at: [2, 7], label: "At 2 minutes" }],   // rings to choose from: a click, or the cursor + Enter, calls onPick(id)
  paper: false, settings: false, title: false, names: false,  // hide the paper, the grid-size menu, the heading, the A/B/C names
  pageKeys: false,                                 // never take the page-wide shortcuts (another grid on the page keeps them)
  onChange: function (st) { /* st.items: the student's {kind, pts} in creation order */ },
  onPick: function (id) {},
});
h.state(); h.set(items); h.lock(true); h.setPick("a"); h.destroy();   // Plotter.api === 1; loading plotter.js twice is a no-op
```

Each grid keeps its own history. Undo and Redo call `onChange` only when the student's items change.
`h.set(items)` silently replaces those items and starts a fresh history with the current paper.
`h.lock(true)` blocks Undo and Redo until the grid is unlocked.

Pass `scales` to use independent x and y scales with decimal bounds or spans above 60 units. The ranges still go in
`xr` and `yr` as increasing pairs of finite numbers. For a display-only relative-frequency histogram, use:

```js
Plotter.mount(el, {
  xr: [58, 66], yr: [0, 0.4],
  scales: { x: { step: 2, minorStep: false }, y: { step: 0.05, minorStep: false } },
  tools: [], paper: false, settings: false, title: false, pageKeys: false,
  given: [{ kind: "polygon", pts: [[58, 0], [58, 0.15], [60, 0.15], [60, 0]] }],
});
```

Each axis takes a positive numeric `step`. Ticks are multiples of that step, and labels use its decimal precision
(for example, `0.10` for a step of `0.05`). An omitted axis or step uses automatic spacing. Each axis shows at most
11 major ticks. The Plotter uses a multiple of the requested step when needed and skips horizontal labels that
would overlap. Set `minorStep` to a positive number for lighter unlabeled grid lines or to `false` to hide them
(the default). For a view of `[0, 500]`, `{ step: 50, minorStep: 25 }` labels every 50 units and adds an unlabeled
line halfway between. Set `labels: false` on either axis to hide its tick labels while keeping its ticks, axis line,
and grid lines. For a horizontal box plot, use `scales: { y: { labels: false } }`. `snap` still controls the click
and keyboard step. With `settings` enabled, Reset grid restores the initial ranges supplied at mount.

Presets (`Plotter.presets`): `blank`, `triangle-mirror`, `parallel`, `kite`, `turn`. A preset is plain data:
`{ id, title, xr, yr, note, target }` (`target` optional). On a bookSHelf page, `<div class="pl-inline"
data-plotter-preset="parallel">` builds the grid in place and `[label](#plotter:parallel)` opens it in a dialog.
`dist/plotter.html` is one self-contained file; `dist/bookshelf/plotter.*` is the plugin-loader pair. Tests:
`tests/test_plotter.py` (drives Chromium). The tracing paper above is kept for its setups, which carry their own
shapes, mirrors and checks.

## Motion studies

`motion/` holds three standalone animated SVGs of the wordmark. In each, the SH slides out, turns, flips,
and settles back into the name. Open `motion/index.html` for the preview sheet. Every file is
self-contained, follows light and dark (except the dark diagram), and shows the still wordmark under
`prefers-reduced-motion`. The plotter page uses a compact inline version as its header: it plays once
on load, then loops while hovered.

## Files

| | |
|---|---|
| `src/tracing-paper.js` | the tool (math, drawing, controls) |
| `src/tracing-paper.css` | styles; light, dark, and `[data-theme="dark"]` |
| `src/presets.js` | example setups |
| `src/plotter.js`, `src/plotter.css` | the plotter (self-contained: presets, mount, plugin wrapper) |
| `src/bookshelf-plugin.js` | wrapper for the bookSHelf page-plugin loader (not needed elsewhere) |
| `motion/` | three standalone animated wordmarks and their preview sheet |
| `build.py` | writes `dist/` |
| `tests/test_tracing_paper.py` | drives the real UI in Chromium and checks every readout |

## Build and test

```
python3 build.py
pip install pytest playwright && playwright install chromium
python3 -m pytest tests -q
```

The tests check the matrix math and the interface against worked answers (two parallel flips make a slide of twice the
gap; flipping over the x-axis then y = x is a quarter turn counterclockwise, and the reverse order is clockwise; a quarter
turn about a center that is not the origin; the kite). Set `TP_SHOTS=/some/dir` to also write screenshots.

## License

MIT. See `LICENSE`.
