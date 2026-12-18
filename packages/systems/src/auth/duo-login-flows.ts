import type { Page } from "playwright";
import {
  loginToUCPath,
  loginToACTCrm,
  loginToUKG,
  loginToKuali,
  loginToNewKronos,
  loginToServiceNow,
  loginToOnBase,
} from "./login.js";
import { loginToI9 } from "../i9/login.js";
import { KUALI_SPACE_URL } from "@hr-automation/services/config";

export interface DuoLoginFlow {
  key: string;
  label: string;
  run: (page: Page) => Promise<boolean>;
}

export const DUO_LOGIN_FLOWS: ReadonlyArray<DuoLoginFlow> = [
  { key: "ucpath", label: "UCPath", run: (page) => loginToUCPath(page) },
  { key: "crm", label: "ACT CRM", run: (page) => loginToACTCrm(page) },
  { key: "ukg", label: "UKG (OldKronos)", run: (page) => loginToUKG(page) },
  { key: "kuali", label: "Kuali Build", run: (page) => loginToKuali(page, KUALI_SPACE_URL) },
  { key: "newkronos", label: "New Kronos (WFD)", run: (page) => loginToNewKronos(page) },
  { key: "servicenow", label: "ServiceNow", run: (page) => loginToServiceNow(page) },
  { key: "onbase", label: "OnBase", run: (page) => loginToOnBase(page) },
  { key: "i9", label: "I-9 Complete", run: (page) => loginToI9(page) },
];
