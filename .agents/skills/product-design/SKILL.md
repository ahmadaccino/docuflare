---
name: "product-design"
description: "Design product UI for web apps, SaaS, dashboards, settings, admin, editors, onboarding, and B2C app flows — the surfaces people work in. Constraints before pixels, remove what isn't needed, design graph + UI grammar + state matrix before code, action semantics and reversibility, every non-happy state, Laws of UX, forms, navigation, copy, density, and design review. Use when shaping, building, or reviewing an app screen or flow, or when feedback arrives about one. For landing pages and high-touch marketing moments use `visual-design`; for code mechanics use `frontend-code`; for native apps also `mobile`."
---

# Product Design

The surfaces people **work in**: dashboards, settings, lists, editors, inboxes, checkout, onboarding,
admin. Success is a completed task, not a reaction. Scanability, consistency, native expectations,
and the real usage scene outrank expression; brand lives in precise details. (A product's landing
page is `visual-design`, even when it shows the app. A fragment of the app shown on a landing page
follows this skill's rules for its insides.)

Every agent-built app looks the same: a patchwork of reasonable-looking pieces that randomly
prioritizes some interactions over others. The fix is process, not prompting.

## Workflow

1. **Read the room.** Product, audience, the one primary task on this surface, the stack, the
   existing design system (`DESIGN.md`, tokens, components, showcase). Existing decisions are the
   source of truth — extend them, never start a second system.
2. **Lay out the constraints** (Rule 1). Then consider an array of solutions that satisfy them.
3. **Steal first** (Rule 3). Pull screenshots of real products solving the same problem.
4. **Iterate in a design tool or prototype, not the product** (Rule 4). 3–4 variants.
5. **Write the design graph and UI grammar tree** (Rule 6) before production code.
6. **Build components in isolation** on the showcase page, then compose the screen.
7. **Evaluate with real data on a preview deploy** (Rule 5). Expect a polish pass.
8. **Review** (Rule 17) and log papercuts instead of spot-fixing them.

## Rule 1: Always Consider the Whole (Constraints Before Pixels)

The design process (Christopher Alexander, *Notes on the Synthesis of Form*):

1. Lay out all the constraints you are designing for — workflows to support, business-logic
   states, data shapes, roles and permissions, density, platform conventions, type and spacing
   rules. **You** decide the constraints.
2. Consider an array of solutions that satisfy them.
3. If a constraint must be added or can be removed, go back to 1.

The common failure is skipping step 3 and playing **design whack-a-mole**: a user gets confused,
someone prompts "make X more prominent" or "add an affordance for Y", and the result is a disjoint
patchwork that prioritizes interactions at random. AI makes this worse.

- When feedback arrives, first ask whether it changes the constraints. Only then propose solutions.
- Keep a **papercuts log**. Ship obvious fixes fast; log the minor ones so the next redesign
  addresses them cohesively instead of reactively.
- Dense surfaces (sidebars, toolbars, settings) attract spot-fixes. Treat them as wholes.

## Rule 2: Remove Stuff

Agents add things — extra copy, lines, icons, labels, wrappers, belt-and-suspenders affordances —
in UI exactly as they do in code. Your job is removal.

- For every element ask: "Do I actually need this?" If it is said elsewhere, don't repeat it here.
- When two designs achieve the same result, the one with fewer elements wins (Occam). Remove
  elements until removing more breaks function — then stop.
- One primary action per view; few secondary actions; everything else tertiary or behind
  progressive disclosure.
- Redundant labelling (icon *and* text *and* tooltip saying the same thing), duplicate paths to
  the same action, decorative elements competing with content, and marketing copy inside tooling
  are findings.
- Simplicity is removing obstacles between users and goals, not removing function. Push
  unavoidable complexity into the system (smart defaults, inference, remembered preferences —
  Tesler's law), never onto the user and never by deleting capability.

## Rule 3: Steal From Real Products

Most UX problems are solved. Start every project by collecting screenshots of products solving a
similar problem or communicating a similar idea; that collection is the best context you can give
an agent.

- Follow the category leader's conventions for navigation, search, auth, checkout, settings, and
  errors (Jakob's law). Novel patterns where a standard exists need a reason the user can see.
- Extract principles (hierarchy, pacing, density, interaction) from references — never copy their
  identity, assets, or copy.

## Rule 4: Iterate in a Design Tool, Not the Product

Prototype gravity is the silent killer: once the agent builds a first version in the codebase it
feels easier to refine it than to explore alternatives, and building in the real codebase grafts
the design onto existing components before it is decided.

- Explore in Figma, a design-mode tool, or a throwaway HTML prototype with minimal extra context.
- Generate 3–4 materially different variants of everything; compare side by side.
- Only implement once a direction is chosen.

## Rule 5: Evaluate With Real Data on Preview Deploys

The best way to evaluate a design is real data on a real backend.

- Every UI change gets a preview deploy link a human can open.
- Split large features into backend PRs (verified by unit/integration tests) and frontend PRs
  (verified by humans on preview deploys).
- Expect polish and rework even when the agent built exactly what was asked — holding it with real
  data reveals what a mock hides.

## Rule 6: Design Graph → UI Grammar → State Matrix

Do not start from pixels or anonymous markup. Before implementation code, produce these (same PR
is fine) — full method in [`references/design-graph.md`](references/design-graph.md):

1. **Intent** — the decision the user is making on this surface (2–4 sentences).
2. **Design graph** — Screen → Components → every *visually or behaviorally distinct* state, across
   axes: content/variant, interaction (rest, hover, focus-visible, pressed, selected, dragging),
   capability (enabled, disabled, read-only, permission-denied), data (loading, empty, populated,
   error, partial), context (first/middle/last, compact/comfortable, RTL).
3. **State machine** for interactive pieces (states + events), then list only the distinct
   renderings.
4. **UI grammar tree** — the named design-system composition, like a call stack for JSX. Every
   leaf is a real primitive or named slot, never "some div"; conditionals marked `?` with their
   predicate; repeats marked `×`. Missing primitives are named as gaps, not faked.
5. **State matrix** — production components rendered in every state from fixtures on a local
   surface (Storybook, `/showcase`, `/dev/graph`). If you cannot see a permutation, the graph is
   unfinished.

Rules: disabled/unavailable variants keep the same geometry and hierarchy as live ones; optional
slots leave no orphan dividers or empty action rows; tree shape does not change with string length
unless the graph says so; no ad-hoc booleans that are not in the graph. Test: could another agent
rebuild the same UI from only the tree and the matrix?

## Rule 7: Decide What Each Action Means

Before choosing a control, name the **object, scope, and consequence** of every action.

- Pick the control from the data: one of ≤5 options → visible radios/segmented control; 6+ →
  select/combobox; binary setting that applies immediately → switch; anything needing explicit
  save or helper text → checkbox/permission row; 2–7 exclusive view options → toggle group.
- Settle **reversibility** first; it decides the safeguard. Routine reversible actions get undo,
  not confirmation. Uncommon irreversible actions get a confirmation that names the action and the
  consequence ("Delete 3 files?" / "This can't be undone" / buttons "Delete files" · "Keep files",
  never "Are you sure?" with OK/Cancel). Never confirm non-destructive actions.
- Default to the safe and common option; never pre-select the costly one. Present options
  neutrally — order, framing, and count change the choice. Dark patterns are findings.
- Separate destructive from primary actions spatially; never place them adjacent at equal weight.

## Rule 8: Design Every Non-Happy State

Designs that only work with perfect data are not production-ready. Inventory every data source and
interactive surface and mark each of these as designed, missing, or N/A:

| State | Contract |
| --- | --- |
| Idle / first run | Empty state is onboarding: what will appear here, why it's valuable, a clear CTA to create the first item, optionally a template or sample data |
| Loading | Immediate response <400ms; skeleton matching final layout; work indicator on the element, not a blocking overlay for quick ops; honest progress for long work |
| Empty | "Resolved with zero items", distinct from loading and from "no results" (which suggests clearing filters) |
| Error | What happened + why + how to fix, next to the source; preserve user input; one-click retry; never blame the user; the system owns its failures |
| Partial / stale | Keep showing cached content during refresh failures, with a non-blocking notice |
| Permission | Explain what access is needed and how to get it |
| Offline / slow | Queue writes, reconcile on reconnect, surface rejected writes |
| Conflict / concurrency | Detect, explain, offer resolution |
| Success | Confirm, then offer the next action — endings are launchpads, not periods |

Also stress the happy path with realistic worst-case data: long real names, missing avatars, counts
of 0 and 1 ("1 members"), huge numbers, translations ~30% longer, RTL.

## Rule 9: Strong States Make Interfaces Scannable

Status, selection, connection, and permission must be readable in one glance.

- Put status next to the entity name (`Shopify  Connected`), in one word when possible.
- Make positive/connected/allowed states visually loud (filled badge, check, selected row with real
  contrast) — never weak gray-on-gray. Never hide state behind a tooltip or a menu.
- Selected navigation is unmistakable (a full-width pill or equivalent, not a hairline).
- Keep surfaces quiet: color is for state and the single primary action, not decoration.
- Numeric values, checks, badges, and selected rows are the scan anchors; align them consistently
  (labels left, values right; tabular figures).

An example of a fully-specified settings/integration system built on this principle is in
[`references/example-settings-cheatsheet.md`](references/example-settings-cheatsheet.md) — treat
its values as one opinionated sample, not defaults.

## Rule 10: Hierarchy, Density, and Grouping

- **One clear visual priority per view.** Create hierarchy with size, weight, and color — combine
  levers sparingly (large *or* bold *or* dark; all three only for the single most important
  element). De-emphasize labels and metadata; emphasize values.
- Design in grayscale first; add color last. If hierarchy fails without color, it fails.
- **Squint test:** blurred, can you still find the most important element and the groupings?
- **Proximity carries meaning:** related items sit closer than unrelated ones; row gap < group gap
  < section gap. Equal spacing everywhere (the same padding on every axis at every level) means
  nothing reads as grouped.
- Use proximity before containers and hierarchy before labels. Cards only when the content is a
  distinct object; one card = one concept; never nest cards to fake hierarchy. Prefer grouped lists
  with hairline separators over a card per row.
- Borders for structure (dividers, inputs, table cells, selected states); subtle layered shadows
  only where there is a real elevation model.
- Chunk long forms, settings, and lists into labelled groups of ~5–7; a flat 18-item page is a
  finding.
- Density follows the job: daily-use operations tools are dense, quiet, and scannable; do not force
  landing-page composition (hero, big whitespace, big type) onto a tool. Product type sizes stay
  modest (titles ~16–20px, content ~14px); no 24–32px H1s on settings screens.
- Truncate sidebar labels with ellipsis rather than wrapping nav items; long values still have a
  way back to the full text.

## Rule 11: Navigation and Information Architecture

- Users always know where they are, where they can go, and how to get back. A page floating with no
  navigation context is a component demo, not software.
- Global nav: 3–5 bottom tabs on mobile; top nav for 4–7 destinations; sidebar for apps that scale
  to more, with grouped sections and quiet section labels. Hamburgers reduce discoverability —
  reserve them for secondary nav or constrained contexts.
- Local nav: tabs for parallel views at the same level; segmented control for 2–4 tightly related
  views; breadcrumbs in deep hierarchies.
- Utility nav (account, notifications, search, settings, help) is visually separate and quiet;
  trial/upgrade prompts sit pinned in the sidebar footer, not the main canvas.
- Highest-priority items go at the start and end of lists and menus (serial position); the least
  important in the middle. Command search (`⌘K`) for apps with many destinations.
- Rank destinations by frequency; design for the one view where users spend 80% of their time.
- Deep-linkable state: filters, tabs, selection, and pagination survive reload and sharing.

## Rule 12: Forms and Input

- Single column almost always; top-aligned persistent labels; helper text under the label; field
  width reflects expected input length.
- Ask only what is needed now; defer the rest (progressive profiling); never ask for data already
  collected. Smart defaults, autofill, and pre-fill shrink tasks (Parkinson's law).
- Be liberal in what you accept (Postel): trim whitespace, accept pasted and messy formats,
  case-insensitive matching, typo hints (`gmial.com`). Reject only what you truly cannot parse.
- Mark optional fields (not required ones) when most are required.
- Validate inline at the right moment (on blur / after first submit), errors next to the field.
- Quick tasks stay quick: no multi-step flow or confirmation for an action the user expects to be
  instant.

## Rule 13: Flow, Feedback, and Memory

Condensed from the Laws of UX — full build/audit directives in
[`references/laws-of-ux.md`](references/laws-of-ux.md).

- **Feedback within ~400ms** for every action (Doherty). Actions never succeed silently.
- **Fewer choices in view** when speed matters (Hick); highlight the recommended option; enable
  real side-by-side comparison when comparison is the task (choice overload).
- **Recognition over recall:** carry values across steps (summaries, review screens, breadcrumbs,
  visited states); never make users hold information between screens (working memory).
- **Targets:** ≥44px touch, ≥32px pointer; primary actions close to where attention is; edges and
  corners for persistent critical actions (Fitts).
- **Progress:** show step N of M and what remains; make the end visible from the start; save drafts
  so unfinished tasks can resume (goal-gradient, Zeigarnik). Progress is real, never faked.
- **Peak-end:** identify the flow's negative peak (waiting, errors, payment) and defuse it; give
  the ending (confirmation, success, receipt) real care and a next action.
- **Paradox of the active user:** nobody reads docs. The path of least resistance must be the
  correct path; guidance lives in context (empty states, inline hints, examples in inputs); undo
  for accidental destructive clicks.
- **Pareto:** spend design budget on the 20% of features 80% of users touch; keep the long tail
  functional but plain.

Laws conflict (Von Restorff's "stand out" vs. restraint; Hick's "fewer choices" vs. depth).
Resolve by the user's goal in that moment, and say which law you chose and why.

## Rule 14: Onboarding and Activation

- Get users to value as fast as possible; teach the 20% that delivers 80%; one goal per first
  session. Do, don't show — real functionality over a tutorial mode.
- Find the activation ("aha") action that correlates with retention and remove every step between
  signup and it. Show value before asking for commitment.
- Collect only what is needed now; explain why you ask for each field; make optional setup
  skippable; show progress; celebrate completion without overdoing it; always a clear next step.
- Prefer contextual guidance (empty states, first-use hints, sample data) over promotional
  carousels and tours that delay the first useful screen.

## Rule 15: Copy Is Interface

- Clear, concise, consistent, useful, human. Plain language; no jargon; second person; active
  voice.
- Buttons: verb + object, sentence case, specific ("Save API key", "Create project") — never
  "Submit", "OK", "Continue" when a specific label exists.
- One vocabulary: inventory existing nouns and verbs first and reuse them. If it's "Archive" in the
  menu, it isn't "Move to storage" in the toast. One flow uses one set of progression verbs.
- Errors: what happened + why + how to fix. Empty states: what this is + why it's empty + how to
  start. Loading: set expectations. Tone flexes with stakes — light in success and empty states,
  plain and calm in errors and destructive confirmations.
- Numerals for counts ("8 deployments"); `&` only where space-constrained.

## Rule 16: Reuse Components, Maintain a Showcase

Separate views from logic and build reusable components — the product stays visually cohesive
instead of a patchwork of re-implemented buttons.

- Maintain a `/showcase` (or Storybook) page; agents build each UI component there first, render
  every state from fixtures, and only then connect it to the app.
- Consistent visual vocabulary: same color = same function; interactive elements share one
  recognizable style family distinct from static text (similarity). Spacing, radii, icon sizes, and
  stroke weights are consistent across pages.

## Rule 17: Review and Explore Your Taste

- Feedback hierarchy: **value** (does it solve the problem?) → **ease of use** → **delight**. Start
  big-picture before minutiae; match feedback to the stage (exploration vs. final polish).
- Critique the rendered product, never only the code: first impression (what draws the eye
  first — is that right?), usability, hierarchy, consistency, accessibility.
- Be specific ("the CTA competes with the navigation"), explain why (cite the principle or law),
  propose the alternative, and acknowledge what works.
- Taste is trained: reflect on your own reactions to products, use many products, try things and
  reflect. Engineers can tell when a design doesn't work but lack the solution library — build it
  with reps. Without a designer, put a design in the middle and critique it hard until it's good.
- Senior review of every shipped screen is a legitimate quality bar.

### Review output

Emit findings tagged by the principle or law so the issue → principle → fix mapping is reviewable:

```
components/onboarding/steps.tsx:12 [HICK] 8 options shown at once, no recommended option
components/onboarding/steps.tsx:47 [GOAL-GRADIENT] no step indicator; user can't see the end
app/checkout/form.tsx:38 [PARKINSON] asks for address already collected in step 1
components/settings.tsx:91 [PROXIMITY] save button equidistant from two unrelated groups
```

Quick pass first: (a) one obvious path to the primary goal, no dead ends? (b) any decision asking
to compare >~7 alternatives without tooling? (c) any interaction >400ms with no working state?
(d) consistent visual system (spacing, color roles, target sizes)? Then the category passes, then
walk the primary journey end to end for the peak and the ending.

## Anti-Patterns

- Spot-fixing feedback without revisiting constraints; "make X more prominent" prompting.
- Iterating only in the codebase from the first agent draft.
- Recreating a screenshot with raw divs; one mega-component with ten booleans.
- "I'll add hover/empty/error later."
- Different layout for enabled vs. disabled; hidden optional chrome that leaves its divider.
- Inventing a card/row/button the design system already has.
- Every block in a card; identical icon-title-description tiles; equal spacing everywhere.
- Invented vanity metrics, rainbow charts, gradients and glows in tools.
- Confirmation dialogs on routine actions; success reported via modal.
- Status hidden in tooltips; gray success badges.

## Done

Constraints were written down and the design satisfies them as a whole; anything unnecessary was
removed; the design graph, grammar tree, and state matrix exist and every state renders from
fixtures; each action's consequence and reversibility is settled; every non-happy state is
designed; it was evaluated with real data on a preview deploy; and remaining papercuts are logged.
