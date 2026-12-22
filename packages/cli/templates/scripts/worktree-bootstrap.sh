#!/usr/bin/env bash
# Create a runnable git worktree in one step.
#
# Why: several agents often share one clone, and a branch switch in the
# primary checkout rewrites the files under every one of them (the
# block-branch-switch hook refuses it). Branch work belongs in a linked
# worktree. A fresh worktree has no node_modules, so the gate cannot run there
# and the fail-closed pre-push hook refuses every push until it is installed.
#
# What it does (idempotent where it can be):
#   1. `git worktree add <path> [args...]` (pass `-b <branch>` for a new
#      branch, or an existing branch name). An existing worktree at <path> is
#      reused, not recreated.
#   2. Links untracked env files (.env.local by default; set
#      IV_WORKTREE_LINK="a b c" to change the list) from the main checkout,
#      so dev servers and gates that need local config work.
#   3. Installs a REAL node_modules in the worktree with the lockfile's
#      package manager, offline-first against the shared cache. It never
#      symlinks node_modules: an install inside the worktree would write
#      through the link and corrupt the main checkout.
#      IV_WORKTREE_INSTALL="<command>" overrides the install command;
#      IV_WORKTREE_INSTALL=skip skips it.
#
# Usage:
#   scripts/worktree-bootstrap.sh <path> [-b <new-branch>] [<existing-branch>]
#
# Example:
#   scripts/worktree-bootstrap.sh ../myapp-fix-login -b claude/fix-login
#
# Exit codes: 0 ready; 1 a step failed (named on stderr); 2 usage error.
set -euo pipefail

log() { echo "[worktree-bootstrap] $*"; }
die() { echo "[worktree-bootstrap] ERROR: $*" >&2; exit 1; }

if [ "$#" -lt 1 ]; then
  echo "usage: $0 <path> [-b <new-branch>] [<existing-branch>]" >&2
  exit 2
fi

main_root="$(git rev-parse --show-toplevel)" || die "not inside a git repository"
common_dir="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
[ -n "$common_dir" ] && main_root="$(dirname "$common_dir")"
worktree_path="$1"
shift

# 1. The worktree. Reuse one that already exists at this path.
if [ -e "$worktree_path/.git" ]; then
  log "worktree already exists at $worktree_path; reusing it"
else
  log "git worktree add $worktree_path $*"
  git worktree add "$worktree_path" "$@" || die "git worktree add failed"
fi
abs_path="$(cd "$worktree_path" && pwd)"

# 2. Untracked env files, linked (never copied, so a secret has one home).
for f in ${IV_WORKTREE_LINK:-.env.local}; do
  if [ -f "$main_root/$f" ] && [ ! -e "$abs_path/$f" ]; then
    ln -s "$main_root/$f" "$abs_path/$f"
    log "linked $f from the main checkout"
  fi
done

# 3. Dependencies: a real node_modules, from the shared cache where possible.
install_cmd="${IV_WORKTREE_INSTALL:-}"
if [ -z "$install_cmd" ] && [ -f "$abs_path/package.json" ]; then
  if [ -f "$abs_path/pnpm-lock.yaml" ]; then
    install_cmd="pnpm install --frozen-lockfile --prefer-offline"
  elif [ -f "$abs_path/yarn.lock" ]; then
    install_cmd="yarn install --frozen-lockfile --prefer-offline"
  elif [ -f "$abs_path/package-lock.json" ]; then
    # The config variable, not --prefer-offline: some npm versions reject the
    # flag on `npm ci`, and every version reads the variable.
    install_cmd="env npm_config_prefer_offline=true npm ci"
  else
    install_cmd="npm install"
  fi
fi

if [ -L "$abs_path/node_modules" ]; then
  die "$abs_path/node_modules is a symlink. Remove it; each worktree needs its own real node_modules."
fi

if [ "$install_cmd" = "skip" ] || [ -z "$install_cmd" ]; then
  log "skipping dependency install"
else
  log "installing dependencies: $install_cmd"
  (cd "$abs_path" && eval "$install_cmd") || die "dependency install failed in $abs_path; the pre-push gate will refuse until it succeeds."
fi

cat <<EOF

[worktree-bootstrap] ready: $abs_path
  cd $abs_path
  npx iv-gate run fast      # the per-push gate
EOF
