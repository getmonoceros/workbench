# Templates: design.md and design-system.yml

Replace every `{...}` hint. Headings, labels and prose are written in the output
language; the English text below gives the meaning, not the literal words. Field
names and directive names stay as they are.

## `design.md`

```markdown
---
id: design
type: design
title: {"Design" in the output language}
owner: {handle}
prototype: {link of the generated design, without query and fragment}
---

{Design goal (north star): one sentence, which feeling or outcome the design must
achieve.}

## {Brand personality and tone}

:::trait[{Trait 1}]{#{trait-slug}}
{How the app feels and sounds here, and why.}
:::

## {Design principles}

:::principle[{Principle 1}]{#{principle-slug}}
{What it asks of the interface, and from which persona need it comes.}
:::

## {Visual direction}

{Imagery, typography and form as a mood, in a few sentences. An existing brand is
described here.}

:::palette[{Palette}]{#{palette-slug}}
{Colour words and their roles: which one is the ground, the accent, the text, a
state. Mood, never values.}
:::

## {Key screens}

:::screen[{Screen 1}]{#{screen-slug} frames="{artboards or frames, once linked}"}
{What the screen is for, from which journey, and what it shows.}
:::

## {Interaction and platform}

{Platform and interaction as prose: mobile-first or desktop, PWA, offline, the
one-tap actions, and from which journey or persona each comes.}

## {Accessibility}

:::requirement[{Requirement 1}]{#{requirement-slug}}
{What has to hold, and for whom it matters.}
:::

## {What the generation should deliver}

{A design system as tokens and components, a hi-fi prototype of the key screens
named above, as code. Once it exists, the tool it lives in (Claude Design,
Figma).}
```

Rules:

- **The lead paragraph is the north star**, before the first `##`, no heading.
- **Seven sections in this order**, each with its heading in the output language.
  Each section holds prose and at most one kind of directive: the viewer renders a
  section by the first kind it finds in it.
- **`prototype`** only once the design has a link: a Claude Design artifact
  (`https://claude.ai/artifact/<id>`) or a Figma file, never with `?sk=…` or
  `#…`. An exported prototype without a reader is the one exception:
  `prototypes/{name}`, once `prototypes/{name}/index.html` exists.
- **`frames`** on a screen only once the design is linked: the artboards (Claude
  Design, file name without `.dc.html`) or frames (Figma, node id) that show the
  screen, comma-separated, desktop before mobile. Leave it out before.
- **One palette block**, colour words and roles. No hex codes, no font sizes, no
  spacing values: those live in `design-system.yml`, and nothing ties the two
  together.
- **Screen ids are the bridge** to stories (`design: screen-editor`). Slug them
  short and speaking; they stay when the title changes.
- **Interaction and platform** is prose by default. When it holds several
  separate decisions worth commenting on one by one, write them as
  `:::principle[...]{#id}` blocks instead; their ids are unique across the whole
  file, together with the design principles.
- **Degree, not absoluteness** in every section.

## `design-system.yml` (only from a linked design)

```yaml
type: design-system
owner: {handle}
design: design
source: {the design's link, as in design.md}
version: "{the version the tool reports for what you read}"
components: [{artboards or frames that show the components, overview first}]
colors:
  - { role: {token role}, value: "{value as generated}", note: {what the generation says it is for} }
typography:
  families:
    - { role: {e.g. body}, stack: "{font stack as generated}" }
  scale:
    - { step: {e.g. h1}, size: "{size}", weight: {weight}, lineHeight: {line height} }
spacing:
  - { step: "{step}", value: "{value}" }
radius:
  - { step: {step}, value: "{value}" }
```

Rules:

- **Every value comes from the tool's tokens**, verbatim. A group the tool does
  not have is left out; nothing is filled in. `version` only when the tool
  reports one.
- `note` is optional: write it only where the generation names the purpose, in
  the output language. `weight` and `lineHeight` likewise, only when generated.
- Quote every value with `#`, `:` or a comma in it, and every `size` and spacing
  value.
- No `id` and no `title`: the filename is the id. `design: design` is the only
  link back, entity to entity.
- Components, shadows and non-colour states stay in the tool; this file
  carries the four groups above and nothing else. `components` only points to
  where the tool shows them: artboards by file name without `.dc.html`, frames
  by node id. Left out when the tool has no such artboard or frame.
