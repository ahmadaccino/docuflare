# Laws of UX — Build and Audit Directives

Reference for `product-design` Rule 13 (and `visual-design` for landing pages). Jon Yablonski's 30
principles from [lawsofux.com](https://lawsofux.com/), made operative. These are evidence-based
heuristics, not physics; several conflict. Resolve conflicts by the user's goal in that moment and
say which law you chose and why.

Modes: **Build** — skim the category matching the surface and apply inline. **Review** — one pass
per category, findings as `file:line [LAW] description`. **Decide** — cite the governing law and
the tradeoff.

## Psychology

| Law | Build it | Audit it |
| --- | --- | --- |
| **Aesthetic-Usability** — pleasing design is perceived as more usable | Polish is a usability feature; keep first and last screens high quality; one ugly screen is a bug | Unstyled/half-styled screens, inconsistent spacing/radii, default browser styles, broken alignment |
| **Cognitive Bias** — mental shortcuts deviate from rational choice | Defaults are decisions: pre-check the safe/common option, never the costly one; present options neutrally; mind anchoring and loss aversion | Sneaky defaults, dark-pattern framing, numbers presented without context that will anchor wrongly |
| **Cognitive Load** — intrinsic (the task) vs extraneous (waste) | Remove extraneous load first; keep the goal on screen; one task per screen/step where possible | Cluttered headers, unlabeled icon buttons, unexplained jargon, decoration competing with content, re-asking known info |
| **Choice Overload** — too many options reduce decision quality | Curate (recommended), filter/search up front, collapse rare options behind "More"; real side-by-side comparison for plans | Unfiltered long lists as primary UI, pricing without comparison, dozens of near-identical dropdown items |
| **Chunking** — meaningful groups scan faster | Group into sections/cards with clear hierarchy; chunk long forms, numbers, lists; consistent chunk labels | Walls of identical items, ungrouped forms, flat 18-item settings pages |
| **Working Memory** — ~4–7 chunks for ~20–30s; recognition beats recall | Breadcrumbs, visited states, persisted form state, summaries carried across steps | Steps requiring remembered values, state lost on navigation, no visited link state |
| **Flow** — immersion when challenge matches skill and feedback is constant | Immediate unambiguous feedback; no dead ends; keyboard support; progressive disclosure for novices *and* shortcuts for experts | Silent success, dead ends, blocking modals mid-task, no Enter handling, jargon or patronizing hand-holding |
| **Selective Attention** — users filter to their goal | One visual priority per view; don't style content like ads; pair significant changes with a strong cue; avoid simultaneous competing changes | Many equally loud CTAs/alerts, ad-shaped slots, important changes signaled only by subtle style shifts |
| **Mental Model** — users apply models from similar systems | Follow platform and domain conventions precisely (close top-right/Esc, explicit save, links look like links, switches look like switches) | Inverted conventions, surprising behavior (no paste, "delete" that archives silently), icons against platform meaning |

## Usability

| Law | Build it | Audit it |
| --- | --- | --- |
| **Doherty Threshold** — <~400ms keeps users interacting | Respond <400ms; otherwise show a working state immediately (optimistic UI, skeleton, element spinner); stream content; progress bars make waits tolerable | Blocking loads, no loading states, click-to-change delay, lying progress, double submits, >1s spinners for local ops |
| **Fitts's Law** — acquisition time grows with distance, shrinks with size | ≥44px touch, ≥32px pointer; separate destructive from critical; primary actions near the task; edges/corners for persistent actions | Tiny targets, adjacent targets without spacing, primary CTA far from task, danger next to safe |
| **Hick's Law** — decision time grows with number/complexity of choices | Minimize choices in view by removing or deferring; break complex decisions into steps; highlight the recommendation; no cryptic minimalism | Feature-soup toolbars, 15 top-level nav items, commitment before value, no primary/secondary distinction |
| **Jakob's Law** — users expect your product to work like others | Copy category-leader conventions for nav, search, checkout, login, errors; ease in redesigns | Novel patterns where a standard exists, renamed familiar concepts, unexplained convention breaks |
| **Miller's Law** — ~7±2 items; a heuristic, not a cap | Use it to justify grouping into ~5–7 chunks, never to cram to 9; experts hold more than novices | Flat lists of 10+ that could be grouped, 8+ ungrouped nav items |
| **Occam's Razor** — fewer elements wins when results are equal | Remove until removing more breaks function; add only with evidence | Duplicate paths, decorative non-information, redundant labels, dead buttons, marketing copy in tooling |
| **Paradox of the Active User** — nobody reads the manual | Path of least resistance is correct; safe defaults; forgiving undo; guidance in context | Dead-end empty states, undecodable jargon, doc-dependent features, no undo for destructive actions |
| **Pareto Principle** — ~80% of effects from ~20% of causes | Spend design budget on the features most users touch; polish the happy path; keep the tail plain | Elaborate rare flows while the primary flow is rough; onboarding teaching the tail first |
| **Parkinson's Law** — tasks expand to fill available time | Autofill, saved data, smart defaults; instant tasks stay instant; compress multi-screen tasks | Mandatory multi-step quick actions, re-asking known data, confirmations on non-destructive actions |
| **Peak-End Rule** — experiences judged by peak and end | Design the emotional peak to delight; defuse the negative peak (waits, errors, payment); give endings brand care and a next action | Generic success modals, blaming errors, dead-end endings, unmitigated negative peaks |
| **Postel's Law** — liberal in what you accept, conservative in what you send | Accept messy input (whitespace, case, formats, paste); acknowledge any input immediately; emit clean, consistent output; design for empty, long, offline, zoom, screen readers | Inputs rejecting valid-but-messy data, unhandled edge lengths, no timeout/offline handling |
| **Tesler's Law** — irreducible complexity; someone must absorb it | Move it into the system: defaults, remembered preferences, inference, one-click retry; don't delete function to look simple | Manual steps the system could do, configuration it could infer, "simple" UI that secretly lacks function |
| **Zeigarnik Effect** — unfinished tasks stick in memory | Clear progress ("1 of 4"), drafts, resumable states; signal more exists without manipulation | No progress on multi-step flows, vanishing drafts, no resume affordance, no terminal state |

## Influencing Behavior

| Law | Build it | Audit it |
| --- | --- | --- |
| **Goal-Gradient** — people accelerate near a goal | Show progress wherever it exists; make the end visible from the start; honest head starts only | Long flows without progress, unknown total steps, resetting progress |
| **Serial Position** — first and last items remembered best | Key actions at the start and end of navs and lists; least important in the middle | Critical actions buried mid-list, cart/search mid-nav |
| **Von Restorff (Isolation)** — the different item is remembered | Exactly one thing stands out per view; restraint elsewhere; never color alone (add shape/icon/weight); never motion alone | Multiple accent CTAs, accent everywhere, importance by hue only, blinking/pulsing elements |

## Gestalt

| Law | Build it | Audit it |
| --- | --- | --- |
| **Proximity** — near = grouped | Tight spacing within groups, clearly larger gaps between; labels closer to their control than to neighbors | Equal gaps everywhere; titles as close to the previous card as their own |
| **Similarity** — similar = related | One visual vocabulary: same color = same function; interactive elements share one style family distinct from static text | Every card styled differently, N button colors, links that look like body text, inconsistent icon strokes |
| **Common Region** — shared bounded area = group | Borders/fills/cards bind related items; the primary action sits inside the region it acts on; one card = one concept | Toolbars floating unbound from their content, related elements split across surfaces |
| **Prägnanz** — ambiguous forms read as the simplest form | Align to a visible grid; whole, consistent shapes; simplify form, not function | Jagged/overlapping layouts, noisy backgrounds behind content, compositions that take effort to parse |
| **Uniform Connectedness** — connected = related (strongest cue) | Connectors where relationships must not be misread: step lines, label-to-control, framed option groups | Labels far from their options, broken step connectors, relations signaled only by color matching |

## Priority by Task Type

| Task | Laws that matter most |
| --- | --- |
| Forms & inputs | Hick, Cognitive Load, Chunking, Fitts, Parkinson, Postel, Proximity |
| Navigation & IA | Hick, Miller, Jakob, Serial Position, Similarity, Common Region |
| Dashboards & data | Cognitive Load, Chunking, Working Memory, Prägnanz, Common Region |
| Checkout & flows | Doherty, Parkinson, Goal-Gradient, Zeigarnik, Peak-End, Tesler |
| Onboarding | Paradox of the Active User, Hick, Goal-Gradient, Tesler, Jakob |
| Landing & marketing | Aesthetic-Usability, Von Restorff, Peak-End, Selective Attention, Pareto |
| Error & empty states | Postel, Paradox of the Active User, Cognitive Load, Peak-End, Doherty |

## Audit Workflow

1. **Quick pass — four questions.** (a) One obvious path to the primary goal, no dead ends? (b) Any
   decision comparing >~7 alternatives without tooling? (c) Any interaction >400ms with no working
   state? (d) Consistent visual system (spacing, color roles, target sizes)?
2. **Category passes** — check every *Audit it* cell against the actual code; group by law.
3. **Emotional pass** — walk the primary journey end to end: find the peak and the ending; check
   they're designed, progress is visible, and the ending offers the next action.
4. **Emit findings** tagged by law; fix the task-type priority laws first, then perception-level
   refinements.
