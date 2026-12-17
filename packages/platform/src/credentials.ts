export class EnvValidationError extends Error {
  constructor(missing: string[]) {
    const msg = `Missing or invalid required configuration: ${missing.join(", ")}.`;
    super(msg);
    this.name = "EnvValidationError";
  }
}

export function validateEnv(): { userId: string; password: string } {
  const required = ["UCPATH_USER_ID", "UCPATH_PASSWORD"] as const;
  const missing = required.filter((key) => !process.env[key]?.trim());
  if (missing.length > 0) {
    throw new EnvValidationError([...missing]);
  }
  return {
    userId: process.env.UCPATH_USER_ID!,
    password: process.env.UCPATH_PASSWORD!,
  };
}
