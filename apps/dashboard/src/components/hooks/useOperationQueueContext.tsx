import { createContext, useContext, type ReactNode } from "react";

const OperationQueueParentRunIdContext = createContext<string | null>(null);

export function OperationQueueParentRunIdProvider({
  parentRunId,
  children,
}: {
  parentRunId: string | null;
  children: ReactNode;
}) {
  return (
    <OperationQueueParentRunIdContext.Provider value={parentRunId}>
      {children}
    </OperationQueueParentRunIdContext.Provider>
  );
}

export function useOptionalOperationQueueParentRunId(): string | null {
  return useContext(OperationQueueParentRunIdContext);
}
