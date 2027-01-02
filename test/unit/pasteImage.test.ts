import { expect, test } from "bun:test"
import { imageMarkdown, imageName, pickedName } from "../../src/pasteImage.ts"

test("an image is named by the date and time, and images of one second are told apart", () => {
  const when = new Date(2026, 11, 3, 9, 5, 7)
  expect(imageName(when, "png")).toBe("2026-12-03-090507.png")
  expect(imageName(when, "jpg")).toBe("2026-12-03-090507-2.jpg")
  expect(imageName(when, "png")).toBe("2026-12-03-090507-3.png")
  expect(imageName(new Date(2026, 11, 3, 9, 5, 8), "png")).toBe("2026-12-03-090508.png")
})

test("an address that would end the link early goes in angle brackets", () => {
  expect(imageMarkdown("a.png")).toBe("![](a.png)")
  expect(imageMarkdown("https://a.org/b_(c).png")).toBe("![](<https://a.org/b_(c).png>)")
  expect(imageMarkdown("a b.png", "a b.png")).toBe("![a b.png](<a b.png>)")
  expect(imageMarkdown("a[1].png", "a[1].png")).toBe("![a\\[1\\].png](a[1].png)")
  expect(imageMarkdown("a`b.png", "a`b.png")).toBe("![a\\`b.png](a%60b.png)")
})

test("a photo that Android's picker gives by its number gets its own name back", () => {
  const photos: Record<string, string> = { "1000012345 3": "IMG_1.jpg" }
  globalThis.window = { nibAndroid: { photoName: (id: number, size: number) => photos[`${id} ${size}`] ?? null } } as any
  try {
    const named = (name: string, size = 3) => pickedName({ name, type: "image/jpeg", size })
    expect(named("1000012345.jpg")).toBe("IMG_1.jpg")
    // Another file that happens to be called a number.
    expect(named("1000012345.jpg", 4)).toBe("1000012345.jpg")
    expect(named("2.jpg")).toBe("2.jpg")
  } finally {
    delete (globalThis as any).window
  }
})

test("a picked image keeps its name, but for what a link or a file name cannot hold", () => {
  const named = (name: string, type = "image/jpeg") => pickedName({ name, type, size: 3 })
  expect(named("IMG_20270101_120000.jpg")).toBe("IMG_20270101_120000.jpg")
  expect(named("Åre (2).JPG")).toBe("Åre (2).JPG")
  expect(named("a[1]#b%20<c>:d.png")).toBe("a-1--b-20-c--d.png")
  expect(named("../.hidden.png")).toBe("-.hidden.png")
  expect(named(".hidden.png")).toBe("hidden.png")
  expect(named("photo")).toBe("photo.jpg")
  expect(named("", "image/webp")).toBe("image.webp")
  // Not taken for a kind nib can show: the vault says it is not.
  expect(named("photo.heic", "image/heic")).toBe("photo.heic")
})
