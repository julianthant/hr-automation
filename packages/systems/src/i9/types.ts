export interface I9EmployeeInput {
  firstName: string;
  middleName?: string;
  lastName: string;
  ssn?: string;
  dob: string;
  email: string;
  departmentNumber: string;
  startDate: string;
}

export interface I9Result {
  success: boolean;
  profileId: string | null;
  error?: string;
}

export interface I9SearchCriteria {
  lastName?: string;
  firstName?: string;
  ssn?: string;
  profileId?: string;
  employeeId?: string;
}

export interface I9SearchResult {
  rowIndex: number;
  lastName: string;
  firstName: string;
  employer: string;
  worksite: string;
  profileId: string;
  i9Id: string;
  nextAction: string;
  startDate: string;
  createdOn: string;
  navUrl: string;
}
