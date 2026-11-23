// The prebuilt Skia that skia-bindings downloads was built against libc++ 19,
// which hashes strings out of line in std::__hash_memory. NDK 27, which nib
// builds with, has libc++ 18 without it, so the library would not load. This
// is libc++ 19's definition, on the hash NDK 27's headers already have.
#include <functional>

namespace std { inline namespace __ndk1 {
[[gnu::visibility("default")]] size_t __hash_memory(const void* p, size_t n) noexcept {
    return __murmur2_or_cityhash<size_t>()(p, n);
}
} }
