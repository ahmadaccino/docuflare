# Visual Quality Assurance (VQA)

Reference for `frontend-code`. Load when planning or running a visual/interaction audit of a
rendered build across devices, or retesting VQA findings.

Audit the rendered product with traceable page, device, language, and state coverage. Not a
default requirement for ordinary UI implementation. A screenshot of the initial viewport is not a
page review: inspect the entire page and operate its controls.

## Choose the role from the request

- **Plan/coordinate:** prepare the run, reconcile the inventory, freeze the device matrix and
  scenarios, create assignments, reconcile returned results.
- **Execute:** run assigned coverage units; if none exist, prepare the run first. One agent may
  coordinate and execute when delegation is not requested or available.
- **Retest:** read the original finding and evidence, confirm the new build, repeat the failing
  scenario and sibling cases, append the result without overwriting the original failure.

Preserve the requested scope. A plan request produces a plan; a targeted check need not be a
full audit, but its report must state exactly what was and was not covered.

## Boundaries

- Use the target origin, immutable build identity, device sessions, and scope supplied. Inspect
  available tooling before assuming a device provider or browser API.
- If essential target/access info is missing, ask while continuing independent preparation.
- Unavailable devices, recordings, hardware keyboards, or assistive technology are explicit
  coverage gaps — never simulated evidence or a pass.
- Invocation does not authorize purchasing capacity, changing deployments, or filing external
  issues. Store findings locally unless publishing is requested.
- Use an origin reachable from the device (a remote device's `localhost` is not your machine).
  Record tunnel origins and lifetimes.
- Use synthetic content; no credentials, personal data, or real user content in screenshots,
  recordings, traces, or logs. Inspect artifacts before sharing; preserve them before remote links
  expire.
- Freeze the build. If it changes, start a new run or mark affected results stale and rerun. Never
  combine builds under one pass claim. Do not fix the app mid-run; fixes get their own build and
  retest.

## 1. Prepare the run

Create `evidence/vqa/<run-id>/run.md` (gitignored) recording: run ID, UTC start, target origin,
deployed and local commit (plus uncommitted changes for local targets), device provider, sessions,
devices, browser/OS versions, scope, profiles, languages, scenarios, exclusions, fixture version,
network conditions, live vs simulated API, assignments, evidence location, and closing reviewer.

## 2. Reconcile the page inventory

No single source is complete. Reconcile: source page files, injected/programmatic routes,
dynamic routes expanded from their path inputs, built HTML output (if it belongs to the target
build), the sitemap, and links followed from navigation, footer, inline links, cards, and CTAs.
Add aliases, redirects, and URL-driven states. Classify external links separately (verify the
destination, do not audit the other site). Include a real missing route to verify 404 behavior,
and nonvisual endpoints such as `robots.txt` and `sitemap.xml`.

Give every route its own row — never a wildcard. Missing expected pages are findings or blockers,
not reasons to drop them. Keep excluded utility routes with a reason and reviewer. If languages
share a path (e.g. stored preference), record each language variant separately and test switching,
navigation, reload, a new tab, and fallback with storage blocked.

## 3. Define the device matrix

Choose exact devices from what is available and freeze the matrix. Coverage categories:

| Profile                | Required coverage                                                |
| ---------------------- | ---------------------------------------------------------------- |
| Small iPhone / Safari  | Narrow layout, safe areas, browser chrome, real software keyboard |
| Larger iPhone / Safari | Tall viewport, portrait and landscape, touch and gestures        |
| Narrow Android / Chrome | Touch, software keyboard, browser chrome, text scaling          |
| Larger Android / Chrome | Wider mobile layout, portrait and landscape                     |
| Tablet                 | Portrait/landscape, intermediate layout, both OS families if possible |
| Desktop / Chrome       | Mouse, full keyboard traversal, zoom, resizable viewport         |
| Desktop / Safari       | Native WebKit behavior, keyboard traversal, media and motion     |
| Desktop / Firefox      | Layout, keyboard traversal, navigation and motion                |

Record per profile: model, real/emulated, OS, browser version, CSS viewport, DPR, orientation,
zoom/text size, input method, reduced-motion setting, network profile, and visual viewport when
the keyboard opens. Add scenario rows for 200% desktop zoom, enlarged mobile text, reduced motion,
short viewports, and widths just below/at/above observed breakpoints — each assigned to an exact
device/page/language so it can't vanish into "spot checks". A reduced matrix must list omitted
combinations and the reviewer accepting them. Emulation helps breakpoint sweeps but does not
replace real keyboard, safe-area, touch, browser-chrome, or performance checks.

## 4. Assign and record coverage

A coverage unit is **page × profile × language × state/scenario × checklist ID**. Instantiate
units before execution; every applicable checklist item needs a result.

| Unit ID | Page/flow | Profile | Language | State/scenario | Check ID | Owner | Status | Evidence / finding |
| ------- | --------- | ------- | -------- | -------------- | -------- | ----- | ------ | ------------------ |

Statuses: `not-run`, `in-progress` (with start time), `pass` (directly inspected on the named
build/device, with evidence), `fail` (finding ID + evidence), `blocked` (blocker + next action),
`not-applicable` (reason, coordinator-reviewed).

The coordinator owns the inventory and ledger; workers write separate result files using isolated
sessions and synthetic data. Never infer a pass from another device, a shared component, source
code, or a passing test. Never turn an interrupted session into a pass; preserve partial results
and reassign. New discoveries create new units.

## 5. Execute

1. Verify origin, build, profile, language, and a clean session.
2. Load each route directly, then via its in-app entry path.
3. Observe loading and settled content; wait for observable readiness, not a fixed sleep; record
   loading failures instead of waiting forever.
4. Scroll top to bottom with overlapping viewport captures; inspect every section, sticky header,
   footer, and scroll-triggered artwork. Full-page captures are supplementary (they misrender
   fixed elements).
5. Operate every control and enumerate newly revealed controls (menus, dialogs, accordions,
   carousels, notices, dynamic content).
6. Run the checklist and assigned scenarios; save results as you go.
7. Reproduce findings from a clean state; record frequency. An intermittent issue is still a
   finding.
8. Return coverage, findings, evidence, and blockers. Automation aids observation; you must still
   view the screenshots and recordings.

Pay particular attention to: clipped focus rings at container edges, nested overflow and
scroll-lock recovery, real software keyboards, persistent chrome during text entry, and lost state
or duplicate actions during UI updates.

## 6. Checklist

**Layout and typography**
- **L1** No unintended page-level horizontal overflow; intentional regions stay contained. Check
  both edges.
- **L2** Nothing overlapping, clipped, obscured, or offscreen — including under sticky headers,
  fixed controls, notices, and safe areas.
- **L3** No awkward single-word last lines in prominent copy (record text, language, width;
  separate editorial judgment from broken wrapping).
- **L4** Comfortable line length, leading, spacing, alignment, hierarchy; long labels, links,
  translations, and unbroken strings don't break layout.
- **L5** Fonts render; font/media loading and hydration cause no disruptive shifts or flashes.
- **L6** Zoom, text enlargement, orientation, short viewports, and breakpoint crossings keep
  content readable and controls reachable.
- **L7** Intentional overflow (tables, code, menus, nested scroll) is reachable end to end with
  touch, wheel/trackpad, and keyboard; nothing silently truncated.
- **L8** Scroll boundaries, overscroll, and scroll lock: closing overlays restores page scroll;
  nested regions don't strand the user or scroll the background. Recheck after content growth,
  keyboard dismissal, and rotation.

**Keyboard and focus**
- **K1** Tab/Shift+Tab through every focusable control; order matches reading order; no hidden or
  offscreen stops.
- **K2** Every stop has a visible, unclipped indicator on all four sides and scrolls into view
  uncovered — especially first/last items in scroll containers, rounded cards, carousel edges,
  clipped/animated parents; repeat at zoom and during expansion.
- **K3** Enter, Space, arrows, Escape follow each control's expected pattern.
- **K4** Menus/dialogs set focus, trap only when appropriate, close correctly, restore focus
  logically. No traps.
- **K5** Route changes, validation, removed controls, streamed updates, and closing overlays don't
  lose focus or steal it while typing.
- **K6** Skip links work; every primary action is keyboard-reachable.

Keep a focus ledger per page/state: sequence, state, accessible name, forward+reverse order,
indicator visibility, keys exercised + result, evidence. Traverse — don't just count DOM
focusables. Software-keyboard testing does not establish hardware Tab coverage.

**Graphics and media**
- **G1** Images, SVGs, icons, illustrations scale without distortion, clipping, blur, or
  unreadable strokes.
- **G2** Crops keep their subjects; artwork and captions stay aligned across breakpoints.
- **G3** Loading media reserves space; failed media has a usable outcome.
- **G4** Video and animated demos have usable controls and alternatives; inspect every slide/state.

**Navigation and animation**
- **N1** Links/CTAs reach the right destination; active nav, language, anchors, URLs stay correct.
- **N2** Direct load, reload, Back, Forward give the expected page, scroll, focus, and state —
  per the product's intended state lifetime, not assumptions.
- **N3** Cross-page transitions have no flashes, duplicate shells, jumps, clipped motion, or lost
  input.
- **N4** Persistent navigation keeps placement, stacking, appearance, hit targets, and focus
  through transitions and scroll.
- **N5** Rapid repeats, interrupted transitions, resize/rotate mid-motion, and Back mid-navigation
  leave a coherent UI.
- **N6** Motion is smooth on real devices and respects reduced motion; controls become available at
  an understandable point.
- **N7** Hover, focus, pressed, selected, loading, disabled states are consistent; essential
  actions work without hover.

Keep a transition ledger: source, trigger, destination/state, profile, language, expected
scroll/focus/persistent elements, result, and a recording from before the trigger until settled.
Include error/retry during transitions.

**Forms, dynamic content, and touch**
- **C1** Empty, loading, success, validation, disabled, error, retry, offline states are legible
  and operable. Use controlled fixtures for failures; mark unavailable scenarios blocked.
- **C2** Real software keyboards don't cover inputs, submit controls, or notices; test multiline,
  scroll, rotation, browser chrome.
- **C3** Touch targets are comfortable and separated; tap, drag, swipe, scroll don't conflict.
- **C4** Long content, long links, lists, tables, code, and streamed output render without breaking
  layout.
- **C5** Reading earlier content during live updates preserves position; return-to-latest works.
- **C6** Uploads: attach, processing, removal, and rejection states fit and give feedback (synthetic
  files).

**Re-rendering and state continuity**
- **R1** With a draft typed, caret mid-text, and text selected, trigger state changes (streaming,
  processing, validation, language switch, menu toggle): draft, selection, caret, focus, and
  keyboard stay stable unless intentionally changed.
- **R2** Updates don't flash/duplicate content, reset expanded sections or carousel position,
  restart media/animations, or jump scroll — check surrounding persistent chrome too.
- **R3** Repeated actions: one activation = one result; no duplicate submissions, messages,
  notices, or accumulating handlers. Don't infer a framework cause without evidence.
- **R4** Rapid changes and delayed responses: final UI matches the latest action; stale results
  don't overwrite current content or resurrect dismissed controls; Back/Forward and returning from
  a backgrounded tab leave controls responsive.

Record the before state, trigger, and expected continuity; capture a recording across the update.
Re-rendering is normal — report visible disruption, lost state, or broken interaction. Attach a
trace for suspected performance issues; don't claim render counts from visuals.

**Accessibility and consistency**
- **A1** Text, controls, and focus indicators have sufficient measured contrast; color is not the
  only signal.
- **A2** Headings, accessible names, labels, errors, and alt text make sense; icons are clear in
  context.
- **A3** Screen-reader checks on explicitly assigned AT/browser combos cover navigation, dialogs,
  forms, and live updates; announcements are useful without repeating every streamed token.
- **A4** Spacing, color, borders, radii, shadows, icon sizing, and copy are consistent across pages
  and states; compare to approved references when available.

This is a visual/interaction audit, not an accessibility conformance claim. Automated checks
supplement manual observation.

## 7. Evidence

- Stable filenames: `U0001__P01__profile-id__en__initial__L1__01.png` under
  `evidence/vqa/<run-id>/<worker-id>/`, with an index mapping each file/URL to unit, timestamp,
  build, and state.
- Baseline pass: viewport captures covering the page and states, plus written notes for what a
  screenshot can't prove.
- Static defect: original capture with context, close-up if needed; annotate a separate copy.
- Motion/focus/scroll/keyboard defect: recording of trigger → intermediate → final, with input
  sequence and timestamps.
- Intermittent defect: recording of the failure plus attempts; keep failed observations next to
  successful retries.
- Console/network errors, geometry, and traces (redacted) support visual evidence; they don't
  replace it.
- Don't resize screenshots before judging sharpness. Visual diffs need identical build, viewport,
  language, data, and animation state; review differences rather than treating every changed pixel
  as a defect. Don't disable motion in a motion test.

## 8. Findings and severity

```markdown
### VQA-<worker>-<number>: concise observed problem

- Severity: blocker / major / minor / polish
- Build, run, unit IDs:
- Page URL, language, state:
- Device, OS, browser, viewport, orientation, input method:
- Preconditions and synthetic fixture:
- Reproduction steps:
- Expected behavior and basis:
- Actual behavior:
- Frequency: failures / attempts
- Evidence:
- Affected and unaffected profiles actually checked:
- Related finding / suspected shared component (hypothesis if unverified):
- Owner and disposition: open / fixed-awaiting-retest / verified / accepted
- Retest build, result, evidence, reviewer:
```

| Severity | Meaning                                                                               |
| -------- | ------------------------------------------------------------------------------------- |
| Blocker  | Primary flow can't be completed, or the user is trapped with no recovery              |
| Major    | Important content/action hidden, overlapped, unreadable, or unusable for an input/device |
| Minor    | Localized defect with a workaround; main flow available                               |
| Polish   | Cosmetic inconsistency or awkward wrapping without loss of function                   |

Severity follows user impact. Don't claim a root cause from appearance. Deduplicate shared defects
into one finding listing all affected units, while keeping separate coverage results.

## 9. Close the run

- Every discovered page has an inventory row and scope decision; every required unit has an owner
  and result.
- No unexplained `not-run`, `in-progress`, or `blocked` units in a claimed-complete run.
- Focus and transition ledgers cover all discovered controls and entry paths.
- Passes and findings have evidence tied to the correct build; findings are deduplicated,
  prioritized, and assigned.
- Fixes are retested on the failing profile and sibling profiles/pages; originals stay recorded.
- Remaining defects and exclusions have an explicit reviewer disposition.

Report: inventoried pages, required units, counts by status, profiles/languages covered, open
findings by severity, blockers/exclusions, and evidence links. Distinguish **execution complete**
from **release accepted** — a fully executed audit can still find blockers. Resume incomplete units
rather than starting a new ledger that loses prior failures.

### Worker assignment prompt

```text
Use the frontend-code skill, references/visual-qa.md.
Run ID: <id>. Target origin/build: <origin and immutable build identity>.
Assignment ledger: <path>. Worker ID: <id>. Device sessions/profiles: <exact IDs>.
Assigned units: <explicit IDs>. Languages, states, fixtures, scenarios: <scope>.
Write results and evidence under <worker evidence directory>.

Verify target and device first. Inspect all assigned content and states, traverse every focusable
control, and record assigned transitions. Save incrementally. Do not infer passes from other
pages/devices or tests. Report newly discovered routes/controls to the coordinator. Report
unavailable capabilities as blocked with a next action. Return completed units, evidence index,
findings, and unfinished units. Do not modify the application.
```
