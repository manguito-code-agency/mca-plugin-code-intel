const ANSI = /\p{Cc}\[[0-?]*[ -/]*[@-~]/gu;
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu;

export function clean(text, max = 80) {
  const plain = String(text).replace(ANSI, "").replace(UNPRINTABLE, "?");
  return plain.length > max ? `${plain.slice(0, max - 3)}...` : plain;
}

export function nameList(names, max = 8) {
  const shown = names.slice(0, max).map((name) => clean(name, 60));
  const rest = names.length - shown.length;
  return `${shown.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
}
