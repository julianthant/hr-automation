export function createOperatorDiscardError(): Error {
  const err = new Error("operator discarded OCR prep");
  err.name = "OcrPrepareOperatorDiscardAbort";
  return err;
}
