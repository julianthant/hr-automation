export function pagePosition(page: number, total: number | undefined) {
  return total !== undefined && Number.isSafeInteger(total) && total >= page
    ? `Page ${page} of ${total}`
    : `Page ${page}`;
}

export function recordPageLocation(page: number, total: number | undefined, row?: number, rows?: number) {
  const position = pagePosition(page, total);
  return rows && row ? `${position}, Row ${row} of ${rows} in pile` : `${position} in pile`;
}
