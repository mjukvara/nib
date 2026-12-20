#!/usr/bin/env bash
# Build an apt and a dnf repository from a directory of nib's debs and rpms,
# as static files that any web server can hand out.
#
#   PACKAGES_GPG_KEY=<private key> packaging/repositories.sh <packages> <site> <url>
#
# <site> is made, and must not exist; <url> is where it will be served. The
# key is ASCII-armored and has no passphrase. Only the metadata is signed: it
# holds the packages' checksums, so it vouches for them too. Beside the
# repositories go the public key and the file that adds the repository to each
# system, nib.sources and nib.repo.
#
# Needs createrepo_c, apt-ftparchive and gpg: createrepo-c, apt-utils and gnupg
# on Debian and Ubuntu.

set -euo pipefail

packages=$1
site=$2
url=$3

GNUPGHOME=$(mktemp -d)
export GNUPGHOME
trap 'gpgconf --kill all; rm -rf "$GNUPGHOME"' EXIT
gpg --batch --quiet --import <<<"$PACKAGES_GPG_KEY"
# Not passed on to the tools below, which have no use for it.
unset PACKAGES_GPG_KEY
# For the log, to tell which key signed: its algorithm, fingerprint and user
# ID, which are public, as nib.asc has them too.
echo "Signing with:"
gpg --batch --quiet --list-keys --keyid-format none

mkdir "$site"
gpg --armor --export >"$site/nib.asc"

mkdir -p "$site/deb/pool" "$site/deb/dists/stable/main/binary-amd64"
cp "$packages"/*.deb "$site/deb/pool/"
(
    cd "$site/deb"
    apt-ftparchive packages pool >dists/stable/main/binary-amd64/Packages
    cd dists/stable
    gzip --keep main/binary-amd64/Packages
    # Written outside the directory first, or it would list itself.
    release=$(apt-ftparchive \
        -o APT::FTPArchive::Release::Origin=nib \
        -o APT::FTPArchive::Release::Label=nib \
        -o APT::FTPArchive::Release::Suite=stable \
        -o APT::FTPArchive::Release::Codename=stable \
        -o APT::FTPArchive::Release::Components=main \
        -o APT::FTPArchive::Release::Architectures=amd64 \
        release .)
    printf '%s\n' "$release" >Release
    gpg --batch --clearsign --output InRelease Release
    gpg --batch --armor --detach-sign --output Release.gpg Release
)
# The key goes into the file itself, where a blank line is written as a dot,
# so that this one file is all there is to install.
cat >"$site/nib.sources" <<EOF
Types: deb
URIs: $url/deb
Suites: stable
Components: main
Architectures: amd64
Signed-By:
$(sed 's/^$/./; s/^/ /' "$site/nib.asc")
EOF

mkdir "$site/rpm"
cp "$packages"/*.rpm "$site/rpm/"
createrepo_c --quiet --no-database "$site/rpm"
gpg --batch --armor --detach-sign "$site/rpm/repodata/repomd.xml"
# gpgcheck is for a signature in the rpm itself, which it does not have.
cat >"$site/nib.repo" <<EOF
[nib]
name=nib
baseurl=$url/rpm
enabled=1
repo_gpgcheck=1
gpgcheck=0
gpgkey=$url/nib.asc
EOF
