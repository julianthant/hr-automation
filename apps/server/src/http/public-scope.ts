interface AllowRule {
  method: string;
  re: RegExp;
}

const PUBLIC_CAPTURE_ALLOW: readonly AllowRule[] = [
  { method: "GET", re: /^\/capture\/[^/]+$/ },
  { method: "GET", re: /^\/capture-assets\/[^/]+$/ },
  { method: "GET", re: /^\/api\/capture\/manifest\/[^/]+$/ },
  { method: "POST", re: /^\/api\/capture\/upload$/ },
  { method: "POST", re: /^\/api\/capture\/replace-photo$/ },
  { method: "POST", re: /^\/api\/capture\/delete-photo$/ },
  { method: "POST", re: /^\/api\/capture\/reorder$/ },
  { method: "POST", re: /^\/api\/capture\/finalize$/ },
];

export function isPublicCaptureRequestAllowed(method: string, path: string): boolean {
  const m = method.toUpperCase();

  if (m === "OPTIONS") return true;
  return PUBLIC_CAPTURE_ALLOW.some((r) => r.method === m && r.re.test(path));
}
