import path from 'node:path';
import { loadDescriptorCatalogSync } from '../catalog/load-sync.js';
import { matchMonocerosFeature } from '../util/ref.js';
import type { CreateOptions } from './types.js';

/**
 * Kept tools: a copy of the last version a refresh hook installed (ADR 0080).
 *
 * A tool lives in a cached image layer, and every apply recreates the
 * container from it. What a refresh hook installed is gone with the old
 * container, so when the next update fails, the builder is back on the
 * version from the image, which can be months old. The copy lies in the
 * workspace, which outlives the container: post-create puts it back before
 * the hook looks for an update, and replaces it after the hook installed one.
 *
 * It never shadows the image: it is only put back when it is newer, and it is
 * deleted once the image is as new. So `upgrade` keeps moving the tools.
 */

/** Workspace-relative directory the copies live in. */
export const KEPT_TOOLS_DIRNAME = path.join('.monoceros', 'kept-tools');

/** `<refresh hook> → <commands it keeps current>` for the features of a yml. */
export function refreshedCommands(
  features: CreateOptions['features'],
): Record<string, readonly string[]> {
  const out: Record<string, readonly string[]> = {};
  const catalog = loadDescriptorCatalogSync();
  for (const ref of Object.keys(features ?? {})) {
    const name = matchMonocerosFeature(ref)?.name;
    const descriptor = name ? catalog.get(name)?.descriptor : undefined;
    Object.assign(out, descriptor?.feature?.refreshes);
  }
  return out;
}

/**
 * The shell side, for the generated `post-create.sh`. `restore_tool` and
 * `keep_tool` take the commands of one hook; the first names the tool and
 * tells its version. Both are called behind `||`, so nothing in here can end
 * an apply.
 *
 * What belongs to a tool is read off its command: a link into an npm package
 * or a uv tool means that directory and the links into it, anything else is
 * the file itself. Hence no paths in the descriptors, which would be wrong
 * under a pinned Node anyway (nvm has a prefix per version).
 */
export function keptToolsShell(workspaceFolder: string): string[] {
  return [
    `KEPT_DIR="${workspaceFolder}/${KEPT_TOOLS_DIRNAME}"`,
    ...String.raw`
# Where a command lives: its npm package, its uv tool, or its own file.
tool_home() {
  local target root name
  target="$(command -v "$1")" || return 1
  target="$(readlink -f "$target")" || return 1
  case "$target" in
    */lib/node_modules/*) root="${'$'}{target%%/lib/node_modules/*}/lib/node_modules" ;;
    */uv/tools/*) root="${'$'}{target%%/uv/tools/*}/uv/tools" ;;
    *)
      printf '%s\n' "$target"
      return 0
      ;;
  esac
  name="${'$'}{target#"$root"/}"
  case "$name" in
    @*) name="$(printf '%s' "$name" | cut -d/ -f1,2)" ;;
    *) name="${'$'}{name%%/*}" ;;
  esac
  printf '%s\n' "$root/$name"
}

# Everything that belongs to the commands, one path per line.
tool_paths() {
  local cmd home bin link
  for cmd in "$@"; do
    home="$(tool_home "$cmd")" || continue
    printf '%s\n' "$home"
    [ -d "$home" ] || continue
    bin="$(cd "$(dirname "$(command -v "$cmd")")" && pwd -P)"
    for link in "$bin"/*; do
      [ -L "$link" ] || continue
      case "$(readlink -f "$link")" in
        "$home"/*) printf '%s\n' "$link" ;;
      esac
    done
  done
}

# The version at a home, optionally below another root ($2).
tool_version() {
  local at="${'$'}{2:-}$1" name info
  if [ -f "$at/package.json" ]; then
    sed -n 's/^[[:space:]]\{1,4\}"version": *"\([^"]*\)".*/\1/p' "$at/package.json" | sed -n 1p
  elif [ -d "$at" ]; then
    name="$(basename "$1" | tr - _)"
    for info in "$at"/lib/python*/site-packages/"$name"-*.dist-info; do
      [ -d "$info" ] || continue
      info="$(basename "$info" .dist-info)"
      printf '%s\n' "${'$'}{info#"$name"-}"
    done
  else
    "$at" --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | sed -n 1p
  fi
}

newer() {
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | sed -n '$p')" = "$1" ]
}

# Before the hook: put the kept version back, if it is newer than the image's.
# Unpacked next to the tool first, so a damaged copy never replaces a working
# one. The key ties a copy to the processor and the place it was taken from: a
# backup can move to another machine, and another major can be another package.
restore_tool() {
  local home file version stage p paths
  IMAGE_VERSION=""
  home="$(tool_home "$1")" || return 0
  IMAGE_VERSION="$(tool_version "$home")"
  [ -n "$IMAGE_VERSION" ] || return 0
  TOOL_KEY="$(uname -m)-$(printf '%s' "$home" | cksum | cut -d' ' -f1)"
  for file in "$KEPT_DIR/$1"_*_"$TOOL_KEY.tar.gz"; do
    [ -f "$file" ] || continue
    version="${'$'}{file#"$KEPT_DIR/$1"_}"
    version="${'$'}{version%"_$TOOL_KEY.tar.gz"}"
    newer "$version" "$IMAGE_VERSION" || continue
    stage="$(mktemp -d)"
    if sudo tar -xzpf "$file" -C "$stage" 2>/dev/null &&
      [ "$(tool_version "$home" "$stage")" = "$version" ]; then
      paths="$(tool_paths "$@")"
      while IFS= read -r p; do
        sudo rm -rf "$p"
      done <<<"$paths"
      while IFS= read -r p; do
        sudo mkdir -p "$(dirname "$p")"
        sudo mv "$stage$p" "$p"
      done <"$stage/paths"
      echo "  restored $1 $version"
    else
      echo "  ! the kept copy of $1 $version is damaged, deleting it" >&2
      rm -f "$file"
    fi
    sudo rm -rf "$stage"
  done
}

# After the hook: keep what is newer than the image, drop what is not.
keep_tool() {
  local home version file list p paths=()
  [ -n "$IMAGE_VERSION" ] || return 0
  home="$(tool_home "$1")" || return 0
  version="$(tool_version "$home")"
  [ -n "$version" ] || return 0
  file="$KEPT_DIR/$1_${'$'}{version}_$TOOL_KEY.tar.gz"
  if ! newer "$version" "$IMAGE_VERSION"; then
    rm -f "$KEPT_DIR/$1"_*
    return 0
  fi
  [ ! -f "$file" ] || return 0
  list="$(mktemp -d)"
  tool_paths "$@" >"$list/paths"
  while IFS= read -r p; do
    paths+=("${'$'}{p#/}")
  done <"$list/paths"
  mkdir -p "$KEPT_DIR"
  if tar -cf - -C "$list" paths -C / "${'$'}{paths[@]}" 2>/dev/null | gzip -1 >"$KEPT_DIR/$1.part"; then
    rm -f "$KEPT_DIR/$1"_*
    mv "$KEPT_DIR/$1.part" "$file"
  else
    echo "  ! could not keep a copy of $1 $version" >&2
    rm -f "$KEPT_DIR/$1.part"
  fi
  rm -rf "$list"
}`
      .trim()
      .split('\n'),
  ];
}

/** The `case` that maps a hook to its commands, inside the refresh loop. */
export function refreshedCommandsCase(
  features: CreateOptions['features'],
): string[] {
  const entries = Object.entries(refreshedCommands(features));
  if (entries.length === 0) return ['    set --'];
  return [
    '    case "$name" in',
    ...entries.map(
      ([hook, cmds]) => `      ${hook}) set -- ${cmds.join(' ')} ;;`,
    ),
    '      *) set -- ;;',
    '    esac',
  ];
}
