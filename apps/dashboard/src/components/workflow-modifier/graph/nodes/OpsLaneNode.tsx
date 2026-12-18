import type { JSX } from "react";
import { memo } from "react";
import type { NodeProps } from "@xyflow/react";
import { Workflow } from "lucide-react";
import { LaneShell } from "./LaneShell.js";
import { useLaneInteraction } from "../lane-interaction.js";
import type { OpsLaneGraphNode } from "../graph-types.js";

function OpsLaneNodeImpl({ id, data, selected }: NodeProps<OpsLaneGraphNode>): JSX.Element {
  const { isCollapsed, toggleCollapsed, dryRun } = useLaneInteraction();
  return (
    <LaneShell
      icon={Workflow}
      eyebrow="Ops"
      title={data.label}
      ops={data.ops}
      collapsed={isCollapsed(id)}
      onToggleCollapse={() => toggleCollapsed(id)}
      selected={selected}
      accentClass="text-log-violet"
      hasTarget
      hasSource
      dryRunOn={dryRun.on}
      dryRun={dryRun.forStep(data.step)}
      badge={
        <span className="rounded-full border border-border bg-secondary px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-muted-foreground">
          read-only
        </span>
      }
    />
  );
}

export const OpsLaneNode = memo(OpsLaneNodeImpl);
