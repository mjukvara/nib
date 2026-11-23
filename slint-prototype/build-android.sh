#!/bin/sh
# Builds the prototype as a signed APK: build-android.sh [x86_64|aarch64].
# x86_64, the default, is for Waydroid; aarch64 is for a phone. It prints the
# APK's path. Without cargo-apk: cargo builds libnib_slint.so, aapt2 makes the
# APK from android/AndroidManifest.xml, and it is signed with the debug
# keystore, as for the app (CLAUDE.md).
set -eu
cd "$(dirname "$0")"
arch=${1:-x86_64}
case $arch in
  x86_64) abi=x86_64 ;;
  aarch64) abi=arm64-v8a ;;
  *) echo "usage: build-android.sh [x86_64|aarch64]" >&2; exit 2 ;;
esac
target=$arch-linux-android
api=26
: "${JAVA_HOME:=$HOME/Android/jdk-17.0.20.1+1}"
: "${ANDROID_HOME:=$HOME/Android/Sdk}"
: "${NDK_HOME:=$ANDROID_HOME/ndk/27.3.13750724}"
export JAVA_HOME ANDROID_HOME NDK_HOME
export PATH="$JAVA_HOME/bin:$PATH"
llvm=$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin
tools=$ANDROID_HOME/build-tools/35.0.0
jar=$ANDROID_HOME/platforms/android-35/android.jar
triple=$(echo "$target" | tr a-z- A-Z_)
env_triple=$(echo "$target" | tr - _)
export "CARGO_TARGET_${triple}_LINKER=$llvm/$target$api-clang"
export "CC_$env_triple=$llvm/$target$api-clang"
export "CXX_$env_triple=$llvm/$target$api-clang++"
export "AR_$env_triple=$llvm/llvm-ar"
out=$(cargo metadata --format-version 1 --no-deps | sed 's/.*"target_directory":"\([^"]*\)".*/\1/')
build=$out/$target/apk
rm -rf "$build"
mkdir -p "$build/lib/$abi"
# Skia is C++: link the NDK's libc++ in statically, so the APK holds one
# library, with the one function NDK 27's libc++ lacks (hash_memory.cpp).
"$llvm/$target$api-clang++" -O2 -fPIC -c android/hash_memory.cpp -o "$build/hash_memory.o"
RUSTFLAGS="-C strip=symbols -C link-arg=$build/hash_memory.o -C link-arg=-lc++_static -C link-arg=-lc++abi" \
  cargo rustc --release --lib --crate-type cdylib --target "$target"
cp "$out/$target/release/libnib_slint.so" "$build/lib/$abi/"
"$tools/aapt2" link -o "$build/unaligned.apk" --manifest android/AndroidManifest.xml -I "$jar"
(cd "$build" && zip -q -r unaligned.apk lib)
"$tools/zipalign" -f -p 4 "$build/unaligned.apk" "$build/aligned.apk"
"$tools/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android \
  --ks-key-alias androiddebugkey --key-pass pass:android \
  --out "$out/nib-slint-$arch.apk" "$build/aligned.apk"
echo "$out/nib-slint-$arch.apk"
