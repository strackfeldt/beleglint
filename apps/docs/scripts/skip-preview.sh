#!/bin/sh
# Vercel's "ignoreCommand": 0 skips the deployment, 1 builds it. Skips a preview if nothing in apps/docs
# changed since the last preview of the branch, or since the branch left main if it has none.
# Production always builds, because the website also contains the validator and its rules.
# If anything goes wrong here, build.
[ "$VERCEL_ENV" = preview ] || exit 1

# Vercel clones only the last commits.
fetch() { git fetch --quiet --no-tags "$@" || exit 1; }
url="https://github.com/$VERCEL_GIT_REPO_OWNER/$VERCEL_GIT_REPO_SLUG.git"

if [ -n "$VERCEL_GIT_PREVIOUS_SHA" ]; then
  fetch --depth=1 "$url" "$VERCEL_GIT_PREVIOUS_SHA"
  base=$VERCEL_GIT_PREVIOUS_SHA
else
  fetch --depth=1000 "$url" main "$VERCEL_GIT_COMMIT_SHA"
  main=$(git rev-parse FETCH_HEAD) || exit 1
  base=$(git merge-base "$main" HEAD) || exit 1
fi

git diff --quiet "$base" HEAD -- . || exit 1
echo "The website did not change since $base: no preview."
