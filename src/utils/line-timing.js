// Timing edits for synced lines. Each returns a new line whose words run back to back.

// Ends each word where the next one starts, and the last word at the line end.
export const linkWordEnds = (words, lineEndMs) =>
  words.map((word, index) => ({ ...word, end_ms: words[index + 1]?.start_ms ?? lineEndMs }))
