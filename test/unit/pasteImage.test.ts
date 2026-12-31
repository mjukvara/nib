import { expect, test } from "bun:test"
import { imageMarkdown, imageName } from "../../src/pasteImage.ts"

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
})
