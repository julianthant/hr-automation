# Comp Update

Comp Update starts under Payroll in the dashboard. Enter one Empl ID. The Dry run setting prepares and verifies both PayPath tabs without clicking Save and Submit.

Person Organizational Summary must show exactly one active HDH employment record. Concurrent non-HDH jobs are allowed. Multiple active HDH records stop the run before the Workforce Job Summary lookup, regardless of job title. It joins the General, Job Information, and Work Location history by employment record, effective date, and sequence. The effective date is 70 calendar days after the first STDT 3 hire or promotion. Later STDT 4 promotions, position changes, and LAT actions block the update. New Kronos must show positive daily hours in the current or previous pay period for the same Empl ID.

PayPath must show the verified employment record and position. Job Data receives the effective date, PAY/EQU, $18.25 after verifying the prior $18.00 rate, and the increase comment. Additional Pay Data receives the same comment. The UCPath audit images show the Workforce Job Summary General, Job Information, and Work Location tabs, the completed Job Data form, and the submitted PayPath receipt. Each receipt must match the Empl ID and record.

Before Save and Submit, an exclusive file in the tracker's runtime directory reserves the Empl ID, employment record, and effective date. An existing receipt prevents a duplicate. A reservation without a receipt requires manual reconciliation in UCPath. The reservation stays with its tracker directory and does not cover submissions made outside it.
