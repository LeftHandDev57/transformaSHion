"""The Plotter's embed API (opt-in options of Plotter.mount), driven in Chromium.

An app that puts the grid inside a question (a textbook Tutor) passes the figure the question gives (`given`), the tools it
allows, rings to choose from (`picks`), turns the paper and settings off, and reads the student's items back through
`onChange` / `state()`. The app grades on its own server, so none of this ever carries an answer.
"""
import functools
import http.server
import os
import threading
from pathlib import Path

import pytest

sync_api = pytest.importorskip("playwright.sync_api")
SRC = Path(__file__).resolve().parent.parent / "src"


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    d = tmp_path_factory.mktemp("embed")
    for f in ("plotter.js", "plotter.css"):
        (d / f).write_text((SRC / f).read_text(encoding="utf-8"), encoding="utf-8")
    (d / "embed.html").write_text(
        '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">'
        '<link rel="stylesheet" href="plotter.css"><style>body{margin:0;padding:8px;background:#faf9f5}'
        'html[data-theme=dark] body{background:#141413}</style></head><body>'
        '<div id="a"></div><div id="b"></div><input id="outside">'
        '<script src="plotter.js"></script><script>'
        "document.documentElement.classList.add('pl-page-themed');"
        "var q=new URLSearchParams(location.search); if(q.get('theme'))document.documentElement.setAttribute('data-theme',q.get('theme'));"
        "window.log=[]; window.picked=[];"
        "window.mk=function(sel,opts){opts=opts||{}; opts.onChange=function(st){window.log.push(st)}; opts.onPick=function(id){window.picked.push(id)};"
        " window.h=window.Plotter.mount(document.querySelector(sel),opts); return true};"
        "</script></body></html>", encoding="utf-8")
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(d))
    handler.log_message = lambda *a, **k: None
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


@pytest.fixture(scope="module")
def browser():
    with sync_api.sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


FIGURE = [
    {"kind": "polygon", "pts": [[1, 2], [4, 2], [1, 6]], "color": "blue"},
    {"kind": "segment", "from": [5, 0], "to": [5, 7], "color": "#a065df"},
    {"kind": "line", "through": [[0, 0], [1, 1]], "color": "teal", "dashed": True},
    {"kind": "point", "at": [1, 2], "label": "A", "color": "blue"},
    {"kind": "text", "at": [5, 7], "text": "Mirror", "color": "purple"},
]
BASE = {"xr": [-1, 11], "yr": [-1, 8], "title": False, "paper": False, "settings": False, "names": False, "pageKeys": False}


def open_embed(browser, site, opts, sel="#a", theme=None, width=900):
    page = browser.new_page(viewport={"width": width, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(site + "/embed.html" + (f"?theme={theme}" if theme else ""))
    page.evaluate("([s, o]) => window.mk(s, o)", [sel, opts])
    page.errors = errors
    return page


def px(page, x, y, sel="#a"):
    svg = page.locator(sel + " svg.pl-svg")
    a = {k: float(svg.get_attribute("data-" + k)) for k in ("u", "m", "xmin", "ymax")}
    vb = svg.evaluate("e => e.viewBox.baseVal.width")
    box = svg.bounding_box()
    k = box["width"] / vb
    return box["x"] + (a["m"] + (x - a["xmin"]) * a["u"]) * k, box["y"] + (a["m"] + (a["ymax"] - y) * a["u"]) * k


def click(page, x, y, sel="#a"):
    page.mouse.click(*px(page, x, y, sel))


def state(page):
    return page.evaluate("() => window.h.state()")


def test_no_new_options_keeps_the_standalone_tool(browser, site):
    page = open_embed(browser, site, {})
    keys = page.locator("#a .pl-bar:not(.pl-pbar) button[data-key]").evaluate_all("bs => bs.filter(b => !b.hidden).map(b => b.dataset.key)")
    assert keys == ["clear", "undo", "redo", "line", "point", "polygon", "erase"]
    assert page.locator("#a .pl-title").count() == 1 and page.locator("#a .pl-keys").count() == 1
    assert page.locator("#a [data-key=paper]").is_visible()
    assert page.evaluate("() => window.Plotter.api") == 1
    assert page.errors == []


def test_the_given_figure_is_drawn_under_the_work_and_is_not_the_students(browser, site):
    page = open_embed(browser, site, dict(BASE, given=FIGURE, tools=["point", "erase"]))
    assert page.locator("#a .pl-given .pl-g-polygon").count() == 1
    assert page.locator("#a .pl-given .pl-g-segment").count() == 1
    assert page.locator("#a .pl-given .pl-g-line.pl-dashed").count() == 1
    assert page.locator("#a .pl-given .pl-g-point").count() == 1
    labels = page.locator("#a .pl-given-labels text").evaluate_all("ts => ts.map(t => t.textContent)")
    assert labels == ["A", "Mirror"]
    # the text at the top edge stays inside the grid
    svg_box = page.locator("#a svg.pl-svg").bounding_box()
    mirror = page.locator("#a .pl-given-labels text", has_text="Mirror").bounding_box()
    assert mirror["y"] >= svg_box["y"] and mirror["x"] + mirror["width"] <= svg_box["x"] + svg_box["width"]
    assert state(page) == {"items": []}
    # the eraser on the given triangle and its corner erases nothing; a dot on its corner is the student's
    page.locator("#a [data-key=erase]").click()
    click(page, 1, 2); click(page, 2.5, 2)
    assert page.locator("#a .pl-given .pl-g-polygon").count() == 1
    page.locator("#a [data-key=point]").click()
    click(page, 1, 2)
    assert state(page) == {"items": [{"kind": "point", "pts": [[1, 2]]}]}
    assert page.errors == []


def test_tools_limit_the_toolbar_and_limits_keep_one(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point"], limits={"point": 1}))
    shown = page.locator("#a .pl-bar:not(.pl-pbar) button[data-key]").evaluate_all("bs => bs.filter(b => !b.hidden).map(b => b.dataset.key)")
    assert shown == ["clear", "undo", "redo", "point"]
    for p in ([2, 3], [6, 1], [9, 6]):
        click(page, *p)
    assert state(page) == {"items": [{"kind": "point", "pts": [[9, 6]]}]}
    page2 = open_embed(browser, site, dict(BASE, tools=["line"], limits={"line": 1}))
    for p in ([0, 1], [2, 5], [5, 0], [5, 7]):
        click(page2, *p)
    assert state(page2) == {"items": [{"kind": "line", "pts": [[5, 0], [5, 7]]}]}
    page3 = open_embed(browser, site, dict(BASE, tools=[]))
    assert page3.locator("#a .pl-bar:not(.pl-pbar) button[data-key]").evaluate_all("bs => bs.filter(b => !b.hidden).length") == 0


def test_paper_settings_title_and_names_can_be_turned_off(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point"]), width=1400)
    assert page.locator("#a .pl-title").count() == 0 and page.locator("#a .pl-keys").count() == 0
    assert not page.locator("#a [data-key=paper]").is_visible()
    assert not page.locator("#a .pl-cfg").is_visible() and not page.locator("#a [data-key=settings]").is_visible()
    assert not page.locator("#a .pl-movesbox").is_visible()
    click(page, 3, 3)
    assert page.locator("#a .pl-plbl").count() == 0                 # names: false
    # the grid takes the width: nothing reserved for the side panels on a wide screen
    holder = page.locator("#a .pl-svgholder").bounding_box(); main = page.locator("#a .pl-main").bounding_box()
    assert holder["width"] > main["width"] * 0.9


def test_on_change_fires_for_every_change_and_not_for_set(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point", "line", "polygon", "erase"]))
    page.locator("#a [data-key=point]").click()
    click(page, 2, 3)
    assert page.evaluate("() => window.log.length") == 1
    page.mouse.move(*px(page, 2, 3)); page.mouse.down(); page.mouse.move(*px(page, 6, 3), steps=6); page.mouse.up()   # drag the dot
    assert page.evaluate("() => window.log.at(-1)") == {"items": [{"kind": "point", "pts": [[6, 3]]}]}
    page.locator("#a [data-key=polygon]").click()
    for p in ([1, 1], [4, 1], [1, 5], [1, 1]):
        click(page, *p)
    assert page.evaluate("() => window.log.at(-1).items.map(i => i.kind)") == ["point", "polygon"]
    page.locator("#a [data-key=erase]").click()
    click(page, 6, 3)
    assert page.evaluate("() => window.log.at(-1).items.map(i => i.kind)") == ["polygon"]
    page.locator("#a [data-key=clear]").click()
    assert page.evaluate("() => window.log.at(-1)") == {"items": []}
    n = page.evaluate("() => window.log.length")
    page.evaluate("() => window.h.set([{kind: 'point', pts: [[0.1 + 0.2, 4]]}, {kind: 'line', pts: [[0, 0], [1, 2]]}])")
    assert page.evaluate("() => window.log.length") == n           # set() is the app's own change: no echo
    assert state(page) == {"items": [{"kind": "point", "pts": [[0.3, 4]]}, {"kind": "line", "pts": [[0, 0], [1, 2]]}]}


def test_history_respects_limits_given_lock_and_host_replacement(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point", "line"], limits={"point": 1}, given=FIGURE))
    undo = page.locator("#a [data-key=undo]")
    redo = page.locator("#a [data-key=redo]")
    click(page, 1, 2)
    first = state(page)
    click(page, 6, 4)
    second = state(page)
    undo.click()
    assert state(page) == first and undo.is_enabled() and redo.is_enabled()
    page.evaluate("h.lock(true)")
    assert undo.is_disabled() and redo.is_disabled()
    page.locator("#a svg.pl-svg").focus()
    page.keyboard.press("Control+z"); page.keyboard.press("Control+y")
    assert state(page) == first and page.evaluate("log") == [first, second, first]
    page.evaluate("h.lock(false)")
    redo.click()
    assert state(page) == second
    page.keyboard.press("Control+z")
    assert state(page) == first and page.locator(".pl-given .pl-g").count() == 4
    page.keyboard.press("l"); click(page, 2, 4)                       # unfinished line, and a redo branch
    assert page.locator(".pl-pend").count() == 1
    replacement = {"items": [{"kind": "point", "pts": [[4, 2]]}]}
    page.evaluate("st => h.set(st.items)", replacement)
    assert not page.locator(".pl-pend").count() and undo.is_disabled() and redo.is_disabled()
    assert state(page) == replacement and page.evaluate("log") == [first, second, first, second, first]
    page.locator("#a [data-key=clear]").click()
    page.keyboard.press("Control+z"); page.keyboard.press("Control+z")
    assert state(page) == replacement and undo.is_disabled()
    page.keyboard.press("Control+Shift+z")
    assert page.evaluate("log.slice(5)") == [{"items": []}, replacement, {"items": []}]
    assert page.locator(".pl-given .pl-g-polygon").count() == 1 and page.errors == []
    page.close()


def test_undo_first_draft_keeps_keyboard_focus_in_embed(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["line", "point"]))
    page.locator("#a .pl-svg").focus()
    for key in ("Enter", "Tab", "Tab", "Space"):  # first anchor, Clear All, Undo, cancel
        page.keyboard.press(key)
    assert not page.locator(".pl-pend").count() and page.locator("[data-key=undo]").is_disabled()
    page.keyboard.press("d")
    assert page.locator("[data-key=point]").get_attribute("aria-pressed") == "true"
    assert page.evaluate("log") == [] and page.errors == []
    page.close()


def test_lock_cancels_dot_and_label_drags_without_losing_redo(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point"], names=True))
    click(page, 2, 3)
    first = state(page)
    click(page, 8, 6)
    both = state(page)
    page.keyboard.press("Control+z")
    label = page.locator(".pl-plbl")
    box = label.bounding_box()
    page.mouse.move(*px(page, 2, 3)); page.mouse.down()
    page.mouse.move(*px(page, 4, 3))
    preview = state(page)
    assert preview != first
    page.evaluate("h.lock(true)"); page.mouse.up()
    assert state(page) == first and page.evaluate("log") == [first, both, first, preview, first]
    page.evaluate("h.lock(false)")
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down(); page.mouse.move(box["x"] + 50, box["y"] + 30)
    assert label.bounding_box() != box
    page.evaluate("h.lock(true)"); page.mouse.up()
    page.evaluate("h.lock(false)")
    assert label.bounding_box() == box and page.evaluate("log.length") == 5
    page.locator("[data-key=redo]").click()
    assert state(page) == both and page.errors == []
    page.close()


def test_set_during_a_drag_or_rename_cannot_restore_previous_work(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point"], names=True))
    click(page, 2, 3)
    page.mouse.move(*px(page, 2, 3)); page.mouse.down()
    page.mouse.move(*px(page, 3, 4), steps=4)
    count = page.evaluate("log.length")
    page.evaluate("h.set([{kind:'point', pts:[[6,5]]}])")
    page.mouse.move(*px(page, 8, 5)); page.mouse.up()
    assert state(page) == {"items": [{"kind": "point", "pts": [[6, 5]]}]}
    page.locator(".pl-plbl").dblclick()
    page.locator(".pl-lblinput").fill("old")
    page.evaluate("h.set(h.state().items)")
    assert page.locator(".pl-lblinput").count() == 0 and page.locator(".pl-plbl").text_content() == "A"
    assert page.locator("[data-key=undo]").is_disabled() and page.locator("[data-key=redo]").is_disabled()
    assert page.evaluate("log.length") == count and page.errors == []
    page.close()


def test_two_mounts_keep_separate_keyboard_histories_and_callbacks(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point"]))
    page.evaluate("""opts => {
        window.otherLog = [];
        window.other = Plotter.mount(document.querySelector('#b'), {
            ...opts, onChange: st => otherLog.push(st)
        });
    }""", dict(BASE, tools=["point"], pageKeys=True))
    a, b = page.locator("#a .pl-svg"), page.locator("#b .pl-svg")
    a.focus(); page.keyboard.press("Enter")
    b.focus(); page.keyboard.press("ArrowRight"); page.keyboard.press("Enter")
    left, right = state(page), page.evaluate("other.state()")
    assert left != right
    page.locator("#a [data-key=undo]").click()
    page.keyboard.press("Control+y")                                   # still in #a, even after disabling Undo
    assert page.evaluate("log") == [left, {"items": []}, left]
    assert page.evaluate("otherLog") == [right]
    page.locator("#outside").focus()
    page.keyboard.type("native"); page.keyboard.press("Control+z")
    assert page.locator("#outside").input_value() == "" and page.evaluate("other.state()") == right
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("Control+z")                                   # only #b takes page-wide keys
    assert state(page) == left and page.evaluate("other.state()") == {"items": []}
    page.evaluate("h.set([])")
    b.focus(); page.keyboard.press("Control+Shift+z")
    assert page.evaluate("otherLog") == [right, {"items": []}, right]
    assert page.evaluate("log.length") == 3 and page.errors == []
    page.close()


def test_snap_and_exact_numbers(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point"], snap=0.5))
    click(page, 2.5, 3.5)
    click(page, 7, 0.5)
    assert state(page) == {"items": [{"kind": "point", "pts": [[2.5, 3.5]]}, {"kind": "point", "pts": [[7, 0.5]]}]}


def test_picks_by_click_and_by_keyboard(browser, site):
    picks = [{"id": "p", "at": [2, 7], "label": "At 2 minutes"}, {"id": "q", "at": [5, 4], "label": "At 5 minutes"}]
    page = open_embed(browser, site, dict(BASE, tools=[], picks=picks))
    assert page.locator("#a .pl-pick").count() == 2
    x, y = px(page, 5, 4)
    page.mouse.click(x + 5, y - 4)
    assert page.evaluate("() => window.picked") == ["q"]
    assert page.locator("#a .pl-pick.pl-picked").get_attribute("data-id") == "q"
    page.evaluate("() => window.h.setPick('p')")
    assert page.locator("#a .pl-pick.pl-picked").get_attribute("data-id") == "p"
    assert page.evaluate("() => window.picked") == ["q"]           # setPick does not call onPick
    # keyboard: focus the grid, walk the cursor from the origin to (2, 7), Enter
    page.locator("#a svg.pl-svg").focus()
    for _ in range(2): page.keyboard.press("ArrowRight")
    for _ in range(7): page.keyboard.press("ArrowUp")
    page.keyboard.press("Enter")
    assert page.evaluate("() => window.picked") == ["q", "p"]
    assert "Rings mark the choices" in page.locator("#a svg.pl-svg").get_attribute("aria-label")


def test_keyboard_places_a_point(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point"]))
    page.locator("#a svg.pl-svg").focus()                             # focus from script counts as keyboard focus, like Tab
    for _ in range(3): page.keyboard.press("ArrowRight")
    for _ in range(4): page.keyboard.press("ArrowUp")
    page.keyboard.press("Enter")
    assert state(page) == {"items": [{"kind": "point", "pts": [[3, 4]]}]}


def test_lock_blocks_pointer_and_keyboard(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point", "line"]))
    page.evaluate("() => window.h.lock(true)")
    click(page, 3, 3)
    page.locator("#a svg.pl-svg").focus(); page.keyboard.press("l")
    assert state(page) == {"items": []}
    assert page.locator("#a [data-key=point]").get_attribute("aria-pressed") == "true"
    page.evaluate("() => window.h.lock(false)")
    click(page, 3, 3)
    assert state(page) == {"items": [{"kind": "point", "pts": [[3, 3]]}]}


def test_page_keys_go_only_to_the_standalone_grid(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point", "line"]))
    page.evaluate("() => { window.s = window.Plotter.mount(document.querySelector('#b'), {}); }")   # a standalone grid on the same page
    page.locator("#b [data-key=point]").click()
    page.evaluate("() => document.activeElement.blur()")
    page.keyboard.press("l")                                           # nothing focused: the page-wide key goes to the standalone grid
    assert page.locator("#b [data-key=line]").get_attribute("aria-pressed") == "true"
    assert page.locator("#a [data-key=point]").get_attribute("aria-pressed") == "true"
    page.locator("#a [data-key=point]").click()                        # touching the embedded grid does not make it the page's target
    page.evaluate("() => document.activeElement.blur()")
    page.locator("#b [data-key=point]").click(); page.evaluate("() => document.activeElement.blur()")
    page.locator("#a svg.pl-svg").click(position={"x": 5, "y": 5}); page.evaluate("() => document.activeElement.blur()")
    page.keyboard.press("l")
    assert page.locator("#b [data-key=line]").get_attribute("aria-pressed") == "true"
    assert page.locator("#a [data-key=point]").get_attribute("aria-pressed") == "true"
    page.locator("#a [data-key=point]").focus(); page.keyboard.press("l")   # focus inside the embedded grid: its own keys work
    assert page.locator("#a [data-key=line]").get_attribute("aria-pressed") == "true"


def test_destroy_removes_everything(browser, site):
    page = open_embed(browser, site, {})                               # a standalone grid: the one with document-level listeners
    page.evaluate("() => window.h.destroy()")
    assert page.locator("#a *").count() == 0
    page.keyboard.press("l"); page.mouse.click(5, 5)
    assert page.errors == []


def test_loading_the_script_twice_is_a_no_op(browser, site):
    page = open_embed(browser, site, {})
    page.evaluate("() => { window.first = window.Plotter; }")
    page.add_script_tag(url=site + "/plotter.js")
    assert page.evaluate("() => window.Plotter === window.first")
    assert page.errors == []


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_given_figure_and_picks_are_legible_in_both_themes(browser, site, theme, tmp_path):
    picks = [{"id": "p", "at": [8, 2], "label": "x"}]
    page = open_embed(browser, site, dict(BASE, given=FIGURE, picks=picks, tools=["point"]), theme=theme)
    bg = page.locator("#a.pl-root").evaluate("e => getComputedStyle(e).backgroundColor")
    for sel in ("#a .pl-g-polygon", "#a .pl-glbl"):
        col = page.locator(sel).first.evaluate("e => getComputedStyle(e)." + ("stroke" if "polygon" in sel else "fill"))
        assert col != bg and col not in ("none", "")
    if os.environ.get("TP_SHOTS"):
        page.locator("#a").screenshot(path=Path(os.environ["TP_SHOTS"]) / f"embed_{theme}.png")


def test_two_separate_copies_on_one_page_do_not_share_ids(browser, site):
    """A page plugin's older copy and an app's copy each count grids from 1: the ids (clip paths) must still be unique."""
    page = open_embed(browser, site, {})
    page.evaluate("() => { delete window.Plotter; }")
    page.add_script_tag(url=site + "/plotter.js")                     # a second, separate copy with its own counter
    page.evaluate("() => window.Plotter.mount(document.querySelector('#b'), {})")
    ids = page.locator("clipPath").evaluate_all("cs => cs.map(c => c.id)")
    assert len(ids) == 2 and len(set(ids)) == 2


def test_the_toolbar_is_one_row_under_an_embedded_grid_on_a_wide_screen(browser, site):
    """A wide viewport with a narrow host (a side pane): no side-panel margins squeeze the toolbar into a column."""
    page = open_embed(browser, site, dict(BASE, tools=["point", "erase"]), width=1440)
    page.evaluate("() => { document.querySelector('#a').style.width = '560px'; }")
    tops = page.locator("#a .pl-bar:not(.pl-pbar) button:not([hidden])").evaluate_all("bs => bs.map(b => Math.round(b.getBoundingClientRect().top))")
    assert len(tops) == 5 and len(set(tops)) == 1, tops
    clear = page.locator("#a [data-key=clear]").bounding_box()
    assert clear["height"] < 50                                      # "Clear All" on one line


def test_compact_keeps_the_paper_tools_under_the_grid_in_a_narrow_pane_on_a_wide_screen(browser, site):
    page = open_embed(browser, site, dict(BASE, tools=["point", "erase"], paper=True, compact=True), width=1440)
    page.evaluate("() => { document.querySelector('#a').style.width = '560px'; }")
    page.locator("#a [data-key=paper]").click()
    svg = page.locator("#a svg.pl-svg").bounding_box()
    mark = page.locator("#a [data-key=mark]").bounding_box()
    assert mark["y"] > svg["y"] + svg["height"] - 1, "the paper tools sit under the grid"
    assert svg["width"] > 500, "no side columns take the grid's width"
    # the paper works: mark a corner, slide it, mark the image on the grid, and the student's items include it
    page.locator("#a [data-key=mark]").click()
    click(page, 2, 3)
    page.locator("#a [data-key=slide]").click()
    page.locator("#a svg.pl-svg").focus()
    page.keyboard.press("Shift+ArrowRight"); page.keyboard.press("Shift+ArrowRight")
    page.locator("#a [data-key=togrid]").click()
    assert state(page) == {"items": [{"kind": "point", "pts": [[4, 3]]}]}
    assert page.locator("#a .pl-plbl").count() == 0                    # names: false applies to images, too
    page.keyboard.press("Control+z"); page.keyboard.press("Control+z")
    assert page.evaluate("log") == [{"items": [{"kind": "point", "pts": [[4, 3]]}]}, {"items": []}]
    assert page.locator("#a .pl-mark").get_attribute("data-x") == "3"
    page.evaluate("h.set([])")                                         # even the same graph starts a new history
    assert page.locator("#a [data-key=undo]").is_disabled() and page.locator("#a [data-key=redo]").is_disabled()
    assert page.locator("#a .pl-mark").get_attribute("data-x") == "3" and page.evaluate("log.length") == 2


def test_given_labels_stay_inside_the_drawing(browser, site):
    """A label goes right of its point if it fits, else left; the text at the right edge flips inward."""
    page = open_embed(browser, site, dict(BASE, xr=[-4, 4], yr=[-6, 6], given=[
        {"kind": "point", "at": [3, 1], "label": "Dunmore: 10 F"}, {"kind": "point", "at": [-3, -1], "label": "Alder"},
        {"kind": "text", "at": [4, 5], "text": "Edge label"}]))
    svg = page.locator("#a svg.pl-svg").bounding_box()
    for t in page.locator("#a .pl-given-labels text").all():
        b = t.bounding_box()
        assert b["x"] >= svg["x"] - 1 and b["x"] + b["width"] <= svg["x"] + svg["width"] + 1, t.text_content()


def test_given_labels_placed_while_hidden_stay_inside_once_shown(browser, site):
    """A grid mounted out of layout (a closed panel, a phone's not-yet-shown step) measures its labels as 0 px wide.
    The width is then estimated from the text, so a long label near the right edge still flips left of its point."""
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.goto(site + "/embed.html")
    page.evaluate("document.querySelector('#a').style.display = 'none'")
    page.evaluate("([s, o]) => window.mk(s, o)", ["#a", dict(BASE, xr=[-4, 4], yr=[-6, 6], given=[
        {"kind": "point", "at": [3, 1], "label": "Figure 4"}, {"kind": "text", "at": [4, 5], "text": "Edge label"}])])
    page.evaluate("document.querySelector('#a').style.display = ''")
    page.wait_for_timeout(200)   # the ResizeObserver re-places the estimated labels with measured widths
    svg = page.locator("#a svg.pl-svg").bounding_box()
    for t in page.locator("#a .pl-given-labels text").all():
        b = t.bounding_box()
        assert b["x"] >= svg["x"] - 1 and b["x"] + b["width"] <= svg["x"] + svg["width"] + 1, t.text_content()
    # once measured, every label sits where a grid mounted in view puts it (the estimate alone sent labels that fit on the right to the left)
    opts = dict(BASE, xr=[-1, 5], yr=[-1, 19], given=[{"kind": "point", "at": [x, 3 * x + 5], "label": f"Figure {x}"} for x in range(5)])
    where = "() => [...document.querySelectorAll('#a .pl-given-labels text')].map(t => [t.textContent, t.getAttribute('x'), t.getAttribute('text-anchor')])"
    page.evaluate("o => { window.h.destroy(); window.mk('#a', o); }", opts)
    shown = page.evaluate(where)
    page.evaluate("o => { window.h.destroy(); document.querySelector('#a').style.display = 'none'; window.mk('#a', o); }", opts)
    page.evaluate("document.querySelector('#a').style.display = ''")
    page.wait_for_timeout(200)
    assert page.evaluate(where) == shown


@pytest.mark.parametrize("xr,yr", [([12, 25], [-24, -13]), ([-25, -12], [13, 24]), ([-25, -12], [-24, -13])])
def test_tick_numbers_do_not_overlap_when_the_origin_is_off_the_grid(browser, site, xr, yr):
    page = open_embed(browser, site, dict(BASE, xr=xr, yr=yr, tools=[]))
    boxes = page.locator("#a .pl-gridg text").evaluate_all("ts => ts.map(t => { const b = t.getBBox(); return [b.x, b.y, b.width, b.height, t.textContent]; })")
    hits = [(a[4], b[4]) for i, a in enumerate(boxes) for b in boxes[i + 1:]
            if a[0] < b[0] + b[2] and b[0] < a[0] + a[2] and a[1] < b[1] + b[3] and b[1] < a[1] + a[3]]
    assert hits == [], hits


HISTOGRAM = dict(BASE, xr=[58, 66], yr=[0, 0.4], tools=[], scales={
    "x": {"step": 2, "minorStep": False}, "y": {"step": 0.05, "minorStep": False},
}, given=[
    {"kind": "polygon", "pts": [[x, 0], [x, freq], [x + 2, freq], [x + 2, 0]]}
    for x, freq in zip([58, 60, 62, 64], [0.15, 0.35, 0.3, 0.2])
])
BOX_PLOT = dict(BASE, xr=[0, 500], yr=[-1, 1], tools=[], scales={
    "x": {"step": 50, "minorStep": 25}, "y": {"step": 1, "minorStep": False},
}, given=[
    {"kind": "polygon", "pts": [[125, -0.4], [125, 0.4], [350, 0.4], [350, -0.4]]},
    *[{"kind": "segment", "from": start, "to": end, "color": "blue"} for start, end in [
        ([30, 0], [125, 0]), ([350, 0], [465, 0]), ([30, -0.2], [30, 0.2]),
        ([465, -0.2], [465, 0.2]), ([280, -0.4], [280, 0.4]),
    ]],
])
BOX_PLOT_WITHOUT_Y_LABELS = dict(BOX_PLOT, scales={
    **BOX_PLOT["scales"], "y": {**BOX_PLOT["scales"]["y"], "labels": False},
})


def assert_tick_layout(page):
    svg = page.locator("#a svg.pl-svg").bounding_box()
    labels = page.locator("#a .pl-tick").all()
    boxes = [(t.text_content(), t.bounding_box()) for t in labels]
    assert boxes
    for i, (name, a) in enumerate(boxes):
        assert svg["x"] <= a["x"] < a["x"] + a["width"] <= svg["x"] + svg["width"], name
        assert svg["y"] <= a["y"] < a["y"] + a["height"] <= svg["y"] + svg["height"], name
        for other, b in boxes[i + 1:]:
            assert (a["x"] + a["width"] <= b["x"] or b["x"] + b["width"] <= a["x"]
                    or a["y"] + a["height"] <= b["y"] or b["y"] + b["height"] <= a["y"]), (name, other)


@pytest.mark.parametrize("theme", ["light", "dark"])
@pytest.mark.parametrize("width", [390, 900])
@pytest.mark.parametrize("figure,opts,x_labels,y_labels,major_count,minor_count", [
    ("histogram", HISTOGRAM, ["58", "60", "62", "64", "66"], [f"{i / 20:.2f}" for i in range(9)], 14, 0),
    ("box-plot", BOX_PLOT, [str(i) for i in range(0, 501, 50)], ["-1", "0", "1"], 14, 10),
    ("box-plot-no-y-labels", BOX_PLOT_WITHOUT_Y_LABELS, [str(i) for i in range(0, 501, 50)], [], 14, 10),
])
def test_scaled_display_graph(browser, site, theme, width, figure, opts, x_labels, y_labels, major_count, minor_count):
    page = open_embed(browser, site, opts, theme=theme, width=width)
    assert page.locator('#a .pl-tick[text-anchor="middle"]').all_text_contents() == x_labels
    assert page.locator('#a .pl-tick[text-anchor="end"]').all_text_contents() == y_labels
    assert page.locator("#a .pl-grid:not(.pl-minor)").count() == major_count
    assert page.locator("#a .pl-grid.pl-minor").count() == minor_count
    assert page.locator("#a .pl-given .pl-g").count() == len(opts["given"])
    # Measure the SVG geometry without the theme's stroke width.
    size = "e => { const {width, height} = e.getBBox(); return [width, height]; }"
    frame_w, frame_h = page.locator("#a .pl-frame").evaluate(size)
    shape_w, shape_h = page.locator("#a .pl-given polygon").first.evaluate(size)
    expected = (0.25, 0.375) if figure == "histogram" else (0.45, 0.4)
    assert (shape_w / frame_w, shape_h / frame_h) == pytest.approx(expected)
    assert state(page) == {"items": []}
    assert_tick_layout(page)
    assert page.errors == []
    if width == 390 and os.environ.get("TP_SHOTS"):
        page.locator("#a").screenshot(path=Path(os.environ["TP_SHOTS"]) / f"{figure}-390-{theme}.png")
    page.close()


def test_scaled_grid_caps_dense_steps(browser, site):
    page = open_embed(browser, site, dict(BASE, xr=[0, 500], yr=[-0.3, 0.3], tools=[], scales={
        "x": {"step": 0.001, "minorStep": 0.0001}, "y": {"step": 0.1},
    }), width=390)
    labels = page.locator("#a .pl-tick").all_text_contents()
    assert labels[-7:] == ["-0.3", "-0.2", "-0.1", "0.0", "0.1", "0.2", "0.3"]
    assert len(labels) <= 11 + 7
    assert page.locator("#a .pl-grid.pl-minor").count() <= 41
    assert_tick_layout(page)
    assert page.errors == []



def test_opt_in_settings_accept_decimal_and_wide_ranges(browser, site):
    page = open_embed(browser, site, dict(BASE, settings=True, scales={}), width=1400)
    svg = page.locator("#a svg.pl-svg")
    for key, value in {"x0": "0", "x1": "500", "y0": "-0.05", "y1": "0.4"}.items():
        page.locator(f"#a [data-cfg={key}]").fill(value)
    page.locator("#a [data-key=setgrid]").click()
    assert [svg.get_attribute(f"data-{key}") for key in ["xmin", "xmax", "ymin", "ymax"]] == ["0", "500", "-0.05", "0.4"]
    assert_tick_layout(page)
    page.locator("#a [data-key=resetgrid]").click()
    assert svg.get_attribute("data-xmin") == str(BASE["xr"][0])
    assert svg.get_attribute("data-ymax") == str(BASE["yr"][1])
    assert page.errors == []
    page.close()
