import { existsSync } from "node:fs";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

if (process.env.HR_AUTOMATION_DUO_WEBAUTHN === undefined) {
  process.env.HR_AUTOMATION_DUO_WEBAUTHN = "1";
}
