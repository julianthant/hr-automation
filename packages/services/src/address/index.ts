import { log } from "@hr-automation/tracker/log";
import { geocodeWithCensus } from "./census.js";
import { hasResolvableStreet, isLikelyUsAddress } from "@hr-automation/domain/address/format";
import { geocodeWithNominatim } from "./nominatim.js";
import type { AddressInput, AddressResolution } from "@hr-automation/domain/address/types";

export interface ResolveAddressOptions {
  fetch?: typeof fetch;
  enableGeocoding?: boolean;
}

export async function resolveAddress(
  input: AddressInput,
  opts: ResolveAddressOptions = {},
): Promise<AddressResolution | null> {
  if (!hasResolvableStreet(input)) return null;
  if (opts.enableGeocoding === false) return null;

  const fetchImpl = opts.fetch ?? fetch;

  try {
    if (isLikelyUsAddress(input)) {
      const census = await geocodeWithCensus(input, fetchImpl);
      if (census) return census;
    }
    return await geocodeWithNominatim(input, fetchImpl);
  } catch (err) {
    log.warn(`[address/resolve] enrichment error: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

export type { AddressInput, AddressResolution, ResolvedAddress, AddressChange } from "@hr-automation/domain/address/types";
export { formatAddressOneLine, hasResolvableStreet, isLikelyUsAddress, isUsCountry, normalizeCountryHint, diffAddressFields } from "@hr-automation/domain/address/format";
