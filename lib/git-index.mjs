import { createHash } from "node:crypto";

const HASHES = [
  ["sha1", 20],
  ["sha256", 32],
];
const STAT_BYTES = 40;
const EXTENDED = 0x4000;

function hashBytes(data) {
  const found = HASHES.find(([name, size]) =>
    createHash(name)
      .update(data.subarray(0, -size))
      .digest()
      .equals(data.subarray(-size)),
  );
  return found?.[1];
}

export function trackedNames(data) {
  const size = hashBytes(data);
  if (size === undefined || ![2, 3].includes(data.readUInt32BE(4))) return null;
  const names = [];
  let at = 12;
  for (let left = data.readUInt32BE(8); left > 0; left -= 1) {
    const flags = at + STAT_BYTES + size;
    const start = flags + (data.readUInt16BE(flags) & EXTENDED ? 4 : 2);
    const end = data.indexOf(0, start);
    if (end === -1) return null;
    names.push(data.toString("utf8", start, end));
    at += Math.floor((end - at) / 8) * 8 + 8;
  }
  return names;
}
