---
name: visual-proof
description: Use before saying a web page or UI change is done, fixed, polished or "looks right", and whenever you are asked to check, review or compare how a page renders. Measures in a real browser, as a visitor gets the page (motion on, its security policy enforced, scrollbars drawn), what that visitor would run into (text drawn over text, controls that jump after a click, a browser bar painted another colour than the page, a page wider than the phone, broken images, console errors, failed requests on any origin, faint text, axe-core's WCAG 2.2 A/AA rules), keeps screenshots and numbers as evidence, says what it could not check, and compares before with after. Taste is counted, never scored.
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
4. **Done** means: nothing under *new or grown*, nothing under *controls lost*, what you meant to fix is under
   *fixed* (not under *gone but not checked*), the *unknown* list is empty or explained, and you opened
   `vproof-runs/after/report.html` (or read the screenshots in `shots/`) and looked at every screen yourself.
   Quote the numbers from `run.json`, not from memory.

Defaults: `phone` (390×844, touch) and `desktop` (1440×900), light and dark, `en-US`, every state a fresh
first visit, plus one look at 320 px wide when a phone is in the run (`--no-narrow` to skip). Other viewports:
`tablet`, `laptop`. Use `--locale` for the language your visitors have: many sites change copy, and with it
line breaks, by browser language. `--fail` exits 1 on any defect (CI).

## How it looks

As most visitors get the page: motion as the page plays it, the page's own Content-Security-Policy enforced,
scrollbars drawn on a desktop (Windows and most Linux desktops draw them; a `100vw` block is then wider than
the window), every request to every origin watched. It reads on a **held frame**: finite animations finish,
then script-driven motion waits and CSS animations pause, so the screenshot, the boxes and the pixels describe
one instant. It goes down the page screen by screen, and at each place it lets the page answer the scroll first
(a header that takes its background, a block that fades in) before it holds the frame again. Text that was
moving when the frame was held is looked at, not judged. Controls are pressed in a second visit with motion
reduced, so a moving row holds still for the press.

## What counts as a defect, and nothing else does

| class | what the visitor runs into | measured by |
| --- | --- | --- |
| `overlap` | two runs of text drawn over each other, both visible, at rest or once the page is scrolled under a pinned header | ink boxes (capitals to baseline) find the crossing; its pixels, read with each run's ink hidden in turn, say whether both show. Stacking contexts, transforms, opacity: the composited frame decides, not a rule about them |
| `jump` | the row you are picking in moves after the click | layout positions of the row before and after each press, net of inner scrolling and transforms, naming the element whose box changed size and the flex or grid alignment that carried the shift; also the scroll the browser forces when the page gets shorter. Rows that move by themselves are left alone |
| `theme-bar` | a phone paints its bar a colour the page is not | the active `theme-color` against the pixels of the page's top edge (a translucent header is read as it shows). On a desktop the same disagreement is an observation, `theme-meta`; on WebKit too, since Safari 26 on iPhone is reported to ignore `theme-color` |
| `overflow` | the page scrolls sideways, or content is cut at the edge | scroll width against the layout viewport, culprits by box |
| `broken-image` | a picture is missing | images that finished loading with no size |
| `console` | the page throws, or its own policy refuses its script | page errors and `console.error` during the visit |
| `http`, `network` | something the page needs did not arrive | responses ≥ 400 and failed connections, any origin, for what a visitor would lose: the page, styles, scripts, pictures, fonts, media; same-origin requests of any kind. A cancelled request is not a failure |
| `axe:<rule>` | axe-core's automated WCAG 2.2 A/AA failures | axe-core, including `target-size` |
| `contrast` | text too faint over what is behind it, where axe-core could not decide (a gradient, a picture, something partly in front) | the pixels behind the visible letters on a held frame, every other letter hidden, against the text colour at the opacity it is drawn with (WCAG 1.4.3). Only text that is there to read is read: on screen, not cut away by its box, not faded out, nothing painting over it (a dialog's backdrop, a frame), its pixels the same at three free looks |

Two of these are invisible to the usual tools: Lighthouse leaves shifts within 500 ms of a click out of
Cumulative Layout Shift by definition (`hadRecentInput`), and no audit compares `theme-color` with the page.

**Candidates.** Newer checks report with the same number and oracle but do not fail a build until they have
been shown to stay quiet on clean pages and on reference sites: `clipped-text` (letters cut off by a box,
with no ellipsis and nothing to scroll), `text-spacing` (WCAG 1.4.12), `reflow` and `reflow-overlap` (320 px,
WCAG 1.4.10), `focus-invisible` (2.4.7), `focus-obscured` (2.4.11), `hover-jump`, `load-shift` (cumulative
layout shift while loading), `slow-response` (input to next paint over 200 ms), `hit-blocked` (something lies
on a control, named), `hidden-at-rest` (text left at opacity zero after the page was scrolled through) and
`overlap-moving`. Report them as what they are: candidates.

**Unknown.** What the run could not settle is listed apart and never counted as fine: crossings it could not
read from pixels, contrast neither axe-core nor the pixels could decide, other rules axe-core marks for review,
focus stops that changed by themselves. Text that is not drawn or not still is noted as not judged, with why.
`--strict` exits 3 on unknown contrast and unread crossings, on controls the limits left unpressed, and on
presses that ended in an error (a control something lies on is named instead, as `hit-blocked`).

## Coverage: what was pressed, and what was not

On every screen (viewport × scheme) vproof counts each control as **found** (inside open shadow roots too),
**exercisable** (one it can use without leaving a trace: pick one of several, flip a toggle and back, open a
disclosure and close it, choose each option of a select and restore it), **exercised**, **blocked** (something
else lies on top of it: it is named, and nothing is pressed), **failed**, or **skipped**, each with its reason.
Both colour schemes are pressed through.

A control that was not exercised has not been checked for jumps. Say so when you report: "no defects; 17 of 18
exercisable controls exercised, one chip blocked by the sphere's drag handle" is a result, "no defects" alone
is not. `--max-acts` (default 40 per screen) and `--per-row` (default 8) set the limits.

## Before and after

`--compare <dir>` (or `vproof compare <before> <after>`) sorts every defect: **fixed** (gone, and what it was
about was checked again), **still there**, **new or grown** (a signature with more elements or places than
before counts as new), **gone but not checked** (its row could not be pressed after the change: not fixed),
and **controls lost** (pressed before, blocked or failing after). `vproof compare --fail` exits 1 on anything still
there, new or lost; on a run, `--compare` with `--fail` exits 1 on defects or controls lost. With `--strict`,
either exits 3 on a defect gone but not checked. The run compared with is sealed into the new run as
`before.json`.

## Ratchet: a gate for a page that already has debt

`vproof ratchet <runDir...> --write vproof-ratchet.json` writes ceilings per page, class and screen (untested
controls and strict unknowns included); `--ratchet vproof-ratchet.json` on a run, or `vproof ratchet <runDir...>
--check vproof-ratchet.json`, fails when anything is over its ceiling, when a class or screen has none, and when
a ceiling is higher than what was found, naming the number to lower it to in the same commit.

## Receipt

Each run writes `receipt.json`: the tool's bytes (sha256 of its files), browser, Playwright and axe-core
versions, the options, the URL as asked and as served (status, etag), the source commit when you pass
`--source-sha`, the times, the coverage, the defects, the unknowns, the verdict, and the sha256 of every
evidence file, the run compared with (`before.json`) and the ceilings held to (`ratchet.json`) among them.
`vproof verify <runDir>` recomputes the hashes, builds every part of the receipt again from `run.json` (page,
commit, machine, options, coverage) **and recomputes the verdict** with the flags, the comparison and the
ceilings the run had, so nothing in it can be typed in by hand and still verify. Quote a run only when it
verifies, and only for the commit it names. `--out` must be a new or empty folder.

Exit codes: 0 nothing found, 1 defects or controls lost (with `--fail`) or a ratchet that does not hold, 2 the
tool could not run, 3 with `--strict`: controls left unpressed, questions left open, or a defect from before
that could not be checked again. In GitHub Actions the result is also written to the job summary.

## Pages behind a login

`--storage-state <file>` (a Playwright storage state: cookies and local storage) opens every state signed in.
vproof presses controls: on a signed-in page that can mean a generation, a clone or a deletion. Use it against
a test backend with mocked providers, and pass `--no-act` against a real account.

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
- **WCAG, precisely.** axe-core's automated rules are what it says they are; keyboard focus, reflow and text
  spacing are measured here as candidates; much of WCAG (meaning, captions, order) needs a person. Never write
  "WCAG compliant" on the strength of this run.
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
has none, and says so. Phones that matter include iPhones: add a run with `--browser webkit` (the engine iPhone
browsers use) when the page is meant for phones.

Output of a run: `run.json` (the facts of every screen, every defect with its numbers, oracle and signature,
candidates, observations, unknowns, the inventory per screen), `shots/` (one screenshot per viewport and scheme,
before/after crops for each jump), `report.html`, which opens from disk, and `receipt.json`.
