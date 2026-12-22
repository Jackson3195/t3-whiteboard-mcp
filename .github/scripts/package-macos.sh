#!/bin/bash
# Package the checked-out commit, excluding local output and review recordings.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
mkdir -p dist
archive=t3-whiteboard-mcp-macos.zip
git archive --format=zip --prefix=t3-whiteboard-mcp/ --output="dist/$archive" HEAD -- \
  .gitignore README.md INSTALL.md UPGRADE.md FRAMES.md PLAN.md package.json package-lock.json \
  editor helper scripts server shared skills test \
  review/PERFORMANCE.md review/benchmark.mjs review/flow-benchmark.mjs review/edit-benchmark.mjs review/placement-benchmark.mjs \
  review/v010/cases.mjs review/v010/lab.mjs review/verification
cd dist
shasum -a 256 "$archive" > "$archive.sha256"
shasum -a 256 -c "$archive.sha256"
