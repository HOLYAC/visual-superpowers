---
name: visual-proof
description: Use before saying a web page or UI change is done, fixed, polished or "looks right", and whenever you are asked to check, review or compare how a page renders. Measures in a real browser what a visitor would run into (text drawn over text, controls that jump after a click, a browser bar painted another colour than the page, a page wider than the phone, broken images, console errors, failed requests, WCAG 2.2 A/AA through axe-core), keeps screenshots and numbers as evidence, and compares before with after. Taste is counted, never scored.
---

# Visual proof

A claim about a page is proven when a browser measured it, after the last change, with the numbers kept.
Not when the code reads right, and not when one screenshot looked fine to you.

The tool is `scripts/vproof.mjs` next to this file: plain Node, no framework assumptions, works on any URL
(production, staging, `localhost`, a file server).

## The loop

1. **Measure before you touch anything**, with the settings you will reuse:
   `node <this skill>/scripts/vproof.mjs <url> --out vproof-runs/before`
2. Make the change.
3. **Measure again and compare**:
   `node <this skill>/scripts/vproof.mjs <url> --out vproof-runs/after --compare vproof-runs/before`
4. **Done** means: nothing under *new*, what you meant to fix is under *fixed*, and you opened
   `vproof-runs/after/report.html` (or read the screenshots in `shots/`) and looked at every screen yourself.
   Quote the numbers from `run.json`, not from memory.

Defaults: `phone` (390×844, touch) and `desktop` (1440×900), light and dark, `en-US`, every state a fresh
first visit. Other viewports: `tablet`, `laptop`. Use `--locale` for the language your visitors have: many
sites change copy, and with it line breaks, by browser language. `--fail` exits 1 on any defect (CI).

## What counts as a defect, and nothing else does

| class | what the visitor runs into | measured by |
| --- | --- | --- |
| `overlap` | two runs of text drawn over each other, both visible | ink boxes (capitals to baseline) and the paint stack at the crossing: something positioned with an opaque background between them makes it an overlay, not a defect |
| `jump` | the row you are picking in moves after the click | layout positions of the row before and after each press, net of inner scrolling and transforms; rows that move by themselves are left alone |
| `theme-bar` | a phone paints its bar a colour the page is not | the active `theme-color` against the first opaque background under the top edge, in light and in dark, on phone and tablet screens (on a desktop the same disagreement is an observation, `theme-meta`) |
| `overflow` | the page scrolls sideways, or content is cut at the edge | scroll width against the layout viewport, culprits by box |
| `broken-image` | a picture is missing | images that finished loading with no size |
| `console` | the page throws | page errors and `console.error` during the visit |
| `http` | something the page asked its own server for failed | responses ≥ 400 from the page's origin |
| `axe:<rule>` | WCAG 2.2 A/AA failures | axe-core, including `target-size` |

Two of these are invisible to the usual tools: Lighthouse leaves shifts within 500 ms of a click out of
Cumulative Layout Shift by definition (`hadRecentInput`), and no audit compares `theme-color` with the page.

## Coverage: what was pressed, and what was not

On every screen (viewport × scheme) vproof counts each control as **found**, **exercisable** (one it can use
without leaving a trace: pick one of several, flip a toggle and back, open a disclosure and close it, choose
each option of a select and restore it), **exercised**, or **skipped**, and gives each skip its reason (a link
to another page, submits a form, text entry needs data, disabled, a name like "delete", moves by itself, could
not be pressed, the press budget or the per-row cap). Both colour schemes are pressed through.

A control that was not exercised has not been checked for jumps. Say so when you report: "no defects; 17 of 18
exercisable controls exercised, one chip could not be pressed" is a result, "no defects" alone is not.
`--max-acts` (default 40 per screen) and `--per-row` (default 8) set the limits; `--strict` exits 3 when they
left exercisable controls unpressed.

## Receipt

Each run writes `receipt.json`: the tool's bytes (sha256 of its three files), browser, Playwright and axe-core
versions, the options, the URL as asked and as served (status, etag), the source commit when you pass
`--source-sha`, the times, the coverage, the defects, and the sha256 of every evidence file.
`node <this skill>/scripts/vproof.mjs verify <runDir>` recomputes the hashes: quote a run only when it verifies,
and only for the commit it names.

Exit codes: 0 nothing found, 1 defects (with `--fail`), 2 the tool could not run, 3 coverage incomplete
(with `--strict`). In GitHub Actions the result is also written to the job summary.

## Rules

- **Never add up, never score.** A count of defects per class is a fact; a "quality score" is not. Uneven gaps,
  one-off sizes and off-scale colours are listed under *what the interface is made of*, counted and not judged.
  Bring them to the person as choices, with the screens side by side. Do not report them as findings.
- **Each defect needs its number and its oracle.** "The voice row moves 13.4 px when you pick Larisa, measured by
  layout position before and after the click" — not "the layout feels jumpy".
- **Confirm on the real thing before you call a defect live.** A stand is not production: fonts, data, feature
  flags and the server all differ. Run the same command against the deployed URL.
- **Borderline numbers depend on the platform.** Headless Chromium on Linux hints fonts and draws text about 3%
  wider than Chrome on Windows, macOS or a phone; vproof turns hinting off there, and what remains is about a
  pixel. A 23 px target on one machine can be 24 px on another: say which machine measured it.
- **Pressing things.** vproof presses only controls it can put back: picks (tabs, radios, toggle buttons,
  options), toggles and disclosures (pressed again to undo), selects (restored to their value). Never links,
  submits, text fields, or anything named like buy, pay, delete, subscribe or sign out. It reloads the page
  before each row so one row's state cannot hide another's jump, and reloads again when a control will not go
  back. On a live site that is what a visitor does; still pass `--no-act` when in doubt.
- **Look at the screens.** The classes above are what a machine can prove. A clipped icon, a wrong image, an
  unreadable chart are not in them: read `shots/*.png` yourself before you say done.

## Design work

This skill does not decide what a page should look like. Use the design skills you have for that (for example
Anthropic's `frontend-design`, `impeccable`, `ui-ux-pro-max`) and this one to prove the result. Build on the
observed system: the report's inventory lists the type sizes, weights, line heights, colours, radii and spacing
the page actually uses. Reuse those instead of inventing tokens, and say when you introduce a new one.

## Setup

Nothing to do by hand. Playwright and axe-core come from the project under test when it has them; otherwise
the first run installs the two pinned packages into `scripts/` and downloads the browser build if Playwright
has none, and says so. Phones that matter include iPhones: add a run with `--browser webkit` (the engine of
every iPhone browser) when the page is meant for phones.

Output of a run: `run.json` (every defect with its numbers, oracle and signature, every observation, the
inventory per screen), `shots/` (one screenshot per viewport and scheme, before/after crops for each jump),
and `report.html`, which opens from disk.
