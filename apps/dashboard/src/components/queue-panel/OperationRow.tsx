import {
  OperationRowUnified,
  type OperationRowUnifiedProps,
} from "./operation-row-variants";

export type OperationRowProps = OperationRowUnifiedProps;

export function OperationRow(props: OperationRowProps) {
  return <OperationRowUnified {...props} />;
}
