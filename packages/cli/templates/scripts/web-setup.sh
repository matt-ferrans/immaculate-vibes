#!/usr/bin/env bash
# Cloud-session setup for Claude Code on the web (and any fresh container).
#
# Why: a cloud base image is almost, but not quite, able to run a repository's
# toolchain. The usual gaps are a missing system package a native dependency
# compiles against, a Node on PATH outside the `engines` range, and no
# node_modules at all, which also means the IV harness hooks (installed under
# node_modules/@iv/agent-hooks) cannot run yet. Agents used to spend their
# first turns diagnosing that instead of working.
#
# Where it runs:
#   * Point the cloud environment's cached *setup script* at this file, so
#     the heavy work lands once per container snapshot.
#   * The SessionStart hook (`iv-hook session-start`) also runs it in every
#     cloud session (CLAUDE_CODE_REMOTE=true), as a fast no-op backstop once
#     everything is present.
#
# Steps, each idempotent and fail-soft:
#   1. System packages listed in IV_WEB_SETUP_APT (space-separated), or one
#      per line in scripts/web-setup.packages; skips those already installed.
#   2. Node: checks the active Node against package.json "engines.node"
#      (forms: ^X.Y.Z, >=X.Y.Z, joined by ||). Installs the .nvmrc /
#      .node-version major through nvm only when the active Node is outside
#      the range. Persists the active Node's bin dir to CLAUDE_ENV_FILE so
#      every later shell resolves the same Node.
#   3. Dependencies: when node_modules is missing, installs with the
#      lockfile's package manager. IV_WEB_SETUP_INSTALL=0 skips it.
#
# Not covered: network policy. If a gate needs hosts the environment blocks
# (a container registry, a browser download), only the environment owner can
# allow them; no script can.
#
# Contract: NEVER exits non-zero. A failing setup script stops a cloud
# session from starting, so every step warns and continues.
set -uo pipefail

project_dir="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"

log() { echo "[web-setup] $*"; }

# --- version helpers -------------------------------------------------------
# True when dotted version $1 >= $2. Non-numeric or empty input is false.
version_ge() {
  case "$1" in "" | *[!0-9.]*) return 1 ;; esac
  case "$2" in "" | *[!0-9.]*) return 1 ;; esac
  [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1)" = "$2" ]
}

# True when version $1 satisfies the engines range $2 (^X.Y.Z, >=X.Y.Z, exact; || joins).
node_satisfies() {
  local v="$1" clause base
  case "$v" in "" | *[!0-9.]*) return 1 ;; esac
  while IFS= read -r clause; do
    clause=$(printf '%s' "$clause" | tr -d ' ')
    [ -n "$clause" ] || continue
    case "$clause" in
      "^"*)
        base=${clause#^}
        if [ "${v%%.*}" = "${base%%.*}" ] && version_ge "$v" "$base"; then return 0; fi
        ;;
      ">="*)
        base=${clause#>=}
        version_ge "$v" "$base" && return 0
        ;;
      *)
        [ "$v" = "$clause" ] && return 0
        ;;
    esac
  done <<EOF
$(printf '%s' "$2" | sed 's/||/\n/g')
EOF
  return 1
}

# The engines.node range from package.json, or empty.
engines_range() {
  sed -n '/"engines"/,/}/ s/.*"node": *"\([^"]*\)".*/\1/p' "$project_dir/package.json" 2>/dev/null | head -1
}

# Append `export PATH="<dir>:$PATH"` to CLAUDE_ENV_FILE, once.
persist_path_dir() {
  local dir="$1"
  case "$dir" in "" | "." | "/") return 0 ;; esac
  export PATH="$dir:$PATH"
  [ -n "${CLAUDE_ENV_FILE:-}" ] || return 0
  grep -qsF "PATH=\"$dir:" "$CLAUDE_ENV_FILE" 2>/dev/null && return 0
  echo "export PATH=\"$dir:\$PATH\"" >>"$CLAUDE_ENV_FILE"
}

# --- 1. system packages ------------------------------------------------------
ensure_apt_packages() {
  local list="${IV_WEB_SETUP_APT:-}" f="$project_dir/scripts/web-setup.packages" p missing=()
  if [ -z "$list" ] && [ -r "$f" ]; then
    list="$(grep -v '^[[:space:]]*#' "$f" | tr '\n' ' ')"
  fi
  [ -n "${list// /}" ] || return 0
  for p in $list; do
    dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p")
  done
  if [ "${#missing[@]}" -eq 0 ]; then
    log "system packages already present."
    return 0
  fi
  if ! command -v apt-get >/dev/null 2>&1; then
    log "WARN apt-get unavailable; cannot install: ${missing[*]}"
    return 1
  fi
  local runner=""
  [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && runner="sudo"
  log "installing system packages: ${missing[*]}"
  if $runner apt-get install -y --no-install-recommends "${missing[@]}" >/dev/null 2>&1; then
    return 0
  fi
  $runner apt-get update >/dev/null 2>&1 || true
  if $runner apt-get install -y --no-install-recommends "${missing[@]}" >/dev/null 2>&1; then
    return 0
  fi
  log "WARN failed to install: ${missing[*]}"
  return 1
}

# --- 2. Node -----------------------------------------------------------------
ensure_node() {
  local range desired="" f v active
  range="$(engines_range)"
  active="$(node --version 2>/dev/null || echo none)"
  if [ -z "$range" ]; then
    log "no engines.node in package.json; leaving Node as-is ($active)."
    [ "$active" != "none" ] && persist_path_dir "$(dirname "$(command -v node)")"
    return 0
  fi
  if node_satisfies "${active#v}" "$range"; then
    log "Node $active satisfies engines ($range)."
    persist_path_dir "$(dirname "$(command -v node)")"
    return 0
  fi
  for f in "$project_dir/.nvmrc" "$project_dir/.node-version"; do
    if [ -r "$f" ]; then
      v=$(tr -dc '0-9.' <"$f" | cut -d. -f1)
      [ -n "$v" ] && desired="$v" && break
    fi
  done
  if [ -z "$desired" ]; then
    log "WARN Node $active is outside engines ($range) and no .nvmrc/.node-version names a major."
    return 1
  fi
  log "Node $active is outside engines ($range); installing v$desired with nvm."
  if [ -z "${NVM_DIR:-}" ]; then
    for d in "$HOME/.nvm" /opt/nvm /usr/local/nvm; do
      [ -s "$d/nvm.sh" ] && export NVM_DIR="$d" && break
    done
  fi
  if [ -z "${NVM_DIR:-}" ] || ! . "$NVM_DIR/nvm.sh" >/dev/null 2>&1; then
    log "WARN nvm not found; leaving Node as-is ($active)."
    return 1
  fi
  local attempt
  for attempt in 1 2 3; do
    nvm install "$desired" >/dev/null 2>&1 && break
    [ "$attempt" -lt 3 ] && sleep 3
  done
  nvm use "$desired" >/dev/null 2>&1 || true
  active="$(node --version 2>/dev/null || echo none)"
  if ! node_satisfies "${active#v}" "$range"; then
    log "WARN no Node satisfying $range is active ($active)."
    return 1
  fi
  log "Node $active active."
  persist_path_dir "$(dirname "$(command -v node)")"
}

# --- 3. dependencies ---------------------------------------------------------
ensure_deps() {
  [ "${IV_WEB_SETUP_INSTALL:-1}" = "0" ] && return 0
  [ -f "$project_dir/package.json" ] || return 0
  if [ -d "$project_dir/node_modules" ]; then
    log "node_modules present."
    return 0
  fi
  local cmd
  if [ -f "$project_dir/pnpm-lock.yaml" ]; then
    cmd="pnpm install --frozen-lockfile"
  elif [ -f "$project_dir/yarn.lock" ]; then
    cmd="yarn install --frozen-lockfile"
  elif [ -f "$project_dir/package-lock.json" ]; then
    cmd="npm ci"
  else
    cmd="npm install"
  fi
  log "installing dependencies: $cmd"
  if ! (cd "$project_dir" && $cmd >/dev/null 2>&1); then
    log "WARN '$cmd' failed; the gate and the IV hooks will not run until it succeeds."
    return 1
  fi
}

main() {
  ensure_apt_packages || true
  ensure_node || true
  ensure_deps || true
  log "setup complete."
}

main "$@"
exit 0
