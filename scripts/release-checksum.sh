#!/bin/bash
set -euo pipefail
version="$(node -p "require('./package.json').version")"
archive="Better-Skill-Recorder-$version-macOS-arm64-unsigned-preview.zip"
cd release
test -s "$archive"
shasum -a 256 "$archive" > SHA256SUMS.txt.tmp
mv SHA256SUMS.txt.tmp SHA256SUMS.txt
shasum -a 256 -c SHA256SUMS.txt
