interface Item { id: string }

export function resolveQueueSelection(
  id: string | null,
  groups: readonly { primary: Item; siblings: readonly Item[] }[],
  members: ReadonlySet<string> | null,
) {
  if (!id || members?.has(id) || groups.some(group => group.primary.id === id)) return id;
  return groups.find(group => group.siblings.some(item => item.id === id))?.primary.id ?? id;
}
