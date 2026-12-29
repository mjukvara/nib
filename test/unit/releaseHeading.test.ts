import { expect, test } from "bun:test"
import { releaseAnchor, withRelease } from "../../packaging/release-heading.ts"

const intro = "# Changelog\n\nWhat changed.\n\n"
const old = "# v1.0.0 (2026-01-01)\n\n## 1\n\n- First.\n"
const release = (changelog: string, released: string) =>
  withRelease(intro + changelog, intro + released, "v1.0.1", "2026-01-03").slice(intro.length)

test("a release's heading goes above its days and below the intro", () => {
  const days = "## 3\n\n- Three,\n  over two lines.\n\n### Fixes\n\n- Mended.\n\n### Smaller changes\n\n- Tiny.\n\n## 2\n\n- Two.\n"
  expect(release(`${days}\n${old}`, `${days}\n${old}`)).toBe(`# v1.0.1 (2026-01-03)\n\n${days}\n${old}`)
})

test("the first release takes every day there is", () => {
  const days = "## 2\n\n- Two.\n\n## 1\n\n- One.\n"
  expect(release(days, days)).toBe(`# v1.0.1 (2026-01-03)\n\n${days}`)
})

test("what came after the tag stays above the heading, with its day on both sides", () => {
  const released = `## 3\n\n- In.\n\n### Smaller changes\n\n- Tiny.\n\n${old}`
  const changelog = `## 4\n\n- New.\n\n## 3\n\n- Late.\n- In.\n\n### Smaller changes\n\n- Tiny.\n- Late and tiny.\n\n${old}`
  expect(release(changelog, released)).toBe(
    "## 4\n\n- New.\n\n## 3\n\n- Late.\n\n### Smaller changes\n\n- Late and tiny.\n\n" +
      `# v1.0.1 (2026-01-03)\n\n## 3\n\n- In.\n\n### Smaller changes\n\n- Tiny.\n\n${old}`,
  )
})

test("a day split by the release keeps each entry under its kind on both sides", () => {
  const released = `## 3\n\n### Fixes\n\n- Mended.\n\n${old}`
  const changelog = `## 3\n\n- Late.\n\n### Fixes\n\n- Mended late.\n- Mended.\n\n${old}`
  expect(release(changelog, released)).toBe(
    `## 3\n\n- Late.\n\n### Fixes\n\n- Mended late.\n\n# v1.0.1 (2026-01-03)\n\n## 3\n\n### Fixes\n\n- Mended.\n\n${old}`,
  )
})

test("a release that has its heading is left alone, whatever came since", () => {
  const changelog = `## 4\n\n- New.\n\n# v1.0.1 (2026-01-02)\n\n## 2\n\n- Two.\n\n${old}`
  expect(release(changelog, `## 2\n\n- Two.\n\n${old}`)).toBe(changelog)
})

test("a heading for v1.0.10 is not one for v1.0.1", () => {
  const changelog = "# v1.0.10 (2026-02-01)\n\n## 1\n\n- One.\n"
  expect(release(changelog, changelog)).toStartWith("# v1.0.1 (2026-01-03)\n")
})

test("a release without entries says so", () => {
  expect(release(old, old)).toBe(`# v1.0.1 (2026-01-03)\n\nNothing that changes how nib is used.\n\n${old}`)
})

test("text that is in no entry is refused, not dropped", () => {
  for (const days of ["## 2\n\nA word first.\n\n- Two.\n", "## 2\n\n- Two.\n\n  More on it.\n", "## 2\n\n### Other\n\n- Two.\n"]) {
    expect(() => release(`${days}\n${old}`, old)).toThrow("in no entry")
  }
})

test("the link to a heading is what GitHub makes of it", () => {
  expect(releaseAnchor("v2026.12.5", "2026-12-22")).toBe("v2026125-2026-12-22")
})
