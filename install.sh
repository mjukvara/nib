#!/usr/bin/env sh
# Build nib from source and install it. See docs/development.md.
#
#   ./install.sh            build a native package and install it with the
#                           system package manager (needs sudo once)
#   ./install.sh --local    install the binary under ~/.local instead, so
#                           nothing outside your home directory is touched
#   ./install.sh --deps     install the build dependencies and stop

set -eu

cd "$(dirname "$0")"

mode=package
for arg in "$@"; do
    case $arg in
        --local) mode=local ;;
        --deps)  mode=deps ;;
        -h|--help) sed -n '2,9p' "$0" | cut -c3- ; exit 0 ;;
        *) echo "install.sh: unknown option $arg" >&2; exit 2 ;;
    esac
done

say() { printf '\n== %s\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }

# Tauri links against the system webview, so it has to be there before cargo
# reaches pkg-config.
say 'Build dependencies'
if have dnf; then
    manager=dnf
    sudo dnf install -y gcc pkgconf-pkg-config webkit2gtk4.1-devel \
        libsoup3-devel gtk3-devel librsvg2-devel openssl-devel
elif have apt-get; then
    manager=apt
    sudo apt-get update
    sudo apt-get install -y build-essential pkg-config curl libwebkit2gtk-4.1-dev \
        libsoup-3.0-dev libgtk-3-dev librsvg2-dev libssl-dev
elif have pacman; then
    manager=pacman
    sudo pacman -S --needed --noconfirm base-devel webkit2gtk-4.1 libsoup3 gtk3 \
        librsvg openssl
else
    manager=unknown
    echo 'No dnf, apt or pacman here. Install WebKitGTK 4.1, libsoup3, GTK 3,'
    echo 'librsvg and OpenSSL -- headers included -- and run this again.' >&2
    exit 1
fi

if [ "$mode" = deps ]; then
    exit 0
fi

# The two toolchains, installed into the home directory if they are missing.
if ! have bun; then
    say 'Installing bun'
    curl -fsSL https://bun.sh/install | bash
fi
PATH="$HOME/.bun/bin:$PATH"

if ! have cargo; then
    say 'Installing rust'
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
fi
PATH="$HOME/.cargo/bin:$PATH"
export PATH

say 'Building'
bun install --frozen-lockfile
bun run desktop:build

bundle=src-tauri/target/release/bundle

if [ "$mode" = local ]; then
    say 'Installing under ~/.local'
    bin=$HOME/.local/bin
    apps=$HOME/.local/share/applications
    icons=$HOME/.local/share/icons/hicolor
    mkdir -p "$bin" "$apps" "$icons/128x128/apps" "$icons/32x32/apps"
    install -m755 src-tauri/target/release/nib "$bin/nib"
    install -m644 src-tauri/icons/128x128.png "$icons/128x128/apps/nib.png"
    install -m644 src-tauri/icons/32x32.png "$icons/32x32/apps/nib.png"
    cat > "$apps/nib.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=nib
Comment=A slim markdown editor
Exec=$bin/nib
Icon=nib
Terminal=false
Categories=Office;TextEditor;
DESKTOP
    have update-desktop-database && update-desktop-database "$apps" 2>/dev/null || true
    case ":$PATH:" in
        *":$bin:"*) ;;
        *) echo "Note: $bin is not on your PATH." ;;
    esac
    say "Installed $bin/nib"
    exit 0
fi

say 'Installing the package'
case $manager in
    dnf)
        pkg=$(ls -t "$bundle"/rpm/*.rpm 2>/dev/null | head -1)
        [ -n "$pkg" ] || { echo "No rpm in $bundle/rpm." >&2; exit 1; }
        sudo dnf install -y "$PWD/$pkg"
        ;;
    apt)
        pkg=$(ls -t "$bundle"/deb/*.deb 2>/dev/null | head -1)
        [ -n "$pkg" ] || { echo "No deb in $bundle/deb." >&2; exit 1; }
        sudo apt-get install -y "$PWD/$pkg"
        ;;
    *)
        echo "$manager has no package here; re-run with --local." >&2
        exit 1
        ;;
esac
say "Installed $pkg"
