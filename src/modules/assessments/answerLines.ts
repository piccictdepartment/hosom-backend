/** Ruled answer space for a structured question. */

export const ANSWER_LINE_MIN = 2;
export const ANSWER_LINE_MAX = 40;

/** Starting point used until a lecturer sets the lines: about two lines per mark, between 4 and 24. */
export function defaultAnswerLines(marks: number) {
  const safe = Number.isFinite(marks) && marks > 0 ? marks : 5;
  return Math.max(4, Math.min(24, Math.round(safe * 2)));
}

export function resolveAnswerLines(type: string, marks: number, lines?: number | null) {
  if (type !== "STRUCTURED") return null;
  if (typeof lines === "number" && Number.isInteger(lines) && lines >= ANSWER_LINE_MIN && lines <= ANSWER_LINE_MAX) return lines;
  return defaultAnswerLines(marks);
}
