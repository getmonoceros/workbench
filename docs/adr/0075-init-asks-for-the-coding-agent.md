# ADR 0075: A coding agent is marked in its descriptor, and `init` asks for one

- Status: accepted
- Date: 2026-12-07
- Implements: #171
- Relates to: [ADR 0019](0019-component-taxonomy-service-feature-dependency.md)
  (what a feature is), [ADR 0057](0057-a-workbench-template-is-a-prepared-yml.md)
  (templates, and the prompt read off the written file),
  [ADR 0067](0067-one-role-feature-for-every-coding-agent.md) (the roles serve
  every agent)

## Context

Every shipped template carried Claude Code. A team on OpenCode or Copilot
started from one, removed Claude by hand and added its own agent, and a
builder's own template fixed the agent of whoever wrote it. Since ADR 0067 the
roles, and since ADR 0068 the discovery, serve all three agents, so nothing in
a template depends on which one it is.

The CLI had no way to tell which features are coding agents. The only list was
the roles' own, hardcoded, and a team's own feature (#167) could not say it is
one.

## Decision

**A coding agent says so in its descriptor**: `feature.codingAgent: true` on
`claude-code`, `opencode` and `copilot`. It stays a feature in the sense of
ADR 0019, not a category of its own. The marker is CLI-side and does not go
into the published feature manifest. Rovo Dev is no agent feature: it is an
option of `atlassian`.

**`init` asks for the coding agent when the yml it wrote has none.** There is
no template setting for it. Whether to ask is read off the finished file, the
same way ADR 0057 reads the credentials to ask for, so a template, the
`--with-*` flags and the two combined count alike: an agent in any of them
answers the question, and a builder's template gets it by leaving the agent
out. The question offers every marked feature and takes several answers.

The answer goes through `runAddFeature`, the path `--with-features` takes. An
agent chosen here is the same entry as one added by hand, with the
descriptor's option defaults and its lines in the `roles:` block of
`agent-roles`. The question comes before the credentials, so the chosen
agent's key and role settings are asked with the rest.

Like every `init` question it is never a gate: `--yes`, or a stdin or stdout
that is not a terminal, asks nothing, and an empty answer is valid. Without an
agent, `init` ends with the `add-feature` commands that add one.

**The shipped templates carry no agent.** `agent-github` and
`discovery-atlassian` keep `agent-roles` without a `roles:` block; the agent
added at init writes it.

## Consequences

- The roles keep their own list of agents, because what they know per agent
  (the role files, the model names they accept) is not in the descriptor. A
  test pins that the marked features and that list are the same set. A team's
  own agent marked `codingAgent` would be offered and get no roles; deriving
  the per-agent knowledge from the descriptor is a separate step.
- A plain `init` without flags asks too, since its yml has no agent.
- A yml that only ever wanted no agent gets the question once, answered with
  Enter.
