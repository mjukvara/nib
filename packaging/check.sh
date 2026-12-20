#!/usr/bin/env bash
# Check the apt and dnf repositories the way a user meets them. They are built
# from the packages in a directory, signed with a key made for this, and then,
# in a container each of Debian stable and current Fedora, the older nib is
# installed from them, upgraded to the newest, and refused once the signed
# metadata was tampered with.
#
#   packaging/check.sh <packages>
#
# Needs podman, and at least two versions of nib in <packages>, which
# packaging/download.sh fetches.

set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
packages=$(cd "$1" && pwd)

mapfile -t versions < <(
    find "$packages" -name 'nib_*_amd64.deb' -printf '%f\n' |
        sed 's/^nib_//; s/_amd64\.deb$//' | sort -V)
if [ "${#versions[@]}" -lt 2 ]; then
    echo "check.sh: needs two versions of nib in $packages, for the upgrade" >&2
    exit 2
fi
newest=${versions[-1]}
older=${versions[-2]}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# apt reads the files as a user of its own.
chmod 755 "$work"

# Rootless podman on a system with SELinux could not read the mounts otherwise.
run() { podman run --rm --security-opt label=disable "$@"; }

# Three states of one address, /site in the containers: as it was before the
# newest release, as it is after it, and after someone without the key changed
# the metadata. Built on what the workflow builds them on.
echo "== Build the repositories"
mkdir "$work/older-packages"
cp "$packages/nib_${older}_amd64.deb" "$packages/nib-$older-1.x86_64.rpm" \
    "$work/older-packages/"
run -v "$here:/packaging:ro" -v "$packages:/packages:ro" -v "$work:/work" \
    docker.io/library/ubuntu:24.04 bash -euc '
        export DEBIAN_FRONTEND=noninteractive
        apt-get update -qq
        apt-get install -qq -y createrepo-c apt-utils gnupg >/dev/null
        # The kind of key the real one is.
        gpg --batch --quiet --passphrase "" --quick-generate-key check ed25519 sign never
        PACKAGES_GPG_KEY=$(gpg --batch --armor --export-secret-keys)
        export PACKAGES_GPG_KEY
        /packaging/repositories.sh /work/older-packages /work/older file:///site
        /packaging/repositories.sh /packages /work/newest file:///site
        cp -r /work/newest /work/tampered
        cd /work/tampered
        sed -i "s/^Label: nib$/Label: bad/" deb/dists/stable/InRelease deb/dists/stable/Release
        sed -i "s/<revision>/<revision>1/" rpm/repodata/repomd.xml
        for file in deb/dists/stable/InRelease deb/dists/stable/Release rpm/repodata/repomd.xml; do
            if cmp -s "$file" "/work/newest/$file"; then
                echo "FAIL: $file was not tampered with"
                exit 1
            fi
        done'

# What both containers run: $1 is the older version, $2 the newest. The
# distribution's part, which goes before it, defines the functions it calls.
steps='
fail() {
    cat /tmp/log
    echo "FAIL: $1"
    exit 1
}
expect() {
    [ "$(installed)" = "$1" ] || fail "nib $(installed) is installed, not $1"
    echo "ok: nib $1 is installed"
}
serve() { ln -sfn "/sites/$1" /site; }

serve older
add_repository
install_nib >/tmp/log 2>&1 || fail "nib does not install"
expect "$1"

serve newest
upgrade >/tmp/log 2>&1 || fail "nib does not upgrade"
expect "$2"

remove_nib >/tmp/log 2>&1 || fail "nib cannot be removed"
serve tampered
if install_nib >/tmp/log 2>&1; then
    fail "nib was installed from tampered metadata"
fi
# Refused for the signature, and not for something else that went wrong.
grep -q "signature verification" /tmp/log ||
    fail "the tampered metadata was not refused for its signature"
echo "ok: tampered metadata is refused"

# The same steps work with the metadata as it was signed.
serve newest
install_nib >/tmp/log 2>&1 || fail "nib does not install again"
expect "$2"
'

# Both install without what they remember of the repository, which they would
# otherwise go on using when the new metadata is refused.
debian='
export DEBIAN_FRONTEND=noninteractive
add_repository() { cp /site/nib.sources /etc/apt/sources.list.d/; }
install_nib() {
    rm -rf /var/lib/apt/lists/*
    apt-get update && apt-get install -y --no-install-recommends nib
}
upgrade() { apt-get update && apt-get upgrade -y; }
remove_nib() { apt-get remove -y nib; }
installed() { dpkg-query -W -f "\${Version}" nib; }
'

fedora='
add_repository() { cp /site/nib.repo /etc/yum.repos.d/; }
install_nib() {
    rm -rf /var/cache/libdnf5/nib-*
    dnf -y install --setopt=install_weak_deps=False nib
}
upgrade() { dnf -y upgrade --refresh nib; }
remove_nib() { dnf -y remove --no-autoremove nib; }
installed() { rpm -q --qf "%{VERSION}" nib; }
'

check() {
    run -v "$work:/sites:ro" "$1" bash -euc "$2$steps" check "$older" "$newest"
}
# Side by side, since most of the time goes to downloads.
echo "== Install from them"
check docker.io/library/debian:stable "$debian" >"$work/debian.log" 2>&1 &
debian_check=$!
check registry.fedoraproject.org/fedora:latest "$fedora" >"$work/fedora.log" 2>&1 &
fedora_check=$!
failed=0
wait "$debian_check" || failed=1
echo "== Debian stable"
cat "$work/debian.log"
wait "$fedora_check" || failed=1
echo "== Fedora"
cat "$work/fedora.log"
exit "$failed"
