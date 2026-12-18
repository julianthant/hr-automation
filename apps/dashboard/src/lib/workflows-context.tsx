import { openDashboard } from "./dashboard-navigation.js"
import { createContext, useContext, type ReactNode } from "react"
import { useRead } from "../components/hooks/read-resource.js"
import { prepareDashboard } from "../components/hooks/usePreflight.js"
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types"
import type { WorkflowPresentationConfig } from "@hr-automation/domain/workflow-presentation/types"

export interface WorkflowMetadata {
  name: string
  label: string
  code?: string
  archetype?: string
  category?: string
  iconName?: string
  steps: string[]
  systems: string[]
  detailFields: Array<{ key: string; label: string; editable?: boolean; displayInGrid?: boolean; multiline?: boolean; conditional?: boolean; inputKind?: "text" | "id" | "date"; group?: string }>
  matchKey?: string
  runtimePolicy?: WorkflowRuntimePolicy
  presets?: Array<{ id: string; label: string; skipSteps: string[]; description?: string }>
  presentation?: WorkflowPresentationConfig
}

const WorkflowsContext = createContext<WorkflowMetadata[] | null>(null)

function isWorkflowMetadata(item: unknown): item is WorkflowMetadata {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false
  const o = item as Record<string, unknown>
  if (typeof o.name !== "string") return false
  if (typeof o.label !== "string") return false
  if (!Array.isArray(o.steps) || !o.steps.every((s) => typeof s === "string")) return false
  if (!Array.isArray(o.systems) || !o.systems.every((s) => typeof s === "string")) return false
  if (!Array.isArray(o.detailFields)) return false
  for (const field of o.detailFields) {
    if (!field || typeof field !== "object" || Array.isArray(field)) return false
    const f = field as Record<string, unknown>
    if (typeof f.key !== "string" || typeof f.label !== "string") return false
  }
  if (o.category !== undefined && typeof o.category !== "string") return false
  if (o.iconName !== undefined && typeof o.iconName !== "string") return false
  if (o.matchKey !== undefined && typeof o.matchKey !== "string") return false
  if (
    o.runtimePolicy !== undefined &&
    (!o.runtimePolicy || typeof o.runtimePolicy !== "object" || Array.isArray(o.runtimePolicy))
  ) return false
  if (o.presets !== undefined) {
    if (!Array.isArray(o.presets)) return false
    for (const preset of o.presets) {
      if (!preset || typeof preset !== "object" || Array.isArray(preset)) return false
      const p = preset as Record<string, unknown>
      if (typeof p.id !== "string" || typeof p.label !== "string") return false
      if (!Array.isArray(p.skipSteps) || !p.skipSteps.every((s) => typeof s === "string")) return false
      if (p.description !== undefined && typeof p.description !== "string") return false
    }
  }
  if (
    o.presentation !== undefined &&
    (!o.presentation || typeof o.presentation !== "object" || Array.isArray(o.presentation))
  ) return false
  return true
}

export function parseWorkflowDefinitionsResponse(data: unknown): WorkflowMetadata[] {
  if (!Array.isArray(data)) {
    throw new Error(`workflow-definitions: expected array, got ${typeof data}`)
  }
  const validated: WorkflowMetadata[] = []
  for (const item of data) {
    if (isWorkflowMetadata(item)) {
      validated.push(item)
    } else {
      console.warn("workflow-definitions: skipping malformed entry", item)
    }
  }
  return validated
}

export async function readDefinitions(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`workflow-definitions: HTTP ${response.status}`)
  const workflows = parseWorkflowDefinitionsResponse(await response.json())
  void prepareDashboard(signal)
  return workflows
}

async function loadDashboard(url: string, signal: AbortSignal) {
  const registry = await readDefinitions(url, signal)
  if (!signal.aborted) openDashboard(registry)
  return registry
}

export function WorkflowsProvider({ children }: { children: ReactNode }) {
  const { data: workflows, error, refresh } = useRead("/api/workflow-definitions", loadDashboard)

  if (error) {
    return (
      <div role="alert" className="mx-auto max-w-lg p-6 text-sm">
        <div className="mb-3 wrap-anywhere text-ui-danger">Failed to load workflow config: {error.message}</div>
        <button
          type="button"
          onClick={refresh}
          className="relay-secondary focus-visible:outline-2 focus-visible:outline-ui-info"
        >
          Retry
        </button>
      </div>
    )
  }
  if (!workflows) return <div role="status" className="p-6 text-sm text-ui-secondary">Loading workflows…</div>
  return <WorkflowsContext.Provider value={workflows}>{children}</WorkflowsContext.Provider>
}

export function useWorkflows(): WorkflowMetadata[] {
  const ctx = useContext(WorkflowsContext)
  if (!ctx) throw new Error("useWorkflows must be used inside WorkflowsProvider")
  return ctx
}

export function useWorkflow(name: string): WorkflowMetadata | undefined {
  return useWorkflows().find((w) => w.name === name)
}

export function autoLabel(key: string): string {
  return key
    .replace(/[-_]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim()
}
