import type { CatalogComponent } from '../catalog/load.js';
import { findMcpConnector } from '../init/mcp-doc.js';
import { matchMonocerosFeature } from '../util/ref.js';

/**
 * The catalog MCP servers a feature needs, from `requires.mcpServers` in its
 * descriptor (ADR 0074): `init` and `add-feature` bring them along, `apply`
 * says when one is missing. Takes a ref or a selector (`atlassian/twg`).
 */
export function requiredMcpServers(
  catalog: ReadonlyMap<string, CatalogComponent>,
  feature: string,
): string[] {
  const name = matchMonocerosFeature(feature)?.name ?? feature.split('/')[0]!;
  const d = catalog.get(name)?.descriptor;
  if (d?.category !== 'feature') return [];
  return [...(d.feature?.requires?.mcpServers ?? [])];
}

/**
 * Whether the yml registers a catalog MCP server, by its name or by the URL the
 * catalog gives it, so an entry the builder named otherwise counts too.
 */
export function registersMcpServer(
  catalog: Map<string, CatalogComponent>,
  mcpServers: readonly { name: string; url?: string }[] | undefined,
  server: string,
): boolean {
  const url = findMcpConnector(catalog, server)?.mcpServer?.url;
  let host: string | undefined;
  try {
    host = url ? new URL(url).host : undefined;
  } catch {
    host = undefined;
  }
  return (mcpServers ?? []).some(
    (s) => s.name === server || (host && (s.url ?? '').includes(host)),
  );
}
