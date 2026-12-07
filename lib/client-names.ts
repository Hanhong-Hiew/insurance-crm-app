export function normalizeClientName(value: string): string {
  return value.replace(/\s+/g, " ").trim().toUpperCase();
}

export function matchesSearch(value: unknown, query: string): boolean {
  const text = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return text(value).includes(text(query));
}
