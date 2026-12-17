export function validWebUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  const url = URL.parse(value);
  return Boolean(url && !url.username && !url.password);
}

export function validRosterUrl(value: string | undefined): boolean {
  return Boolean(value && validWebUrl(value) && /^https:/i.test(value));
}
