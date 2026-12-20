#!/usr/bin/env bash
# Download the deb and the rpm of nib's latest GitHub Releases into a
# directory. Needs `gh`, logged in.
#
#   packaging/download.sh <dir>

set -euo pipefail

repository=mjukvara/nib
# How many versions the repositories offer, to go back to when one is broken.
releases=5

dir=$1
tags=$(gh release list -R "$repository" --exclude-drafts --exclude-pre-releases \
    --limit "$releases" --json tagName --jq '.[].tagName')
for tag in $tags; do
    gh release download "$tag" -R "$repository" --dir "$dir" \
        --pattern '*.deb' --pattern '*.rpm'
done
