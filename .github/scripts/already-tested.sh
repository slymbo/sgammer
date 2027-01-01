#!/usr/bin/env bash
# Has exactly this code passed the tests on dev? (docs/deployment.md#branches)
#
# The tests run once, on dev. A deploy (staging, main) only checks that the
# code it is about to ship is exactly code that passed there, and refuses
# otherwise. "Exactly this code" means the same Git tree: the same files,
# byte for byte, whatever the commit is called, so fast-forward merges and
# GitHub's merge button both count.
#
# Looks at this commit and its parents (a merge's second parent is the branch
# that was merged in); for each with the same tree, asks GitHub whether a
# "Tests" or "Deploy" run for it succeeded. Writes tested=true|false to
# $GITHUB_OUTPUT.
# Needs: a checkout with fetch-depth 2 or more, gh, and GH_TOKEN (actions: read).
set -euo pipefail

result() {
  echo "tested=$1" >> "${GITHUB_OUTPUT:-/dev/stdout}"
  echo "$2" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 0
}

tree=$(git rev-parse 'HEAD^{tree}')
for commit in $(git rev-parse HEAD; git rev-parse -q --verify 'HEAD^1' || true; git rev-parse -q --verify 'HEAD^2' || true); do
  [[ $(git rev-parse "$commit^{tree}") == "$tree" ]] || continue
  url=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs?head_sha=$commit&status=success&per_page=100" \
    --jq '[.workflow_runs[] | select(.name == "Tests" or .name == "Deploy")][0].html_url // empty')
  if [[ -n $url ]]; then
    result true "This code passed the tests on dev (commit ${commit:0:7}, $url)."
  fi
done
result false "This code has not passed the tests on dev. Push it to dev, wait for the Tests run to pass, then merge dev into this branch."
