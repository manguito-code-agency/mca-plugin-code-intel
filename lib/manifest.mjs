import { readFileSync } from "node:fs";

const MANIFEST = new URL("../mca-plugin.json", import.meta.url);

export function loadManifest() {
  return JSON.parse(readFileSync(MANIFEST, "utf8"));
}

export function connector(manifest, name) {
  return manifest.contributes.connectors.find((item) => item.name === name);
}

export function packageSpec(manifest, name) {
  return connector(manifest, name).args.find((arg) => /(==|@)\d/.test(arg));
}

export function toolRequirements(manifest, platform, choices) {
  return manifest.requires.filter(
    (item) =>
      item.kind === "tool" &&
      (item.os === undefined || item.os.includes(platform)) &&
      (item.when === undefined || choices[item.when.config] === item.when.is),
  );
}
