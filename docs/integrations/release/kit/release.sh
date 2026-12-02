#!/usr/bin/env bash
# Creates the three LOCAL release commits described in docs/integrations/RELEASE-PLAN.md.
# It never pushes, deploys, sends email or touches .env.local or private/. Run from the repository root.
set -euo pipefail
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PATCH=docs/integrations/release/phase3-shared-files.patch
test "$(git rev-parse --short HEAD)" = "71a7f89" || { echo "HEAD is not 71a7f89: refusing"; exit 1; }
test -z "$(git diff --cached --name-only)" || { echo "something is already staged: refusing"; exit 1; }
WORK="$(mktemp -d)"
cp package.json "$WORK/package.json"; cp package-lock.json "$WORK/package-lock.json"
add_files() { tr "\n" "\0" < "$1" | xargs -0 git --literal-pathspecs add --; }
# Commit 1: Phase 3 foundations (shared files reversed to their Phase 3 content)
git apply -R "$PATCH"
cp "$KIT/c1/package.json" package.json; cp "$KIT/c1/package-lock.json" package-lock.json
add_files "$KIT/c1.files"; git add package.json package-lock.json
git commit -q -m "feat: Phase 3 foundations (delivery outbox, scheduler, signatures, Gemini retries)

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
# Commit 2: live integration backend (shared files restored)
git apply "$PATCH"
cp "$KIT/c2/package.json" package.json; cp "$KIT/c2/package-lock.json" package-lock.json
add_files "$KIT/c2.files"; git add package.json package-lock.json
git commit -q -m "feat: live email integration (Resend, inbound RSVP, Supabase storage)

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
# Commit 3: dashboard, documentation and this kit (working package files restored)
cp "$WORK/package.json" package.json; cp "$WORK/package-lock.json" package-lock.json
add_files "$KIT/c3.files"; git add package.json package-lock.json
git commit -q -m "feat: Live Events dashboard and integration documentation

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
rm -rf "$WORK"
git log --oneline -4; git status --short
