import { Plus } from "lucide-react";

export function StartRunButton({ onClick, busyCount }: { onClick: () => void; busyCount?: number }) {
  return <button type="button" className="relative" aria-label="Start run" title="Start run" onClick={onClick}>
    <Plus aria-hidden />
    {!!busyCount && <span className="absolute top-0 right-0 size-1.5 rounded-full bg-warning" />}
  </button>;
}
