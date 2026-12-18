export function maskSsn(ssn: string | undefined | null): string {
  if (!ssn) return "";
  const digits = ssn.replace(/-/g, "");
  if (digits.length < 4) return "***";
  return `***-**-${digits.slice(-4)}`;
}

export function isUcpathRejectedSsn(ssn: string | undefined | null): boolean {
  if (!ssn) return false;
  const digits = ssn.replace(/\D/g, "");
  if (digits.length !== 9) return false;
  const area = Number(digits.slice(0, 3));
  return area >= 900 && area <= 999;
}

export function ssnForUcpathEntry(ssn: string | undefined | null): string | undefined {
  if (!ssn) return undefined;
  return isUcpathRejectedSsn(ssn) ? undefined : ssn;
}
