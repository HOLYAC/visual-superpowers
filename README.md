# Visual Superpowers

Your agent says the page is done. This proves it, or shows what a visitor would still run into.

`visual-proof` is a skill for coding agents plus the small tool behind it, `vproof`: it opens a page in a real
browser on a phone and a desktop, light and dark, presses the controls a visitor would press, and reports only
things a person runs into, each with the number that shows it, the oracle that measured it, and a screenshot.
Run it before and after a change and it tells you what got fixed, what is still there and what is new.

It is a companion to [obra/superpowers](https://github.com/obra/superpowers), not a fork: brainstorming,
planning, TDD and review stay upstream's; this adds the visual half of `verification-before-completion`.

## Why another one

Agents already have design skills ([frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design),
[impeccable](https://github.com/pbakaus/impeccable), [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill),
[taste-skill](https://github.com/Leonxlnx/taste-skill)) and browsers ([Playwright MCP](https://github.com/microsoft/playwright-mcp),
[agent-browser](https://github.com/vercel-labs/agent-browser)). Three defects still go through all of them:

- **A row that jumps after you click in it.** Cumulative Layout Shift leaves out every shift within 500 ms of
  user input (`hadRecentInput`), so Lighthouse cannot see it by definition. vproof presses each tab, radio and
  toggle from a fresh page and reads the row's layout position before and after, net of inner scrolling and
  transforms, so a carousel scrolling to the picked item or a sphere turning its labels does not count.
- **A browser bar painted another colour than the page.** `theme-color` colours the phone's own interface,
  which no screenshot contains and no audit compares with the page. vproof compares them in light and in dark.
- **A screenshot that lies.** Headless Chromium on Linux hints fonts and draws text about 3% wider than visitors
  see it, enough to wrap a line that never wraps for them. vproof turns hinting off and records which machine
  measured what.

And one rule the others bend: **nothing is scored.** Text over text, overflow, broken images, console errors,
failed requests and axe-core's WCAG 2.2 A/AA findings are defects. Uneven gaps or a one-off 13.5 px are not;
they are counted under "what the interface is made of" and left to a person.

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
widths, and the site's CI now runs vproof in Chrome and in WebKit on every push.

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
(the engine of every iPhone browser), `--no-act` (press nothing), `--max-acts 40` and `--per-row 8` (limits per
screen), `--source-sha <commit>`, `--fail` (exit 1 on defects), `--strict` (exit 3 when the limits left
exercisable controls unpressed). Each run writes `run.json`, `shots/`, `report.html` and `receipt.json`.

**Coverage is part of the result.** Every control on every screen is counted as found, exercisable (one vproof
can use and put back: a pick, a toggle, a disclosure, a select), exercised, or skipped with its reason. A clean
screen with controls left unpressed says so; nothing untested is reported as fine.

**The receipt binds the result to what produced it**: the tool's own bytes, browser and library versions, the
options, the URL as asked and as served, the source commit, the times, and the sha256 of every evidence file.
`vproof verify <runDir>` recomputes them, so a screenshot from another run cannot pass for this one. In GitHub
Actions the result also lands in the job summary.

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

`node test/run.mjs` serves 23 pages: one planted defect each, a clean twin for each, a page that is uneven by
taste only, and a page with eleven different controls whose coverage is checked to the control (with a press
budget of two and a per-row cap of one as well). A planted defect must be found exactly where it lives (class,
viewport, scheme) with nothing else reported, and every clean page must come back empty. All 23 pass in
Chromium and in WebKit (`VPROOF_BROWSER=webkit node test/run.mjs`).

Each rule is held to a mutant that must fail its page: ignoring occlusion fails the clean overlay, pressing
only the first colour scheme misses the jump that exists only in dark, reporting the browser bar on a desktop
fails the theme page, and counting unreached controls as exercised fails the budget page.

## Not in it

It does not judge taste, write designs or replace Figma. What it measures is what a machine can prove; read the
screens yourself before you say done.

MIT licence.
