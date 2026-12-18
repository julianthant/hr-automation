import type { EmergencyContactRecord } from "./schema.js";

const SAME_AS_EMPLOYEE_LABEL = "(same as employee)";
const NO_ADDRESS_LABEL = "(none)";

type EmergencyContactDetails = EmergencyContactRecord["emergencyContact"];

export function buildContactAddressSummary(contact: EmergencyContactDetails): string {
  if (contact.sameAddressAsEmployee) return SAME_AS_EMPLOYEE_LABEL;
  if (!contact.address) return NO_ADDRESS_LABEL;
  return [contact.address.street, contact.address.city, contact.address.state, contact.address.zip, contact.address.country]
    .filter((s): s is string => Boolean(s))
    .join(", ");
}

export function buildContactPhoneSummary(contact: EmergencyContactDetails): string {
  return contact.cellPhone || contact.homePhone || contact.workPhone || "";
}

export function applyPrefilledToEmergencyContactRecord(
  record: EmergencyContactRecord,
  data: Record<string, unknown>,
): EmergencyContactRecord {
  const employee = { ...record.employee };
  const emergencyContact = { ...record.emergencyContact };

  if (typeof data.emplId === "string" && data.emplId.trim().length > 0) {
    const emplId = data.emplId.trim();
    if (!/^\d{5,}$/.test(emplId)) {
      throw new Error(
        `Emergency contact rerun: operator-supplied Employee ID "${emplId}" is not a valid UCPath EID (expected 5+ digits) — refusing to attach the contact to a malformed/wrong employee`,
      );
    }
    employee.employeeId = emplId;
  }
  if (typeof data.employeeName === "string" && data.employeeName.trim().length > 0) {
    employee.name = data.employeeName.trim();
  }
  if (typeof data.contactName === "string" && data.contactName.trim().length > 0) {
    emergencyContact.name = data.contactName.trim();
  }
  if (typeof data.relationship === "string" && data.relationship.trim().length > 0) {
    emergencyContact.relationship = data.relationship.trim();
  }
  if (typeof data.contactPhone === "string" && data.contactPhone.trim().length > 0) {
    const phone = data.contactPhone.trim();
    if (phone !== buildContactPhoneSummary(record.emergencyContact).trim()) {
      emergencyContact.cellPhone = phone;
      emergencyContact.homePhone = null;
      emergencyContact.workPhone = null;
    }
  }

  if (typeof data.contactAddress === "string") {
    const addr = data.contactAddress.trim();
    if (addr === SAME_AS_EMPLOYEE_LABEL) {
      emergencyContact.sameAddressAsEmployee = true;
      emergencyContact.address = null;
    } else if (
      addr.length > 0
      && addr !== NO_ADDRESS_LABEL
      && addr !== buildContactAddressSummary(record.emergencyContact).trim()
    ) {
      emergencyContact.sameAddressAsEmployee = false;
      emergencyContact.address = { street: addr };
    }
  }

  return {
    ...record,
    employee,
    emergencyContact,
  };
}

export function hasEmergencyContactPrefilledOverrides(
  record: EmergencyContactRecord,
  data: Record<string, unknown>,
): boolean {
  const effective = applyPrefilledToEmergencyContactRecord(record, data);
  return (
    effective.employee.employeeId !== record.employee.employeeId
    || effective.employee.name !== record.employee.name
    || effective.emergencyContact.name !== record.emergencyContact.name
    || effective.emergencyContact.relationship !== record.emergencyContact.relationship
    || effective.emergencyContact.cellPhone !== record.emergencyContact.cellPhone
    || effective.emergencyContact.sameAddressAsEmployee !== record.emergencyContact.sameAddressAsEmployee
    || JSON.stringify(effective.emergencyContact.address ?? null)
      !== JSON.stringify(record.emergencyContact.address ?? null)
  );
}
