import { afterEach, beforeEach, spyOn } from "bun:test"

/**
 * Have the clock stand still during each test of the file that calls this.
 *
 * CodeMirror parses for 20 ms at a time, and nib's commands wait for the
 * parser only so long. On a busy machine that time can pass with little
 * parsed, and a test would then see another tree than it is about. With the
 * clock held, only a place in the note ends the parsing: a new state's still
 * stops about 3000 characters in.
 */
export function holdClock() {
  let held: { mockRestore(): void }[] = []
  beforeEach(() => {
    held = [spyOn(Date, "now").mockReturnValue(Date.now()), spyOn(performance, "now").mockReturnValue(performance.now())]
  })
  afterEach(() => {
    for (const clock of held) clock.mockRestore()
  })
}
