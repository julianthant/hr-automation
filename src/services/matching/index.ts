export { levenshteinDistance } from "./levenshtein.js";
export { normalizeEid } from "@hr-automation/domain/identity/eid";
export {
  scoreNameMatch,
  classifyNameSimilarity,
  correctNameSpelling,
  TOKEN_VARIANT_MAX,
  normalizeUsAddress,
  compareUsAddresses,
  formatAddressOneLine,
  hasMeaningfulAddress,
  inferEmergencyContactSameAddress,
  matchAgainstRoster,
  precomputeRoster,
  findRosterRowByEid,
  evaluateRosterIdentityTrust,
  shouldSkipPersonLookupForRosterTrust,
} from "./match.js";
export type {
  NameMatchResult,
  NameSimilarityTier,
  AddressLike,
  NormalizedAddress,
  RosterRow,
  TokenizedRosterRow,
  RosterMatchResult,
} from "./match.js";
export {
  __resetRosterCacheForTests,
  findLatestRoster,
  listRosters,
  loadRoster,
} from "./roster-loader.js";
export type { RosterFileRef } from "./roster-loader.js";
