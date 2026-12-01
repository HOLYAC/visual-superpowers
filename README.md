# Visual Superpowers

Your agent says the page is done. This proves it, or shows what a visitor would still run into.

`visual-proof` is a skill for coding agents plus the small tool behind it, `vproof`: it opens a page in a real
browser on a phone and a desktop, light and dark, the way a visitor gets it, presses the controls a visitor
would press, and reports only things a person runs into, each with the number that shows it, the oracle that
measured it, and a screenshot. It says what it could not check. Run it before and after a change and it tells
you what got fixed, what is still there, what is new or grew, and what can no longer be checked.

It is a companion to [obra/superpowers](https://github.com/obra/superpowers), not a fork: brainstorming,
planning, TDD and review stay upstream's; this adds the visual half of `verification-before-completion`.

## Why another one

Agents already have design skills ([frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design),
[impeccable](https://github.com/pbakaus/impeccable), [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill),
[taste-skill](https://github.com/Leonxlnx/taste-skill)) and browsers ([Playwright MCP](https://github.com/microsoft/playwright-mcp),
[agent-browser](https://github.com/vercel-labs/agent-browser)). Some defects still go through all of them:

- **A row that jumps after you click in it.** Cumulative Layout Shift leaves out every shift within 500 ms of
  user input (`hadRecentInput`), so Lighthouse cannot see it by definition. vproof presses each tab, radio and
  toggle from a fresh page, reads the row's layout position before and after (net of inner scrolling and
  transforms, plus the scroll the browser forces when the page gets shorter), and names the box whose size changed
  and the flex or grid alignment that carried the shift. When a development build leaves component stacks (React 19
  `_debugStack`, React 18 `_debugSource`, Vue, Svelte), each defect also names `file:line`.
- **A browser bar painted another colour than the page.** `theme-color` colours the phone's own interface,
  which no screenshot contains and no audit compares with the page. vproof compares it with the pixels of the
  page's top edge, in light and in dark.
- **Text over text that styles cannot settle.** Whether two crossing runs of text both show depends on
  stacking contexts, transforms, opacity and blend modes. vproof reads the crossing's pixels on a held frame,
  with each run's ink hidden in turn (a transparent CSS highlight: nothing in the page moves).
- **"Needs review" counted as clean.** axe-core leaves text over gradients and pictures undecided; vproof reads
  the pixels behind the visible letters, at the opacity they are drawn with, and reports what fails, or lists the
  element as unknown. First it makes sure there is text to read: on screen, not cut away by its box, not faded
  out, nothing painting over it (a dialog's backdrop, a frame), and its pixels the same at three free looks.
- **A screenshot that lies.** Headless Chromium hides scrollbars, so a `100vw` block looks fine; on Linux it
  hints fonts about 3% wider than visitors see them. vproof draws scrollbars on a desktop, turns hinting off,
  enforces the page's own Content-Security-Policy, and records which machine measured what.

And one rule the others bend: **nothing is scored.** Text over text, overflow, broken images, console errors,
failed requests, faint text and axe-core's WCAG 2.2 A/AA findings are defects. Uneven gaps or a one-off 13.5 px
are not; they are counted under "what the interface is made of" and left to a person. Newer checks (text cut off
by its box, a reader's text spacing, 320 px reflow, invisible keyboard focus, a jump on hover, a load shift, a
slow response, a control something lies on) report as candidates until they are shown not to cry wolf on
reference sites.

## What it found on a real site

[isothers.com](https://isothers.com), production, 2026-11-30, Chrome 159 on Windows. Lighthouse (mobile) on the
same page: Accessibility 100, Best Practices 100, SEO 100.

| | production before | production after |
| --- | --- | --- |
| phone: footer links drawn over the copyright | 2 crossings, 41 and 15.9 px wide | fixed |
| voice row jumps when you pick a voice | desktop 13.4 px, phone 8 px | fixed |
| language row jumps when you pick a language | desktop up to 38.1 px, phone up to 21.3 px | fixed |
| dark-mode phone: black bar over a white page | `#0a0a0a` over `#ffffff` | fixed |
| total, Russian, 4 screens (Chrome) | 10 | 0 |
| total, Russian, phone (WebKit, as an iPhone) | 7 | 0 |

The first fix left one jump that was news to its own author: on a desktop, German moved the stage 22.3 px.
Measured over all 40 voice and language pairs, German needed a fifth line for the phrase, and its button
labels wrapped beside the sphere. That fix shipped with an end-to-end test that picks every pair at six
widths, and the site's CI runs vproof in Chrome and in WebKit on every push.

On 2026-12-01 version 0.3.0 read the same page again: still 0 defects, and the 12 elements whose contrast
axe-core had left undecided (on a phone; 7 on a desktop) were read from pixels, the lowest at 6.26:1. A chip
0.2.0 reported only as "could not be pressed" is now named: a drag handle lies over a back chip of the orbit
drawn at 25% opacity, by design.

## Use

Any agent that can run a shell can use it; the skill file only tells the agent when and how.

```bash
node skills/visual-proof/scripts/vproof.mjs https://example.com --out runs/before
# ...change the page...
node skills/visual-proof/scripts/vproof.mjs https://example.com --out runs/after --compare runs/before
```

Node 20 or later is all it needs. The first run installs its two pinned packages (Playwright, axe-core) next to
the script and downloads the browser build if Playwright has none; a project that has its own Playwright and
axe-core is used as it is.

Options: `--viewports phone,tablet,laptop,desktop`, `--schemes light,dark`, `--locale ru-RU`, `--browser webkit`
(the engine iPhone browsers use), `--storage-state <file>` (signed in; presses happen, so use a test backend),
`--no-act` (press nothing), `--no-narrow` (skip the 320 px look), `--max-acts 40` and `--per-row 8` (limits per
screen), `--source-sha <commit>`, `--ratchet <file>`, `--fail` (exit 1 on defects, and on controls lost against
`--compare`), `--strict` (exit 3 when its limits or an error left controls unpressed, when contrast or a crossing
could not be read, or when a defect from before could not be checked again). Each run writes `run.json`,
`shots/`, `report.html` and `receipt.json` into a new folder.

**Coverage is part of the result.** Every control on every screen, inside open shadow roots too, is counted as
found, exercisable (one vproof can use and put back: a pick, a toggle, a disclosure, a select), exercised,
blocked (something else lies on it, named), failed, or skipped with its reason. Nothing untested is reported
as fine, and what could not be decided is listed as unknown.

**Before and after** sorts defects into fixed, still there, new or grown, gone but not checked, and controls
lost: a row that became unpressable is not a fixed jump.

**The ratchet** lets a page with debt gate its CI today: `vproof ratchet <runDir> --write vproof-ratchet.json`
writes ceilings per page, class and screen; `--ratchet vproof-ratchet.json` fails when anything goes over, moves
to another screen, or improves without the ceiling being lowered in the same commit.

**The receipt binds the result to what produced it**: the tool's own bytes, browser and library versions, the
options, the URL as asked and as served, the source commit, the times, the verdict, and the sha256 of every
evidence file, the run compared with and the ceilings held to among them. `vproof verify <runDir>` recomputes
the hashes, builds every part of the receipt again from `run.json`, and judges its facts again with the flags,
the comparison and the ceilings the run had, so neither a screenshot from another run nor a commit, a page, a
flag or a verdict typed by hand passes for this one.

```yaml
- run: node vproof/skills/visual-proof/scripts/vproof.mjs http://127.0.0.1:3000/ --source-sha "$GITHUB_SHA" --out vproof --fail --strict
- uses: actions/upload-artifact@v7
  if: always()
  with: { name: vproof, path: vproof/ }
```

**Claude Code**:

```
/plugin marketplace add HOLYAC/visual-superpowers
/plugin install visual-superpowers@visual-superpowers
```

Tested: a headless session asked in plain words to check a page loaded the skill on its own, ran vproof and kept
defects apart from design choices.

**Other harnesses** (Codex, Gemini CLI, OpenCode, Cursor) read the same Agent Skills format (`SKILL.md` with a
name and a description): copy `skills/visual-proof` into their skills folder.

## How we know it works

`node test/run.mjs` serves 79 pages and runs 10 checks that are not pages. Each page has one planted defect and
a clean twin that must come back empty; one page is uneven by taste only; one page with eleven different
controls has its coverage checked to the control. Forty-two of the pages are the holes version 0.2.0 was caught
in (a crossing only with motion on, a page under its own Content-Security-Policy, a `100vw` block with a
scrollbar, tabs in a shadow root, a translucent header under the phone's bar, a transparent header once
scrolled, a gradient behind white text, the same in a row that scrolls sideways past the edge, a reader's text
spacing, 320 px, keyboard focus, hover, a load shift) and the
twins that 0.2.0 cried wolf on (a white menu card in a transparent fixed wrapper, a card lifted by a
transform). Fourteen are the holes 0.3 was caught in: text that is not drawn read as drawn in the colour behind
it, text under a dialog's backdrop or a dialog in a frame read against the dimming (while faint text under a
transparent stretched link must still be read), text at 45% opacity read as if opaque, a layer changing colour
under still letters read from one instant, an entrance that ended while vproof waited counted as motion (which
hid a crossing), a modal menu put back by a click it refuses, a press that ended in an error passing `--strict`.
The checks: compare must call a grown defect new and an unpressable row lost, verify must refuse a receipt or a
run.json edited by hand (the verdict, the commit, the page, the coverage, the flags), a one-step comparison must
fail on controls lost and on what it could not check again, with the run compared with sealed beside it, and so
must the ratchet's ceilings; a used output folder must be refused, a flag may come before the URL, and the
ratchet must hold per screen and refuse slack. Twenty-two mutants, each breaking one of these mechanisms, are
each caught by their page or check, and each failure names what broke.

A check counts as a defect only after it also ran on reference sites. On 2026-12-01: linear.app, stripe.com,
vercel.com, github.com, apple.com, gov.uk, wikipedia.org, mozilla.org, figma.com, notion.com, bbc.com,
tailwindcss.com, react.dev and developer.mozilla.org. In 0.3 the corpus caught that release's own false alarms
before you could (text seen through a frosted header, the same words drawn twice for an effect, a guest's 403 on
an analytics ping, a header read before it had answered the scroll) and one wrong number, which 0.3 explained
wrongly as text still entering the screen: on vercel.com, pills that slide out of a card on hover sit at rest
under a layer of the page's own colour, and their white letters, changing no pixel, were read as drawn in it,
1:1. Version 0.4 checks that text is there to read before it reads it, and the corpus, run again, found one more
of the kind: every line under bbc.com's cookie dialog, which dims the page from inside a frame, read against the
dimming. Fixed, planted, read again: of 593 elements read from pixels on fourteen sites, 30 are too faint, each
held against its screenshot and its colours (a grey label at 80% on linear.app, sky-500 and translucent greys on
tailwindcss.com, link blue on react.dev's grey cards, a code token, a key hint), none false. From 0.4 faint text
is a defect.

## Not in it

It does not judge taste, write designs or replace Figma, and it does not make a page WCAG compliant: axe-core's
automated rules and the checks above are what a machine can prove. Read the screens yourself before you say done.

MIT licence.
