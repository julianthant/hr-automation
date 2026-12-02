# Salary Cost Transfer

The dashboard runs one UCPath transfer per EID, effective date, and position number. Enter each triple as `EID MM/DD/YYYY POSITION NUMBER`, separated by commas. Thru Date is the local current date.

Search by Earns End Date and select the employment record by an exact match in the Position Number column. The search step verifies readback and selects all eligible payroll rows. Dry Run stops here before creating a UCPath draft.

Save assigns the SCT ID. Run opens the redistribution page. Apply Work-study to every pay-period group, build the comments from Pay Period End Date, and select Other (Specify in Comments). After Validate and Save, read the Errors/Warnings tab. UCPath combination-code communication error (31001,94) triggers one retry of the failed action on the same Initiated draft. A rejected Submit is preceded by fresh validation before the retry. Other validation messages stop before another Submit. After Submit, verify the Submitted status and the matching SCT ID in the Pending approval header before publishing the submitted ID.

The first Save creates server-side state. A durable reservation in the tracker runtime directory blocks another automated write for the same EID, position, and effective date, including after interrupted saves or submissions. If an earlier attempt reached Save, inspect its draft and approval status in Review Salary Cost Transfer before taking further action.
