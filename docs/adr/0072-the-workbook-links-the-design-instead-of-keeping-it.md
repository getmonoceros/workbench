# ADR 0072: The Workbook links the design instead of keeping it

- Status: accepted
- Date: 2026-12-02
- Relates to: [ADR 0058](0058-the-design-is-read-per-plan-and-kept-next-to-it.md)
  (the design is read per plan and kept out of the repository; this extends it
  to the Workbook and to Claude Design artifacts),
  [ADR 0068](0068-the-discovery-is-a-workbench-feature.md) (the discovery and
  its Workbook as a workbench feature)

## Context

The Workbook's design skill took the generated prototype into the Workbook:
its files under `.workbook/prototypes/<name>/` and the tokens into
`design-system.yml`. Two things showed that this was the wrong place.

The quality comes from the design tool. A prototype that Claude Code generated
from the design brief came out dated; the same brief in Claude Design came out
as intended, and Figma will be no different. Iteration therefore happens in the
tool, and a copy in the Workbook is a second version that drifts away from it.
ADR 0058 had already rejected exactly that copy for the project repository.

Claude Design moved into Claude: a design is now an artifact of type "Design"
(`claude.ai/artifact/<id>`), and standalone Claude Design (`claude.ai/design`)
closes on 14 December 2026. The roles knew only the standalone hosts and filed
an artifact link under "anything else". A real artifact holds one file per
artboard (`project/<name>.dc.html`), an index of them (`project/canvas.json`)
and its tokens (`project/tokens.css`); the anchor in a shared link (`#page-…`)
is a view position, not an artboard. A Claude Code session in a workbench reads
those files with its Artifact tool.

## Decision

The design lives in its tool. The Workbook keeps three things about it:

- **The link**, as `prototype` in `design.md`: a Claude Design artifact or a
  Figma file, without query and fragment. A `?sk=` share key opens the design to
  anyone who holds it and never goes into a file.
- **Which artboards show which key screen**, as `frames="…"` on each `:::screen`:
  Claude Design artboards by file name, Figma frames by node id. A story's
  `design` field names the screen, so a story resolves to its artboards.
- **A copy of the tokens** in `design-system.yml`, with the link as `source`
  and the tool's `version`. It is for reading; it is taken again as a whole when
  the design changes in the tool, never edited, and nothing is built against it.

Whoever builds a story reads its screens from the tool, through the tool made
for the source: the Artifact tool for a Claude Design artifact, the workbench's
`figma` MCP server for Figma. The roles' planner saves them next to the plan as
ADR 0058 describes; the development flow without the roles reads them the same
way and stops when it cannot. Nothing ever flows from the Workbook back into the
tool.

A prototype from a tool without a reader is the one exception: an unpacked
static export under `prototypes/<name>/`, served by the Workbook app, which reloads it
when its files change.

## Consequences

There is no second copy of the screens to drift, and a design changed in the
tool reaches the next story without anyone carrying it over. The cost is the
same as in ADR 0058: building a screen needs access to the tool, in a Claude
Code session for Claude Design, and fails loudly without it.

`design-system.yml` can be behind the tool. That costs reading comfort, not a
wrong build, and the version tells the design skill whether to take it again.

`.dc.html` files are Claude Design's own format with placeholders and a runtime;
they serve as a reference for markup, copy and tokens, not as a page to open.
