import path from "node:path";
import { PATHS, UCPATH_SMART_HR_URL } from "@hr-automation/services/config";

export const HR_TASKS_URL = UCPATH_SMART_HR_URL;

export const RELATIONSHIP_MAP: Record<string, string> = {
  mom: "Parent",
  mother: "Parent",
  mum: "Parent",
  ma: "Parent",
  dad: "Parent",
  father: "Parent",
  papa: "Parent",
  pa: "Parent",
  parent: "Parent",
  brother: "Sibling",
  sister: "Sibling",
  sibling: "Sibling",
  bro: "Sibling",
  sis: "Sibling",
  grandmother: "Grand Parent",
  grandma: "Grand Parent",
  grandfather: "Grand Parent",
  grandpa: "Grand Parent",
  "grand parent": "Grand Parent",
  grandparent: "Grand Parent",
  child: "Child",
  son: "Child",
  daughter: "Child",
  grandchild: "Grandchild",
  grandson: "Grandchild",
  granddaughter: "Grandchild",
  aunt: "Other Relative",
  uncle: "Other Relative",
  cousin: "Other Relative",
  "other relative": "Other Relative",
  spouse: "Spouse",
  husband: "Spouse",
  wife: "Spouse",
  "domestic partner": "Domestic Partner Adult",
  partner: "Domestic Partner Adult",
  "domestic partner child": "Domestic Partner Child",
  friend: "Friend",
  neighbor: "Neighbor",
  roommate: "Roommate",
  ward: "Ward",
  other: "Other",
  "medical provider": "Medical Provider",
  doctor: "Medical Provider",
};

export const DEFAULT_RELATIONSHIP = "Other";

export function mapRelationship(raw: string): string {
  const key = raw.trim().toLowerCase();
  return RELATIONSHIP_MAP[key] ?? DEFAULT_RELATIONSHIP;
}

export const TRACKER_DIR = path.join(".tracker", "emergency-contact");
export const ROSTERS_DIR = PATHS.dataRostersDir;
