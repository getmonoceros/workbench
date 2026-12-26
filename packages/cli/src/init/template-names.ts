import {
  isMap,
  isSeq,
  parseDocument,
  type Document,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml';
import { stringifyConfig } from '../config/io.js';
import { REGEX } from '../config/schema.js';
import { loadDescriptorCatalog } from '../catalog/load.js';
import {
  curatedServiceExampleEnv,
  curatedServiceExampleVolumes,
  expandCuratedService,
  isCuratedService,
  knownServices,
} from '../create/catalog.js';
import type { FeatureOptions } from '../create/types.js';
import {
  mcpServerEntry,
  resolveFeatureRefOrShortname,
} from '../modify/index.js';
import {
  addFeatureToDoc,
  addInstalledAgentsToRoles,
  addServiceEntryToDoc,
  relocateLeakedSectionComments,
} from '../modify/yml.js';
import { matchMonocerosFeature } from '../util/ref.js';
import { replacementFor } from '../util/retired-features.js';
import { buildServiceHeaderLines, substituteName } from './catalog-header.js';
import { FEATURE_HEADER_WIDTH } from './feature-doc.js';
import {
  curatedScaffoldComment,
  renderServiceObjectBody,
} from './service-doc.js';

/**
 * A template may name a catalog component and leave the rest to the CLI
 * (ADR 0078):
 *
 *   services:    `- name: postgres`, without an image
 *   features:    `- ref: browser`, the short name `add-feature` takes
 *   mcpServers:  `- name: context7`, without its options
 *
 * Each name is filled in from the catalog with what the matching `add-*`
 * command writes, so the rest of the CLI only ever sees a complete workbench
 * yml. A template that names nothing comes back unchanged, byte for byte.
 */
export async function expandTemplateNames(
  text: string,
  containerName: string,
): Promise<string> {
  const doc = parseDocument(text);
  // Broken yaml is the config parser's to report, with the line it is on.
  if (doc.errors.length > 0) return text;

  // Loaded here rather than relying on the import-time catalog, so a broken
  // descriptor of the builder's own is reported by its path (ADR 0063).
  const descriptors = await loadDescriptorCatalog();
  const services = sectionWith(doc, 'services', isNamedService);
  const features = sectionWith(doc, 'features', isNamedFeature);
  const servers = sectionWith(doc, 'mcpServers', isNamedServer).filter(
    ({ item }) => {
      const entry = mcpServerEntry(descriptors, String(item.get('name')));
      return entry !== undefined && Object.keys(entry.options).length > 0;
    },
  );
  if (services.length + features.length + servers.length === 0) return text;

  // Before anything is added, or a section's own comment ends up above an
  // entry that was put in front of it.
  relocateLeakedSectionComments(doc);

  for (const { seq, item } of services) {
    const id = String(item.get('name'));
    if (!isCuratedService(id)) {
      throw new Error(
        `The service '${id}' has no image, and the catalog does not have it. ` +
          `Add an \`image:\`, or use one of: ${knownServices().join(', ')}.`,
      );
    }
    replaceInPlace(seq, item, () => {
      const service = expandCuratedService(id);
      addServiceEntryToDoc(
        doc,
        id,
        service.image,
        renderServiceObjectBody(service),
        curatedScaffoldComment(
          curatedServiceExampleVolumes(id),
          curatedServiceExampleEnv(id),
        ),
        buildServiceHeaderLines(id, FEATURE_HEADER_WIDTH).map((l) =>
          substituteName(l, containerName),
        ),
      );
    });
  }

  for (const { seq, item } of features) {
    const named = String(item.get('ref'));
    const { ref, defaultOptions, isPreset } =
      await resolveFeatureRefOrShortname(replacementFor(named) ?? named);
    const { options } = item.toJS(doc) as { options?: FeatureOptions };
    replaceInPlace(seq, item, () => {
      addFeatureToDoc(
        doc,
        ref,
        { ...defaultOptions, ...options },
        { isPreset, displayName: named, containerName },
      );
      // What the template sets beyond the options (`plugins:`, `roles:`).
      const entry = seq.items.find(
        (i): i is YAMLMap => isMap(i) && i.get('ref') === ref,
      );
      for (const pair of item.items) {
        const key = String(pair.key);
        if (key === 'ref' || key === 'options') continue;
        entry?.set(key, pair.value);
        if (key === 'plugins') delete entry?.comment;
      }
    });
    if (matchMonocerosFeature(ref)?.name === 'agent-roles') {
      addInstalledAgentsToRoles(doc);
    }
  }

  for (const { item } of servers) {
    const entry = mcpServerEntry(descriptors, String(item.get('name')))!;
    item.set('options', doc.createNode(entry.options));
  }

  return stringifyConfig(doc);
}

interface NamedEntry {
  seq: YAMLSeq;
  item: YAMLMap;
}

/** The entries of a section that only name their component. */
function sectionWith(
  doc: Document,
  key: string,
  named: (item: YAMLMap) => boolean,
): NamedEntry[] {
  const seq = doc.get(key, true);
  if (!isSeq(seq)) return [];
  return seq.items
    .filter((item): item is YAMLMap => isMap(item) && named(item))
    .map((item) => ({ seq, item }));
}

const isNamedService = (item: YAMLMap): boolean =>
  item.items.length === 1 && typeof item.get('name') === 'string';

const isNamedServer = isNamedService;

const isNamedFeature = (item: YAMLMap): boolean => {
  const ref = item.get('ref');
  return typeof ref === 'string' && !REGEX.featureRef.test(ref);
};

/**
 * Run `add`, which appends the complete entry, and move that entry to where the
 * short one stood. A comment the template has above the short entry stays, in
 * place of the catalog's header. `add` may also merge into an entry that is
 * already there (`atlassian/forge` next to `atlassian/twg`); then the short one
 * just goes.
 */
function replaceInPlace(seq: YAMLSeq, item: YAMLMap, add: () => void): void {
  const at = seq.items.indexOf(item);
  seq.items.splice(at, 1);
  const before = seq.items.length;
  add();
  if (seq.items.length === before) return;
  const entry = seq.items.pop() as YAMLMap;
  if (item.commentBefore) entry.commentBefore = item.commentBefore;
  // The first entry follows its section key directly.
  entry.spaceBefore = at > 0;
  seq.items.splice(at, 0, entry);
}
