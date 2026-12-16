---
name: "frontend-code"
description: "Write and review frontend code (React + TypeScript, any meta-framework) for state ownership, effects, component APIs, design-system reuse, semantic HTML and accessibility, forms, data states, performance, motion implementation, and mobile-web behavior. Use for components, hooks, pages, styles, and UI code review. Pair with `code-quality` for architecture and TypeScript boundaries; `product-design` / `visual-design` decide what to build, this skill decides how the code is written."
---

# Frontend Code

`code-quality` owns repository-wide architecture and TypeScript boundaries. This skill owns UI
code. It does not choose the design: `product-design` (app screens) and `visual-design` (landing
pages, high-touch moments) decide what the interface should be; this skill makes the code that
renders it correct, accessible, and cheap to run. The project's component system is
`client/components/` with design tokens in `client/styles.css`; every screen composes it.

## Workflow

1. **Stack sniff.** Read `package.json`, the styling setup, the component library, token files,
   and any `DESIGN.md` / design-system doc before writing. The detected stack wins over every
   default here; write every fix in the project's own idiom.
2. Find the current component, hook, and `client/components/` pattern before adding another one. Search
   the registry/exports first; compose before you create.
3. Decide which layer owns static composition, interactive state, and browser effects.
4. Model every state (loading, empty, error, partial, offline, disabled) as data before writing
   markup. If the design has a state graph (see `product-design`), every state in it must be
   reachable from fixtures.
5. Verify the rendered result, not just the source: run it, look at it at the widths it ships at,
   operate it with a keyboard. Run targeted tests proportional to the change.

# Part 1: Component and State Code

## Rule 1: Keep Static Work Static

- Keep routing, static content, and server-known data in the server/static layer.
- Hydrate the smallest interactive island that needs interaction or browser state.
- Do not move static composition into client components merely to reuse a wrapper.

## Rule 2: Give State One Owner

- Derive values instead of synchronizing copies with effects.
- Do not mirror query, prop, form, or context state into another `useState`.
- Use refs for imperative values that do not affect rendering.
- Subscribe to browser APIs and external stores with `useSyncExternalStore` (or the framework's
  external-store primitive), not effect + state copies.
- Model related states as a tagged union; a large coordinated transition set becomes a typed
  reducer or small state machine owned by a focused hook. Booleans like `isLoading && !error &&
  data` are a smell — they permit impossible states.
- **URL is state.** Filters, tabs, pagination, selected item, and expanded panels that a user would
  share or return to belong in the URL (query params), so reload, Back, and deep links work.

## Rule 3: Keep Effects and Memoization Honest

- Keep hook dependency arrays complete.
- Put client fetching and subscriptions in a named feature hook (or the data library), not an
  inline effect that copies a result into state.
- Memoize only when computation cost or reference identity is measured to matter.
- Use CSS media queries for presentation preferences (reduced motion, color scheme, hover
  capability) when no JavaScript state is required.
- Do not give a persistent animated surface a key that changes per step: it remounts and drops its
  exit animation.

## Rule 4: Split Components by Responsibility

- Named exports, kebab-case filenames, PascalCase components, `use`-prefixed hooks.
- One exported component per file; tightly coupled unexported helpers may live beside it.
- Split when a file owns unrelated state, effects, or UI responsibilities — line count alone is not
  a finding.
- Separate data from presentation: a container hook resolves `loading | error | empty | data`;
  the view renders a resolved shape.
- Prefer composition over configuration: `<Card><CardHeader/>…</Card>` beats a `Card` with ten
  layout props. One mega-component with many booleans is a missing composition tree.
- Derive primitive props from their source types instead of redeclaring parallel interfaces.
- Hooks are unconditional; props are never mutated.
- Repeated copy, options, and nav items are data mapped to markup.
- A gate that joins several conditions inline in a prop is reachable only by rendering; extract it
  to a named predicate and pass the boolean so it has a unit test (additive class composition is
  exempt).

## Rule 5: Styling Mechanics

- Compose conditional classes with the project's class-merge helper (`cn()` = clsx +
  tailwind-merge); never template-literal ternaries.
- Use semantic tokens (`bg-background`, `text-muted-foreground`, `--color-text-secondary`), never
  raw palette values or hex in components. No manual `dark:` color overrides when semantic tokens
  exist. A token is only used in its role — never borrow a border token for text because the value
  matches today.
- Prefer scale tokens; arbitrary values only when the design has no equivalent, and a recurring
  in-between value becomes a named step.
- `className` on a primitive is for layout (margin, width, grid placement), not for overriding its
  chrome (color, radius, typography, focus ring, padding).
- Layout: `flex`/`grid` + `gap`, not `space-x/y` or sibling margins. `size-*` when width = height.
  Flex children that hold text need `min-w-0` to truncate.
- Static inline style objects become utility classes.
- Named z-index scale; overlay primitives manage their own stacking — no ad-hoc `z-[9999]`.
- Full-height layouts use `dvh`/`svh`, never `h-screen`/`100vh` (mobile browser chrome).

# Part 2: Design-System Reuse

`client/components/` is the component system; every app and feature composes it. A control, surface, or
hook that already exists there is never rebuilt in a consumer.

## Evidence

- Search `client/components/` exports (or the component registry, e.g. `npx shadcn@latest search`)
  before claiming something exists or doesn't. Name only real exports, by exact import path.
- Mechanical violations belong in lint, not review: raw `<button>`; raw colour, type, shadow, or
  radius values; raw `z-index`; hand-rolled focus rings; static inline styles; inline behavior
  gates. Do not repeat lint.

## Rules

1. **Do not rebuild a shipped component.** Dialogs, drawers, sheets, popovers, tooltips, menus,
   toasts, spinners, checkbox, textarea, badge, avatar, accordion, carousel, copy button, field
   error text, scroll fades, cards with layout invariants (height caps, pinned footers). Name the
   export and import path.
2. **Do not rebuild a shipped hook.** Media queries, reduced motion, element size, scroll edges,
   visibility, theme, object URLs, share, file drop, listbox keyboard navigation.
3. **Use accessible primitives for anything with keyboard or focus behavior** (Radix, Base UI,
   React Aria, or the project's equivalent). Never hand-roll focus trapping, roving tabindex, or
   menu keyboard handling. Never mix primitive systems within one interaction surface.
4. **Use built-in variants before custom styles.** A wrapper that only adds a missing variant,
   size, or slot should become that prop upstream — report it as `minor`.
5. **Shared pieces live in shared packages.** A generic control with no domain logic belongs in
   `client/components/` with a story/showcase entry, not in an app. A second feature re-implementing what
   another has (formatters, fieldsets, notices) gets consolidated; pick one as the reference look.
6. **Build components in isolation first.** New primitives are built and exercised on a
   showcase/Storybook page with every state rendered from fixtures before they are mounted in the
   app. A matrix page renders production components, never restyled dummies.

Do not flag: code inside `client/components/` defining the primitive; domain wrappers that add data,
routing, or copy; one-off page layout with no interactive behavior; tests, stories, fixtures.
Severity: `major` = reimplements a shipped component/hook or misplaces a shared piece; `minor` = a
prop gap or a chrome override with an exported alternative.

# Part 3: Semantics and Accessibility

## Rule 6: Native Elements First

- `<button>` for actions, `<a href>` / router `Link` for navigation (Cmd/Ctrl/middle-click must
  work). Never `<div onClick>` / `<span onClick>`.
- Use semantic HTML (`button`, `a`, `label`, `table`, `ul/ol`, landmarks) before ARIA. If a role is
  used, its required attributes are present. No `tabindex` > 0.
- Headings are hierarchical and never skip levels; include a skip link to main content;
  `scroll-margin-top` on anchor targets under sticky headers.
- Images have `alt` (`alt=""` if decorative); decorative icons are `aria-hidden`.
- Icon-only buttons have `aria-label`. Links have meaningful text (no "click here").
- Async updates (toasts, validation, streamed content) are announced via `aria-live="polite"`
  without re-announcing every token.
- Disabled means unavailable: native `disabled` for unavailable controls; `aria-disabled` only when
  it must stay focusable, with behavior blocked in code.
- Wrap brand names, code tokens, and identifiers in `translate="no"`; set `lang` and `dir`; wrap
  mixed-direction values in `<bdi>`.

## Rule 7: Focus

- Every interactive element has a visible `:focus-visible` indicator (not bare `:focus`), reaching
  3:1 against adjacent colors. Never `outline: none` without a replacement.
- `:focus-within` for compound controls.
- Sticky headers, footers, and overlays must not cover the focused element; focus rings must not
  be clipped by `overflow: hidden` parents.
- Dialogs set initial focus, trap focus while open, close on Escape, and restore focus to the
  trigger. Opening a dialog must not scroll the page.
- Route changes, validation, removed controls, and streamed updates must not lose focus or steal it
  while the user is typing. `autoFocus` sparingly — desktop only, one primary input.

## Rule 8: Forms

- Every input has a persistent label (`<label htmlFor>` or wrapping) — never placeholder-only.
  Label + control share one hit target for checkboxes/radios.
- Correct `type` and `inputmode`; meaningful `name` and `autocomplete`. `spellCheck={false}` and
  `autocapitalize="none"` on emails, codes, usernames.
- Never block paste.
- Errors render inline next to the field, are connected with `aria-describedby`, and set
  `aria-invalid`. On submit, focus the first error.
- Submit stays enabled until the request starts; then shows progress and blocks double-submit.
  Drafts are preserved on error — never clear a form because the server failed.
- Warn before navigating away with unsaved changes.
- Inputs are ≥16px font on mobile (iOS zooms otherwise) — fix the font size, never disable zoom.

# Part 4: Content, Data States, and Robustness

## Rule 9: Every Data Surface Has All Its States

- Loading ≠ empty. Empty means "resolved with zero items". Check loading, error, and hydration
  before list length; never flash "No items yet" while the first fetch resolves.
- Refetches keep stale content: render cached data with a non-blocking error + retry, use a
  background indicator for revalidation, not a full-screen spinner.
- Skeletons match the final layout and reserve its space (no layout shift). A spinner on the
  element that is working beats a blocking overlay for quick operations.
- Empty states say why it is empty and offer the next action. Error states name the cause, offer
  one-click recovery, and never blame the user.
- Optimistic UI for likely-to-succeed actions, with reconciliation and visible rollback on
  rejection — never swallow a rejected write.
- Stale responses must never overwrite the result of a newer user action (abort or ignore
  superseded requests).
- Destructive actions get a confirmation that names the consequence, or an undo window — never
  immediate and silent.

## Rule 10: Handle Real Content

- Text containers handle long content: `truncate`, `line-clamp-*`, or `break-words`; a truncated
  value has a way back to the full text (tooltip, expand, detail view).
- Anticipate short, average, and very long user-generated values, empty strings, missing optional
  fields, counts of 0/1/many (pluralization), huge numbers, and RTL. Test with realistic worst-case
  data (long real names, long emails, missing avatars), not `aaaa…`.
- Budget ~30–40% extra width for translations; no fixed widths on text containers.
- Dates, times, numbers, and currency use `Intl.*`, never hand-built formats. Detect language from
  `Accept-Language` / `navigator.languages`, not IP.
- `tabular-nums` on timers, counters, prices, and numeric columns.
- Rendered strings use typographic punctuation: `…` not `...`, curly quotes, en dash for ranges,
  non-breaking spaces in `10 MB` / `⌘ K`. Loading labels end with `…`. Code keeps straight quotes.

## Rule 11: Hydration Safety

- Controlled inputs need `onChange` (or use `defaultValue`).
- Guard date/time/locale-dependent rendering against server/client mismatch.
- `suppressHydrationWarning` only where truly needed.

# Part 5: Performance

- Animate only compositor properties (`transform`, `opacity`). Never animate layout (`width`,
  `height`, `top`, `left`, `margin`, `padding`) on meaningful surfaces; use FLIP or the View
  Transition API for layout-like changes.
- Never `transition: all` — list the properties.
- No layout reads in render; batch DOM reads before writes; never interleave them in a frame.
- Do not drive animation from `scroll` events; use `IntersectionObserver`, scroll timelines, or the
  animation library's scroll primitive. No rAF loop without a stop condition. Pause loops offscreen.
- Virtualize large lists (>~50 rows) or use `content-visibility: auto`.
- Prefer uncontrolled inputs; controlled inputs must be cheap per keystroke.
- Images: explicit `width`/`height` (or aspect ratio) to prevent CLS; `loading="lazy"` below the
  fold; `fetchpriority="high"` on the LCP image. Raster as WebP/AVIF, vectors as SVG, lossless for
  logos and fine text.
- `preconnect` to asset/CDN origins; preload critical fonts with `font-display: swap`.
- Prefer `<video autoplay muted loop playsinline>` over GIF; offer a still under reduced motion.
- Measure before and after (trace, Lighthouse/CWV); a score is evidence, not proof of quality.

# Part 6: Motion Implementation

The design decides whether something animates (see `visual-design` / `product-design`); the code
must do it correctly:

- Honor `prefers-reduced-motion` in the same change that adds motion — reduce to opacity or
  disable; decorative loops stop.
- Interactive state changes use transitions or springs (they retarget when reversed mid-flight);
  keyframes only for one-shot sequences.
- Every animation is interruptible and responds to input mid-flight.
- Correct `transform-origin` (popovers scale from their trigger; modals stay centered). SVG
  transforms go on a `<g>` with `transform-box: fill-box`.
- Entrances use ease-out; never `scale(0)` — start from ~0.95 + opacity 0. Press feedback on
  `:active` (~0.96–0.98 scale). Interaction feedback completes within ~200–300ms.
- Hover effects are gated behind `@media (hover: hover) and (pointer: fine)`; touch users get
  `:active` feedback instead.
- Autoplay motion >5s alongside content needs pause/stop/hide controls.

# Part 7: Mobile Web

A desktop browser in device mode is not a phone; test on hardware before calling mobile done.

- `-webkit-tap-highlight-color: transparent` globally, then give every tappable element its own
  `:active` state.
- `touch-action: manipulation` on tappables; `touch-action: pan-y` on horizontal gesture surfaces.
- `viewport-fit=cover` + `env(safe-area-inset-*)` for full-bleed and fixed elements.
- `overscroll-behavior: contain` in modals, drawers, and sheets.
- `user-select: none` only on drag/gesture surfaces and button labels — never on body text.
- Gestures (drag, swipe, pinch) always have a tap/click and keyboard alternative.
- `<meta name="theme-color">` per color scheme; `color-scheme: dark` on `<html>` for dark themes;
  explicit colors on native `<select>`.
- Never `user-scalable=no` or `maximum-scale=1`.
- Gate by capability (`hover`, `pointer`, `env()`), never user-agent sniffing.

# Part 8: Testing UI

- Test behavior through accessible queries (role, label, text), not implementation details.
- Every state in the design's state graph is reachable from a fixture, a story, or a test.
- Visual and interaction QA of the rendered product across devices follows
  [`references/visual-qa.md`](references/visual-qa.md). It is not a default requirement for
  ordinary UI work.

## Review Output

Group findings by file; one line each, `file:line` first, terse; state the fix when non-obvious.
Severity: `HIGH` = a user cannot complete a task (keyboard trap, unlabeled control, content lost
or clipped at 320px/200% zoom, double submit); `MEDIUM` = breaks the system or a state; `LOW` =
polish. Never approve coverage you did not inspect; report unrun checks as "not verified".

## Done

Static work stays static; each state has one owner; effects and memoization are deliberate; every
interactive element and shared hook comes from `client/components/`; native semantics, focus, and forms
hold; every data state is designed and reachable; motion is compositor-only, interruptible, and
reduced-motion-safe; and the result was looked at rendered, not only read.
