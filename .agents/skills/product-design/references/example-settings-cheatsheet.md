# Example: Settings / Integrations UI Cheatsheet

Reference for `product-design` Rule 9. Source: @_heyrico, "Apps design UI Cheatsheet". One fully
specified, opinionated system for SaaS settings, integrations, connected accounts, permissions,
and sidebar dashboards. **Use it as a worked example of "strong states make settings easier to
scan"**, or adopt it wholesale only when a project has no design system of its own. A project's
existing tokens always win.

## Typography (Inter)

| Role | Size / line-height | Weight |
|---|---|---|
| Titles | 16 / 20px | Medium |
| Labels | 13 / 16px | Medium |
| Body | 14px | Regular |

Hierarchy comes from size + weight + color, not extra families. No 24–32px H1s on settings screens.

## Color

| Token | Value | Use |
|---|---|---|
| Text default | `#333333` | Titles, primary labels, values |
| Text subtle | `#777777` | Descriptions, helper copy, sidebar section headers |
| Badge fill | `#CAFACE` | Connected / success / positive |
| Badge text | `#15B042` | Text in success badge |
| Switch on | `#0077E6` | Active toggle |
| Link | link blue | Store domains, external IDs |
| Canvas | white | Main content |
| Sidebar | very light gray | Navigation column |
| Selected nav | slightly darker gray pill | Current section |

Color is for state (connected, selected, upgrade), not decoration. No pure black body text; no
mid-gray titles.

## Components

- **Buttons:** 32px high, 10px radius. Primary: solid black, white label. Secondary: light gray fill
  or hairline border, same size.
- **Rows:** data rows 40px, account rows 44px; icon + label left, value/URL right; hairline dividers;
  outer container with large radius and a light border.
- **Badge:** 20px high, 6px radius, `#CAFACE` / `#15B042`, 13/16 Medium, directly after the entity
  title, one word (Connected, Active, Synced).
- **Switch:** 24×14px track, 10px thumb, on `#0077E6`. Binary settings only — permission rows use a
  check + helper text, not switches.

## Layout (connected-app detail)

1. **Sidebar:** workspace mark + name + chevron; quick-actions search with `K` hint; primary nav;
   selected item as a full-width gray pill; grouped sections with quiet small labels; one colored
   icon per row; footer with progress ("Getting started 1 of 5"), trial chip, Upgrade button.
2. **Main column:** breadcrumb `Apps / {App}`; rounded app icon; title (16/20 Medium) + status badge
   on one line; one-line subtle description; optional soft banner; **Data sync** card (40px rows,
   numeric values right); **Stores/accounts** list (44px rows, mark + name + link); nested
   **permissions** card: short title, one-line subtle helper, trailing green check.

Generous whitespace, rounded cards, border + light fill, no heavy shadows.

## Rules

- Selected nav, connected badge, permission checks, and sync values are the scan anchors.
- Never bury status in a tooltip or a menu; put it next to the name.
- External links stay blue and distinct from body text.
- Truncate long sidebar labels; never wrap nav items to two lines.
- Trial/upgrade is pinned to the sidebar footer, high contrast, not in the canvas.
- Don't: mix typefaces, use weak gray success badges, use 8px/16px button radii, pack settings into
  an ungrouped dense table, hide connection state behind a menu.

```css
:root {
  --font: Inter, system-ui, sans-serif;
  --title: 500 16px/20px var(--font);
  --label: 500 13px/16px var(--font);
  --body: 400 14px/1.4 var(--font);
  --text: #333333;
  --subtle: #777777;
  --badge-bg: #CAFACE;
  --badge-fg: #15B042;
  --switch-on: #0077E6;
  --btn-h: 32px;
  --btn-r: 10px;
  --row-data: 40px;
  --row-store: 44px;
  --badge-h: 20px;
  --badge-r: 6px;
  --switch-w: 24px;
  --switch-h: 14px;
  --switch-thumb: 10px;
}
```
