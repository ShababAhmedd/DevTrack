// "Karim Hossain" → "KH": shown in the round avatars.
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const letters = parts.length > 1 ? [parts[0], parts.at(-1)!] : parts;
  return letters.map((p) => p[0]?.toUpperCase() ?? '').join('');
}
