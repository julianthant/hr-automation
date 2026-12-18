import type { Page, Locator, FrameLocator } from "playwright";

export const UCPATH_CONTENT_FRAME_SELECTOR = "#main_target_win0";

export function getContentFrame(page: Page): FrameLocator {
  return page.frameLocator(UCPATH_CONTENT_FRAME_SELECTOR);
}

export const smartHR = {
  employmentRecordSelect: (f: FrameLocator): Locator => f.getByRole("combobox", { name: "Employment Record Number", exact: true }),
  transactionBody: (f: FrameLocator): Locator => f.locator("body"),
  transactionLinkById: (f: FrameLocator, id: string): Locator => f.locator(`[id="${id}"]`),
  sidebarNavigationToggle: (page: Page): Locator =>
    page.getByRole("button", { name: "Navigation Area" }),

  templateInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Select Template" }),

  effectiveDateInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Effective Date" }),

  createTransactionButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Create Transaction" }),

  reasonCodeSelect: (f: FrameLocator): Locator => f.getByLabel("Reason Code"),

  continueButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Continue" }),

  transactionDetailsPersonName: (f: FrameLocator): Locator =>
    f.locator("#PERSON_NAME_NAME_DISPLAY"),

  tab: {
    personalData: (f: FrameLocator): Locator =>
      f.getByRole("tab", { name: "Personal Data" }),
    jobData: (f: FrameLocator): Locator =>
      f.getByRole("tab", { name: "Job Data" }),
    earnsDist: (f: FrameLocator): Locator =>
      f.getByRole("tab", { name: "Earns Dist" }),
    employeeExperience: (f: FrameLocator): Locator =>
      f.getByRole("tab", { name: "Employee Experience" }),
  },

  saveAndSubmitButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Save and Submit" }).first(),

  cancelTransactionButton: (f: FrameLocator): Locator =>
    f.locator('input[id^="HR_TBH_WRK_TBH_CANCEL"]').first(),

  confirmationOkButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "OK" }),

  errorBanner: (f: FrameLocator): Locator =>
    f.locator(".PSERROR, #ALERTMSG, .ps_alert-error"),

  personMatchFoundHeading: (f: FrameLocator): Locator =>
    f.getByText("Person Match Found", { exact: true }),

  personMatchNotAMatchButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Not a Match - Continue with Hire" }),

  selectAnActionHeading: (f: FrameLocator): Locator =>
    f.getByText("Select an Action", { exact: true }),

  createNewEmployeeInstanceHireOption: (f: FrameLocator): Locator =>
    f.getByText("Create a new employee instance using Hire as the action.", { exact: true }),

  personMatchCandidateRows: (f: FrameLocator): Locator =>
    f.getByRole("row").filter({ has: f.getByRole("button", { name: "Select", exact: true }) }),

  deleteSelectedTransactionsButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Delete Selected Transactions" }),
};

export const personalData = {
  legalFirstName: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Legal First Name" }),
  legalLastName: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Legal Last Name" }),
  legalMiddleName: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Legal Middle Name" }),

  preferredFirstName: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "First Name", exact: true }),
  preferredLastName: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Last Name", exact: true }),
  preferredMiddleName: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Middle Name", exact: true }),

  dateOfBirth: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Date of Birth" }),

  nationalId: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "National ID", exact: true }),

  addressLine1: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Address Line 1" }),
  addressLine2: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Address Line 2", exact: true }),
  city: (f: FrameLocator): Locator => f.getByRole("textbox", { name: "City" }),
  state: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "State" }),
  postalCode: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Postal Code" }),

  phoneTypeSelect: (f: FrameLocator): Locator =>
    f.locator('[id="HR_TBH_G_SCR_WK_TBH_G_LG_DD1$6"]'),

  phoneNumberInput: (f: FrameLocator): Locator =>
    f.locator('[id="HR_TBH_G_SCR_WK_TBH_G_SH_EDIT2$6"]'),

  phonePreferredCheckbox: (f: FrameLocator): Locator =>
    f.locator('[id="HR_TBH_G_SCR_WK_TBH_G_CHK3$6"]'),

  emailTypeSelect: (f: FrameLocator): Locator =>
    f.locator('[id="HR_TBH_G_SCR_WK_TBH_G_LG_DD1$7"]'),

  emailAddressInput: (f: FrameLocator): Locator =>
    f.locator('[id="HR_TBH_G_SCR_WK_TBH_G_LG_EDIT2$7"]'),

  trackerProfileIdInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Tracker Profile ID" }),
};

export const comments = {
  commentsTextarea: (f: FrameLocator): Locator =>
    f.locator("#HR_TBH_WRK_DESCRLONG_NOTES"),

  initiatorCommentsTextarea: (f: FrameLocator): Locator =>
    f.locator("#UC_SS_TRANSACT_COMMENTS"),
};

export const termination = {
  overrideLastDateWorkedCheckbox: (f: FrameLocator): Locator =>
    f.locator('input[type="checkbox"][id^="HR_TBH_SCR_WRK_TBH_CHK2$"]'),

  lastDateWorkedInput: (f: FrameLocator): Locator =>
    f.locator('input[id^="HR_TBH_SCR_WRK_TBH_DATE$"]'),
};

export const jobData = {
  positionNumberInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Position Number", exact: true }),

  employeeClassificationInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Employee Classification" }),

  compRateCodeInput: (f: FrameLocator): Locator =>
    f
      .getByRole("textbox", { name: "Comp Rate Code" })
      .or(f.locator('input[id="HR_TBH_G_SCR_WK_TBH_G_SH_EDIT1$0"]'))
      .or(f.locator('input[id="HR_TBH_G_SCR_WK_TBH_G_SH_PROMPT1$11"]'))
      .or(f.locator('input[id="HR_TBH_G_SCR_WK_TBH_G_SH_PROMPT1$0"]'))
      .or(f.locator('input[id="HR_TBH_G_SCR_WK_TBH_G_SH_EDIT1$11"]')),

  compensationRateInput: (f: FrameLocator): Locator =>
    f
      .getByRole("textbox", { name: "Compensation Rate" })
      .or(f.locator('input[id="HR_TBH_G_SCR_WK_TBH_G_SH_EDIT2$0"]'))
      .or(f.locator('input[id="HR_TBH_G_SCR_WK_TBH_G_SH_NUM2$11"]'))
      .or(f.locator('input[id="HR_TBH_G_SCR_WK_TBH_G_SH_NUM2$0"]'))
      .or(f.locator('input[id="HR_TBH_G_SCR_WK_TBH_G_SH_EDIT2$11"]')),

  compensationFrequencyInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Compensation Frequency" }),

  expectedJobEndDateInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Expected Job End Date" }),
};

export const personSearch = {
  searchTypeSelect: (f: FrameLocator): Locator =>
    f.locator("#HCR_SM_PARM_VW_SM_TYPE"),

  parameterCodeInput: (f: FrameLocator): Locator =>
    f.locator("#HCR_SM_PARM_VW_SM_PARM_CD"),

  loadFormButton: (f: FrameLocator): Locator =>
    f.locator("#PTS_CFG_CL_WRK_PTS_SRCH_BTN"),

  resultCodeInput: (f: FrameLocator): Locator =>
    f.locator('[id="DERIVED_HCR_SM_SM_RSLT_CD"]'),

  ssnInput: (f: FrameLocator): Locator =>
    f.locator('[id="DERIVED_HCR_SM_SM_CHAR_INPUT$0"]'),

  firstNameInput: (f: FrameLocator): Locator =>
    f.locator('[id="DERIVED_HCR_SM_SM_CHAR_INPUT$1"]'),

  lastNameInput: (f: FrameLocator): Locator =>
    f.locator('[id="DERIVED_HCR_SM_SM_CHAR_INPUT$2"]'),

  dobInput: (f: FrameLocator): Locator =>
    f.locator('[id="DERIVED_HCR_SM_SM_DATE_INPUT$3"]'),

  ssnLookupButton: (f: FrameLocator): Locator =>
    f.locator('[id="DERIVED_HCR_SM_SM_CHAR_INPUT$prompt$0"]'),

  searchSubmitButton: (f: FrameLocator): Locator =>
    f.locator("#DERIVED_HCR_SM_SM_SEARCH_BTN"),

  resultEmplIdCells: (f: FrameLocator): Locator =>
    f.locator('table[id^="l0PERSON$"] span[id^="EMPLID$"]'),
};

export const jobSummary = {
  campusDiscoveryUcsdLink: (page: Page): Locator =>
    page.getByRole("link", { name: "University of California, San Diego" }),

  emplIdInput: (root: Locator): Locator =>
    root.getByRole("textbox", { name: "Empl ID" }),

  searchButton: (root: Locator): Locator =>
    root.getByRole("button", { name: "Search", exact: true }),

  workLocationTab: (root: Locator): Locator =>
    root
      .getByRole("tab", { name: "Work Location" })
      .or(root.getByRole("link", { name: "Work Location" }))
      .or(root.locator('a:has-text("Work Location")'))
      .first(),

  jobInformationTab: (root: Locator): Locator =>
    root
      .getByRole("tab", { name: "Job Information" })
      .or(root.getByRole("link", { name: "Job Information" }))
      .or(root.locator('a:has-text("Job Information")'))
      .first(),

  personName: (root: Locator): Locator =>
    root
      .locator("#DERIVED_NAME_DISPLAY_NAME")
      .or(root.locator("span.PABOLD11TEXT"))
      .first(),

  generalTab: (root: Locator): Locator =>
    root.getByRole("tab", { name: "General", exact: true }),

  compensationTab: (root: Locator): Locator =>
    root.getByRole("tab", { name: "Compensation", exact: true }),

  historyColumnHeader: (root: Locator, column: "Action" | "Job Code" | "Position Number" | "Hourly Rate"): Locator =>
    root.getByRole("columnheader").filter({ hasText: new RegExp(`^\\s*${column}\\s*$`) }),

  historyGridRange: (root: Locator): Locator =>
    root.getByText(/^\d+(?:-\d+)? of \d+$/, { exact: true }),

  detailEmployeeId: (root: Locator, emplId: string): Locator =>
    root.getByText(emplId, { exact: true }),

  mainTargetIframeProbe: (page: Page): Locator =>
    page.locator("#main_target_win0"),

  searchResultsGrid: (root: Locator): Locator =>
    root
      .locator('[id^="divgbrPTS_CFG_CL_STD_RSL"]')
      .or(root.locator('[id*="SEARCH_RESULT"]'))
      .or(root.locator(".PSLEVEL1GRID")),

  searchResultRows: (root: Locator): Locator =>
    root
      .locator('tr[id^="trPTS_CFG_CL_STD_RSL"], [id*="SEARCH_RESULT"] tr, .PSLEVEL1GRID tr')
      .filter({ hasText: /\d{7,}/ }),

  rowHrStatusCell: (row: Locator): Locator =>
    row
      .locator('span[id*="PTS_CFG_CL_RSLT_NUI_SRCH13"]')
      .or(row.locator('td:has-text("Terminated")'))
      .or(row.locator('span:has-text("Terminated")'))
      .first(),

  rowEmplRecordCell: (row: Locator): Locator =>
    row
      .locator('span[id*="PTS_CFG_CL_RSLT_NUI_SRCH1"]')
      .or(row.locator("td").nth(1))
      .first(),

  rowJobCodeCell: (row: Locator): Locator =>
    row
      .locator('span[id*="PTS_CFG_CL_RSLT_NUI_SRCH11"]')
      .or(row.locator("td").nth(11))
      .first(),

  rowDrillInLink: (row: Locator): Locator =>
    row
      .getByRole("link", { name: /drill in/i })
      .or(row.locator('a[id*="EMPLID"]'))
      .or(row)
      .first(),

  resultDrillLinks: (root: Locator): Locator =>
    root
      .locator('tr[id^="trPTS_CFG_CL_STD_RSL"]')
      .or(root.getByRole("link", { name: /drill in/i }))
      .or(root.locator('a[id*="EMPLID"]')),
};

export const hrTasks = {
  tile: (page: Page): Locator =>
    page.getByRole("link", { name: /HR Tasks/i }).or(page.getByText("HR Tasks")),

  itemList: (page: Page): Locator =>
    page.getByRole("navigation", { name: "HR Tasks Item List" }),

  searchPersonLink: (page: Page): Locator =>
    page.getByRole("link", { name: /^Search Person/ }),

  personOrgSummaryLink: (page: Page): Locator =>
    page.getByRole("link", { name: /^Person Organizational Summary/ }),

  contractPayLink: (page: Page): Locator =>
    page.getByRole("link", {
      name: /^Contract Pay .*select to expand or collapse/,
    }),

  contractPaymentDetailsLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Contract Payment Details", exact: true }),

  updateContractPayNaLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Update Contract Pay NA", exact: true }),

  payPathLink: (page: Page): Locator =>
    page.getByRole("link", {
      name: /^PayPath\/Additional Pay .*select to expand or collapse/,
    }),

  createAdditionalPayLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Create Additional Pay", exact: true }),

  selfServiceAdditionalPayLink: (page: Page): Locator =>
    page.getByRole("link", {
      name: "Self Service Additional Pay",
      exact: true,
    }),

  payPathActionsLink: (page: Page): Locator =>
    page.getByRole("link", { name: "PayPath Actions", exact: true }),

  payPathActionsAcadLink: (page: Page): Locator =>
    page.getByRole("link", { name: "PayPath Actions ACAD", exact: true }),

  payPathActionsStaffLink: (page: Page): Locator =>
    page.getByRole("link", { name: "PayPath Actions STAFF", exact: true }),

  jobDataRelatedLink: (page: Page): Locator =>
    page.getByRole("link", {
      name: /^Job Data Related .*select to expand or collapse/,
    }),

  jobDataLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Job Data", exact: true }),

  ucEmployeeReviewLink: (page: Page): Locator =>
    page.getByRole("link", { name: "UC Employee Review", exact: true }),

  workforceJobSummaryLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Workforce Job Summary", exact: true }),

  personalDataRelatedLink: (page: Page): Locator =>
    page.getByRole("link", {
      name: /^Personal Data Related .*select to expand or collapse/,
    }),

  activitiesLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Activities", exact: true }),

  emergencyContactLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Emergency Contact", exact: true }),

  identificationDataLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Identification Data", exact: true }),

  modifyAPersonLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Modify a Person", exact: true }),

  personChecklistLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Person Checklist", exact: true }),

  personProfilesLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Person Profiles", exact: true }),

  securityClearanceLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Security Clearance", exact: true }),

  ucExternalSystemIdsLink: (page: Page): Locator =>
    page.getByRole("link", { name: "UC External System IDs", exact: true }),

  smartHRTemplatesLink: (page: Page): Locator =>
    page.getByText("Smart HR Templates"),

  smartHRTransactionsLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Smart HR Transactions", exact: true }),

  ssSmartHRTransactionsLink: (page: Page): Locator =>
    page.getByRole("link", { name: "SS Smart HR Transactions", exact: true }),

  smartHRTransactionStatusLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Smart HR Transaction Status", exact: true }),
};

export const personOrgSummary = {

  emplIdInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Empl ID\b/ }).or(f.locator("#UC_ORG_SUM_VW_EMPLID")).first(),

  lastNameInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Last Name\b/ })
      .or(f.locator("#UC_ORG_SUM_VW_PARTNER_LAST_NAME"))
      .first(),

  nameInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Name\b/ })
      .or(f.locator("#UC_ORG_SUM_VW_NAME_DISPLAY"))
      .first(),

  caseSensitiveCheckbox: (f: FrameLocator): Locator =>
    f.getByRole("checkbox", { name: "Case Sensitive" }),

  searchButton: (f: FrameLocator): Locator =>
    f.locator("#PTS_CFG_CL_WRK_PTS_SRCH_BTN"),

  clearButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Clear", exact: true }),

  personIdValue: (f: FrameLocator): Locator =>
    f.locator("#PERSON_NPC_VW_EMPLID").or(
      f.locator("#PER_INST_EMP_VW_OPRID\\$0").or(
        f.locator("#PER_INST_EMP_VW_EMPLID\\$0"),
      ),
    ),

  personNameValue: (f: FrameLocator): Locator =>
    f.locator("#PERSON_NAME_NAME")
      .or(f.locator("#PERSON_NPC_VW_NAME_DISPLAY"))
      .or(f.locator("#PERSON_NPC_VW_NAME_DISPL"))
      .or(f.locator("#PERSON_NPC_VW_NAME"))
      .or(f.locator("[id*='PERSON_NPC_VW'][id*='NAME']").first()),

  body: (f: FrameLocator): Locator =>
    f.locator("body"),

  lastHireDate: (f: FrameLocator): Locator =>
    f.locator("#PER_INST_EMP_VW_LAST_HIRE_DT\\$0"),

  terminationDate: (f: FrameLocator): Locator =>
    f.locator("#PER_INST_EMP_VW_TERMINATION_DT\\$0"),

  terminationReason: (f: FrameLocator): Locator =>
    f.locator("#PER_INST_EMP_VW_DESCR\\$0"),

  nothingYetText: (f: FrameLocator): Locator =>
    f.getByText("Nothing yet"),

  noMatchingValuesText: (f: FrameLocator): Locator =>
    f.getByText("No matching values were found"),

  viewAllLink: (f: FrameLocator): Locator =>
    f.getByRole("link", { name: "View All" }),

  resultsTable: (f: FrameLocator): Locator =>
    f.locator("table[id='tdgbrPTS_CFG_CL_STD_RSL$0']"),

  drillInButton: (f: FrameLocator, rowIndex: number): Locator =>
    f.locator(`[id="PTS_CFG_CL_RSLT_PTS_DRILLIN$40$$IMG$${rowIndex}"]`),

  returnToSearchButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Return to Search", exact: true }),
};

export const payPathActions = {
  emplIdInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Empl ID\b/ }),

  emplRecordInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Empl Record" }),

  nameInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Name", exact: true }),

  businessUnitInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Business Unit", exact: true }),

  businessUnitLookupButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Look up Business Unit" }),

  positionNumberInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Position Number", exact: true }),

  positionNumberLookupButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Look up Position Number" }),

  departmentInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Department", exact: true }),

  departmentLookupButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Look up Department" }),

  jobCodeInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Job Code", exact: true }),

  jobCodeLookupButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Look up Job Code" }),

  employeeClassificationInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Employee Classification", exact: true }),

  employeeClassificationLookupButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Look up Employee Classification" }),

  employeeStatusSelect: (f: FrameLocator): Locator =>
    f.getByRole("combobox", { name: "Employee Status" }),

  caseSensitiveCheckbox: (f: FrameLocator): Locator =>
    f.getByRole("checkbox", { name: "Case Sensitive" }),

  searchButton: (f: FrameLocator): Locator =>
    f.locator("#PTS_CFG_CL_WRK_PTS_SRCH_BTN"),

  clearButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Clear", exact: true }),

  saveAndSubmitButton: (f: FrameLocator): Locator =>
    f.locator("#UC_E102_PP_WRK_SUBMIT_BTN"),

  alertOkButton: (page: Page): Locator =>
    page.getByRole("button", { name: "OK" }),

  employeeNameDisplay: (f: FrameLocator): Locator =>
    f.locator('[id="UC_E102_PP_WRK_NAME_DISPLAY"]')
      .or(f.locator('[id*="NAME_DISPLAY"]').first()),

  effectiveDateInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Effective Date:" }),

  positionChangeReasonInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Position Change Reason:" }),

  positionPoolInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Position Pool:" }),

  jobDataTab: (f: FrameLocator): Locator =>
    f.getByRole("tab", { name: "Job Data" }),

  jobActionInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Action:?$/i }),

  jobActionReasonInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Action Reason:?$/i }),

  jobCompRateInput: (f: FrameLocator): Locator =>
    f.locator('tr[id^="trUC_E102_PP_ERN"]')
      .filter({ has: f.locator('input[id^="UC_E102_PP_COMP_COMP_RATECD$"][value="UCHRLY"]') })
      .locator('input[id^="UC_E102_PP_COMP_COMPRATE$"]'),

  jobDataCommentsInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Job Data Comments:" }),

  additionalPayDataTab: (f: FrameLocator): Locator =>
    f.getByRole("tab", { name: "Additional Pay Data" }),

  initiatorsCommentsInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Initiator's Comments" }),
};

export const ssSmartHRTransactions = {
  detailPersonLink: (f: FrameLocator): Locator => f.locator('[id="NAME$0"]'),

  txnNumberTextbox: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Transaction ID\b/ })
      .or(f.locator("#UC_SS_TBH_DVW_UC_TRANSACT_ID"))
      .first(),

  nameInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Name\b/ })
      .or(f.locator("#UC_SS_TBH_DVW_NAME"))
      .first(),

  emplIdInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Empl ID\b/ })
      .or(f.locator("#UC_SS_TBH_DVW_EMPLID"))
      .first(),

  actionInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Action\b/ })
      .or(f.locator("#UC_SS_TBH_DVW_ACTION"))
      .first(),

  actionLookupButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Look up Action" }),

  approvalStatusSelect: (f: FrameLocator): Locator =>
    f.getByRole("combobox", { name: /^Approval Status\b/ })
      .or(f.locator("select#UC_SS_TBH_DVW_APPR_STATUS"))
      .first(),

  businessUnitInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: /^Business Unit\b/ })
      .or(f.locator("#UC_SS_TBH_DVW_BUSINESS_UNIT"))
      .first(),

  businessUnitLookupButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Look up Business Unit" }),

  caseSensitiveCheckbox: (f: FrameLocator): Locator =>
    f.getByRole("checkbox", { name: "Case Sensitive" }),

  searchButton: (f: FrameLocator): Locator =>
    f.locator("#PTS_CFG_CL_WRK_PTS_SRCH_BTN"),

  clearButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Clear", exact: true }),

  searchResultRows: (f: FrameLocator): Locator =>
    f.locator('tr[id^="trPTS_CFG_CL_STD_RSL"]'),

  noMatchingValuesMessage: (root: Page | FrameLocator): Locator =>
    root.getByText(/No matching values were found/i),

  returnToSearchButton: (root: Page | FrameLocator): Locator =>
    root.getByRole("button", { name: "Return to Search", exact: true }),

  transactionResultRow: (f: FrameLocator, transactionId: string): Locator =>
    f
      .locator('tr[id^="trPTS_CFG_CL_STD_RSL"]')
      .filter({ hasText: transactionId })
      .first()
      .or(f.getByRole("link", { name: transactionId, exact: true }))
      .first(),

  transactionDetailTxnId: (root: Page | FrameLocator): Locator =>
    root.locator("#UC_SS_TRANSACT_UC_TRANSACT_ID"),

  transactionDetailApprovalStatus: (root: Page | FrameLocator): Locator =>
    root.locator("#UC_SS_TRANSACT_APPR_STATUS"),

  transactionDetailHireNames: (root: Page | FrameLocator): Locator =>
    root.locator('a[id^="NAME$"]:not([id*="$span$"])'),

  transactionDetailRoutingStrip: (
    root: Page | FrameLocator,
    transactionId: string,
  ): Locator =>
    root.getByText(
      new RegExp(`^Transaction:\\s*${transactionId}\\s*,\\s*ID:`, "i"),
    ),
};

export const smartHRTransactionStatus = {
  hrReviewStatusSelect: (f: FrameLocator): Locator =>
    f.getByRole("combobox", { name: "HR Review Status" }),

  businessUnitInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Business Unit", exact: true }),

  businessUnitLookupButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Look up Business Unit" }),

  transactionTypeSelect: (f: FrameLocator): Locator =>
    f.getByRole("combobox", { name: "Transaction Type" }),

  emplIdInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Empl ID", exact: true }),

  transactionStatusSelect: (f: FrameLocator): Locator =>
    f.getByRole("combobox", { name: "Transaction Status" }),

  firstNameInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "First Name" }),

  startDateFromInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Start Date From" }),

  startDateFromCalendarButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Calendar Start Date From" }),

  toDateInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "To", exact: true }),

  toDateCalendarButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Calendar To" }),

  lastNameInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Last Name" }),

  downloadButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Download", exact: true }),

  refreshButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Refresh", exact: true }),

  clearButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Clear", exact: true }),

  downloadToExcelButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Download Transaction Status Table to Excel" }),

  returnToSmartHRLink: (f: FrameLocator): Locator =>
    f.getByRole("link", { name: "Smart HR Transactions" }),
};

export const emergencyContact = {
  emplIdInput: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Empl ID" }).first(),

  searchButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Search", exact: true }).first(),

  noMatchMessage: (page: Page): Locator =>
    page.getByText("No matching values were found."),

  drillInLink: (page: Page): Locator =>
    page.getByRole("link", { name: /drill in/i }),

  contactNameInputs: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Contact Name" }),

  primaryContactCheckboxes: (page: Page): Locator =>
    page.getByRole("checkbox", { name: "Primary Contact" }),

  saveButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Save", exact: true }).first(),

  messageDialog: (page: Page): Locator =>
    page.locator("#ptModTable_0"),

  messageDialogOkButton: (page: Page): Locator =>
    page.locator("#ptModTable_0").getByRole("button", { name: "OK", exact: true }),

  saveErrorBanner: (page: Page): Locator =>
    page.locator(".PSERROR, #ALERTMSG, .ps_alert-error").first(),

  addNewRowButton: (page: Page): Locator =>
    page.getByRole("button", { name: /add a new row/i }).first(),

  viewAllLink: (page: Page): Locator =>
    page.getByRole("link", { name: /^View All$/i }).first(),

  contactNameAt: (page: Page, row: number): Locator =>
    page.locator(`input[id="EMERGENCY_CNTCT_CONTACT_NAME$${row}"]`),

  primaryContactAt: (page: Page, row: number): Locator =>
    page.locator(`input[type="checkbox"][id="EMERGENCY_CNTCT_PRIMARY_CONTACT$${row}"]`),

  relationshipAt: (page: Page, row: number): Locator =>
    page.locator(`select[id="EMERGENCY_CNTCT_RELATIONSHIP$${row}"]`),

  sameAddressAt: (page: Page, row: number): Locator =>
    page.locator(`input[type="checkbox"][id="EMERGENCY_CNTCT_SAME_ADDRESS_EMPL$${row}"]`),

  editAddressButtonAt: (page: Page, row: number): Locator =>
    page.locator(`input[id="DERIVED_ADDR_UPDATE_ADDRESS$${row}"]`),

  phoneAt: (page: Page, row: number): Locator =>
    page.locator(`input[id="EMERGENCY_CNTCT_PHONE$${row}"]`),

  relationshipComboBox: (page: Page): Locator =>
    page.getByRole("combobox", { name: "Relationship to Employee" }).first(),

  sameAddressAsEmployeeCheckbox: (page: Page): Locator =>
    page.getByRole("checkbox", { name: "Same Address as Employee" }).first(),

  editAddressButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Edit Address" }).first(),

  address1Input: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Address 1" }).first(),

  cityInput: (page: Page): Locator =>
    page.getByRole("textbox", { name: "City" }).first(),

  stateInput: (page: Page): Locator =>
    page.getByRole("textbox", { name: "State" }).first(),

  postalInput: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Postal" }).first(),

  editAddressOkButton: (page: Page): Locator =>
    page.getByRole("button", { name: "OK", exact: true }).first(),

  phoneInput: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Phone", exact: true }).first(),

  personIdValue: (page: Page): Locator =>
    page.locator("#PERSON_NPC_VW_EMPLID").or(page.locator("#win0divPERSON_NPC_VW_EMPLID")).first(),

  personNameValue: (page: Page): Locator =>
    page.locator("#PERSON_NAME_NAME").or(page.locator("#win0divPERSON_NAME_NAME")).first(),
};

export const oathSignature = {
  getPersonProfileFrame: (page: Page): FrameLocator =>
    page.frameLocator("#ptifrmtgtframe"),

  emplIdInput: (f: FrameLocator): Locator =>
    f.getByRole("textbox", { name: "Empl ID" }),

  searchButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Search", exact: true }),

  clearSearchButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Clear", exact: true }),

  addNewOathLink: (f: FrameLocator): Locator =>
    f
      .locator('[id="DERIVED_JPM_JP_JPM_JP_ADD_CAT_ITM$41$$0"]')
      .or(f.getByRole("link", { name: "Add New Oath Signature Date" }).first()),

  noOathSentinel: (f: FrameLocator): Locator =>
    f.getByText("There are currently no Oath Signature Date", { exact: false }),

  oathDateInput: (f: FrameLocator): Locator =>
    f
      .locator('input[id^="EFFDT"]')
      .or(f.getByRole("textbox", { name: "Oath Signature Date" }))
      .first(),

  oathOkButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "OK", exact: true }),

  oathCancelButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Cancel", exact: true }),

  saveButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Save", exact: true }),

  returnToSearchButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "Return to Search", exact: true }),

  employeeNameDisplay: (f: FrameLocator): Locator =>
    f
      .locator(
        '[id*="PERSON_NAME_NAME_DISPLAY"], [id*="UC_JPM_PRS_I_PERSON_NAME"], [id*="PSXLATITEM_XLATLONGNAME"]',
      )
      .first(),

  existingOathDate: (f: FrameLocator): Locator =>
    f.locator('span[id^="EFFDT"]').first(),

  emplIdDisplay: (f: FrameLocator): Locator =>
    f.locator('span[id^="JPM_PROFILE_EMPLID"]').first(),
};

export const salaryCostTransfer = {
  peopleSoftHomepage: (page: Page): Locator => page.getByRole("button", { name: "PeopleSoft Homepage", exact: true }),
  homepagePicker: (page: Page): Locator => page.getByRole("button", { name: "Homepage Selector", exact: true }),
  ledgerHomepage: (page: Page): Locator => page.getByRole("menuitem", { name: "General Ledger Administration", exact: true }),
  ledgerTasks: (page: Page): Locator => page.getByRole("link", { name: "General Ledger Tasks", exact: true }),
  costTransfer: (page: Page): Locator => page.getByRole("link", { name: /^Cost Transfer .*select to expand or collapse/ }),
  process: (page: Page): Locator => page.getByRole("link", { name: "Process Salary Cost Transfer", exact: true }),
  add: (f: FrameLocator): Locator => f.getByRole("button", { name: "Add", exact: true }),
  earnsEndDate: (f: FrameLocator): Locator => f.getByRole("radio", { name: "Earns End Date", exact: true }),
  fromDate: (f: FrameLocator): Locator => f.getByRole("textbox", { name: "From Date:", exact: true }),
  thruDate: (f: FrameLocator): Locator => f.getByRole("textbox", { name: "Thru Date:", exact: true }),
  emplId: (f: FrameLocator): Locator => f.getByRole("textbox", { name: "Empl ID", exact: true }),
  emplRecord: (f: FrameLocator): Locator => f.getByRole("textbox", { name: "Empl Record", exact: true }),
  recordLookup: (f: FrameLocator): Locator => f.getByRole("button", { name: "Look up Empl Record", exact: true }),
  lookupFrame: (page: Page): FrameLocator => page.frameLocator("iframe[id^='ptModFrame_']:visible"),
  positionRow: (f: FrameLocator, position: string): Locator =>
    f.getByRole("cell", { name: position, exact: true }).locator("xpath=ancestor::tr[1]"),
  recordLink: (row: Locator): Locator => row.getByRole("link", { name: /^\d+$/ }),
  search: (f: FrameLocator): Locator => f.getByRole("button", { name: "Search", exact: true }),
  showPayrollColumns: (f: FrameLocator): Locator => f.getByRole("img", { name: "Show all columns", exact: true }),
  payrollNextRow: (f: FrameLocator): Locator => f.locator('img[id^="OPRID$hdown$img$"]'),
  deselectAll: (f: FrameLocator): Locator => f.getByRole("link", { name: "Deselect All", exact: true }),
  payrollPositions: (f: FrameLocator): Locator => f.locator('[id^="UC_SCT_PRCS_DTL_POSITION_NBR$"]:visible'),
  payrollCheckbox: (f: FrameLocator, index: string): Locator =>
    f.locator(`input[type="checkbox"][id="UC_SCT_PRCS_DTL_SELECTED$${index}"]`),
  payrollCheckboxes: (f: FrameLocator): Locator => f.locator('tr[id^="ftrOPRID$"]').filter({
    has: f.locator('[id^="UC_SCT_PRCS_DTL_PAY_END_DT$"]').filter({ hasText: /^\d{2}\/\d{2}\/\d{4}$/ }),
  }).locator('input[type="checkbox"][id^="UC_SCT_PRCS_DTL_SELECTED$"]:visible'),
  save: (f: FrameLocator): Locator => f.getByRole("button", { name: "Save", exact: true }),
  draftId: (f: FrameLocator): Locator => f.getByText(/^SCT\d+$/),
  run: (f: FrameLocator): Locator => f.getByRole("button", { name: "Run", exact: true }),
  viewAll: (f: FrameLocator): Locator => f.locator('a[id^="UC_RDIST_EARN$hviewall$"]').filter({ hasText: /^View All$/ }),
  workStudy: (f: FrameLocator): Locator => f.locator('select[id^="UC_SCT_EARN_UC_SCT_AWS_PYCK$"]'),
  payPeriodTables: (f: FrameLocator): Locator => f.locator('table[id^="l0UC_SCT_EARNDAT$"]'),
  payPeriodDates: (grid: Locator): Locator => grid.locator('[id^="UC_SCT_EARNDAT_PAY_END_DT$"]'),
  requesterComments: (f: FrameLocator): Locator => f.locator('textarea[id="UC_SCT_HDR_UC_REQSTR_COMMENTS"]'),
  reasonCode: (f: FrameLocator): Locator => f.locator('select[id="UC_SCT_HDR_UC_SCT_REASON_CODE"]'),
  validate: (f: FrameLocator): Locator => f.getByRole("button", { name: "Validate and Save", exact: true }),
  validationTab: (f: FrameLocator): Locator => f.getByRole("tab", { name: "Errors/Warnings", exact: true }),
  validationMessages: (f: FrameLocator): Locator => f.getByRole("textbox", { name: "Errors/Warnings", exact: true }),
  reviewTab: (f: FrameLocator): Locator => f.getByRole("tab", { name: "Review Salary Cost Transfer", exact: true }),
  submit: (f: FrameLocator): Locator => f.getByRole("button", { name: "Submit", exact: true }),
  errors: (f: FrameLocator): Locator => f.locator(".PSERROR:visible, #ALERTMSG:visible, .ps_alert-error:visible"),
  processing: (f: FrameLocator): Locator => f.locator("#processing:visible, #WAIT_win0:visible, .ps_box-processing:visible"),
  transferStatus: (f: FrameLocator): Locator => f.locator('[id="UC_SCT_HDR_UC_SCT_STATUS"]'),
  pendingReceipt: (f: FrameLocator): Locator => f.locator("table.awThreadBoxTitle").filter({
    has: f.getByRole("cell", { name: "Pending", exact: true }),
    hasText: /Run Cntl:\s*SCT\d+\s*,/i,
  }),
};

export const ucpathSelectors = {
  smartHR,
  personalData,
  comments,
  termination,
  jobData,
  personSearch,
  jobSummary,
  hrTasks,
  personOrgSummary,
  payPathActions,
  salaryCostTransfer,
  ssSmartHRTransactions,
  smartHRTransactionStatus,
  emergencyContact,
  oathSignature,
  getContentFrame,
};
