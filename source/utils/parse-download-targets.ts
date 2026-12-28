export function parseDownloadTargetLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return null;
  }

  return trimmed;
}

export function parseDownloadTargetsFromText(text: string): string[] {
  const targets: string[] = [];
  const seen = new Set<string>();

  for (const line of text.split(/\r?\n/)) {
    const target = parseDownloadTargetLine(line);
    if (!target || seen.has(target)) {
      continue;
    }
    seen.add(target);
    targets.push(target);
  }

  return targets;
}
