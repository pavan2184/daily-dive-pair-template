const ANCHOR = Date.UTC(2026, 9, 24);
const ANCHOR_DIVE = 101;

export function gameDateFromDive(diveNumber) {
  if (!Number.isSafeInteger(diveNumber) || diveNumber < 1 || diveNumber > 9999) return null;
  const date = new Date(ANCHOR + (diveNumber - ANCHOR_DIVE) * 86400000);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

export function parseCopiedResult(text, messageId) {
  if (typeof text !== "string" || !Number.isSafeInteger(messageId) || messageId < 1) return null;
  const lines = text.trim().split(/\r?\n/).map(line => line.trim());
  const header = lines[0] ?? "";
  if (/\b(unlimited|archive|practice|puffer|party|pack)\b/i.test(lines.slice(0, 3).join(" "))) return null;
  const match = header.match(/^Krillion(?:\s+Daily\s+Dive)?(?:\s+⟲)?\s*#\s*(\d{1,4})\b/i);
  if (!match) return null;
  const diveNumber = Number(match[1]);
  const gameDate = gameDateFromDive(diveNumber);
  const scoreLine = lines.slice(1).find(Boolean) ?? "";
  const scoreMatch = scoreLine.match(/^(?:Score\s*[:=]?\s*)?(\d{1,4})(?:\s*(?:\/\s*700|pts?|points?))?$/i);
  if (!gameDate || !scoreMatch) return null;
  const score = Number(scoreMatch[1]);
  if (score > 700) return null;
  return { gameDate, diveNumber, score, messageId };
}

export function parseCorrection(text) {
  if (typeof text !== "string") return null;
  const match = text.trim().match(/^\/correct\s+#?(\d{1,4})\s+([12])\s+(\d{1,4})$/i);
  if (!match) return null;
  const diveNumber = Number(match[1]);
  const score = Number(match[3]);
  const gameDate = gameDateFromDive(diveNumber);
  if (!gameDate || score > 700) return null;
  return { gameDate, diveNumber, playerSlot: Number(match[2]), score };
}

export function outcome(first, second) {
  if (first == null || second == null) return "pending";
  return first === second ? "tie" : first > second ? "player1" : "player2";
}
