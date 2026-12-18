import type { JSX } from "react";
import { useCallback, useRef, useState } from "react";
import type { DataBank, DataBankOperation } from "@hr-automation/domain/workflow-design/data-bank";
import { DataBankPalette, type AnnotateKind } from "./graph/DataBankPalette.js";
import { DataBankOpDialog } from "./graph/DataBankOpDialog.js";

interface DataBankSidebarProps {
  bank: DataBank | null;
  onAddOp: (op: DataBankOperation) => void;
  onAddAnnotation: (kind: AnnotateKind) => void;
}

export function DataBankSidebar({ bank, onAddOp, onAddAnnotation }: DataBankSidebarProps): JSX.Element {
  const [dialogOp, setDialogOp] = useState<DataBankOperation | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const dragStartedRef = useRef(false);

  const handleOpClick = useCallback((op: DataBankOperation) => {
    if (dragStartedRef.current) {
      dragStartedRef.current = false;
      return;
    }
    setDialogOp(op);
    setDialogOpen(true);
  }, []);

  const markDragStarted = useCallback(() => {
    dragStartedRef.current = true;
  }, []);

  return (
    <>
      <DataBankPalette
        variant="sidebar"
        bank={bank}
        onAddOp={onAddOp}
        onOpClick={handleOpClick}
        onOpDragStart={markDragStarted}
        onAddAnnotation={onAddAnnotation}
      />
      <DataBankOpDialog
        op={dialogOp}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onAddToCanvas={onAddOp}
      />
    </>
  );
}
