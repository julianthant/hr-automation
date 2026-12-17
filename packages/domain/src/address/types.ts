export interface AddressInput {
  street?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  country?: string | null;
}

export interface ResolvedAddress {
  street: string;
  city: string;
  state: string;
  zip: string;
  country?: string;
}

export type AddressConfidence = "exact" | "approximate" | "unverified";
export type AddressSource = "nominatim" | "census" | "none";

export interface AddressChange {
  field: keyof ResolvedAddress;
  from: string;
  to: string;
}

export interface AddressResolution {
  address: ResolvedAddress;
  confidence: AddressConfidence;
  source: AddressSource;
  matchedLine?: string;
  changes: AddressChange[];
}
