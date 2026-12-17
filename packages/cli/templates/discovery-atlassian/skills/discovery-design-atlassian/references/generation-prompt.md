# Template: Generation prompt

The skill fills this template in at the end: replace `{{PRODUCTNAME}}` with the
product name, `{{JOURNEYS}}` with one line per journey (its title and the link to
its page, or the file path without Confluence), and `{{DESIGN_BRIEF}}` with the
full content of the design brief you created. Output the result as a **code block** so the user can copy it with a
single click and paste it into Claude Design (or Figma Make).

Product specifics (palette, screens, platform) come from the embedded design
brief - so the template stays generic.

---

You are designing a design system and a hi-fi prototype for {{PRODUCTNAME}}.
The basis is the design brief below; stick to the north star, tone, and design
principles.

Proceed in two steps:

1. Establish the design system first. Tokens: color palette including state
   colors, typography scale, spacing, radii, shadows. Plus a core component set:
   buttons, input fields, cards, lists, navigation, status/badge elements, empty
   states. The system carries the brand personality from the design brief.
2. Build the hi-fi prototype of the key screens on top of it. Each screen uses
   only the system, so everything stays consistent.

Stick to:

- The platform, interaction, and accessibility requirements of the design brief;
  contrast at least AA and state never by color alone as a baseline.
- The imagery described in the design brief; use placeholder images.

Make the journeys work:

- If you can open the user journeys listed below, read them before you design.
  Every journey with a key screen can be clicked through in the prototype, from
  its first step to its last.
- Invent no features. When a journey lacks something the prototype needs, leave
  it out of the prototype and name it at the end.

Deliverable, in this design tool and nowhere else:

- One design that holds the design system, every key screen and the clickable
  prototype. Its link is the result.
- The tokens in one file or variable set of that design (`tokens.css` with CSS
  custom properties where the tool holds files), each token named by its role.
- Write nothing into the project folder: no code, no copy of the prototype, also
  when the design brief asks for code. The design is the only version; a copy
  would go stale with the next change.
- Only if this tool cannot give a link to the design: export the prototype as
  static HTML that opens from one `index.html` without a build step.

User journeys:

{{JOURNEYS}}

Design Brief:

{{DESIGN_BRIEF}}
