import type { WorkflowMetadata } from './types.js'

const registry = new Map<string, WorkflowMetadata>()

export function register(metadata: WorkflowMetadata): void {
  registry.set(metadata.name, metadata)
}

export function getAll(): WorkflowMetadata[] {
  return [...registry.values()]
}

export function getByName(name: string): WorkflowMetadata | undefined {
  return registry.get(name)
}

export function clear(): void {
  registry.clear()
}

const ACRONYMS: ReadonlySet<string> = new Set([
  'EID', 'CRM', 'I9', 'HR', 'UCSD', 'UKG', 'SSO', 'API', 'CSV', 'PDF',
  'UC', 'WFD', 'UCPATH', 'PII', 'URL', 'JSON', 'YAML',
])

export function autoLabel(key: string): string {
  return key
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/\s+/)
    .map((word) => {
      if (!word) return word
      const upper = word.toUpperCase()
      if (ACRONYMS.has(upper)) return upper
      return word.charAt(0).toUpperCase() + word.slice(1)
    })
    .join(' ')
    .trim()
}

export function normalizeDetailField(
  entry: string | { key: string; label: string; editable?: boolean; displayInGrid?: boolean; multiline?: boolean; conditional?: boolean; inputKind?: 'text' | 'id' | 'date'; group?: string },
): { key: string; label: string; editable?: boolean; displayInGrid?: boolean; multiline?: boolean; conditional?: boolean; inputKind?: 'text' | 'id' | 'date'; group?: string } {
  if (typeof entry === 'string') return { key: entry, label: autoLabel(entry) }
  const out: { key: string; label: string; editable?: boolean; displayInGrid?: boolean; multiline?: boolean; conditional?: boolean; inputKind?: 'text' | 'id' | 'date'; group?: string } = {
    key: entry.key,
    label: entry.label,
  }
  if (entry.editable) out.editable = true
  if (entry.displayInGrid === false) out.displayInGrid = false
  if (entry.multiline) out.multiline = true
  if (entry.conditional) out.conditional = true
  if (entry.inputKind && entry.inputKind !== 'text') out.inputKind = entry.inputKind
  if (entry.group) out.group = entry.group
  return out
}
