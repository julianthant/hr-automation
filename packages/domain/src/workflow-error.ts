export class WorkflowError<TCode extends string = string> extends Error {
  public readonly code?: TCode;

  constructor(message: string, code?: TCode) {
    super(message);
    this.name = "WorkflowError";
    this.code = code;
  }
}
