#!/usr/bin/env bash
# The exact official Python Brain archive. The caller owns signing and publication.
set -euo pipefail
test "$#" -eq 1
out=$1
test ! -e "$out" && test ! -L "$out"
git archive --format=tar.gz -o "$out" HEAD brain
tar -tzf "$out" | awk 'index($0,"brain/") != 1 {bad=1} END {exit bad}'
