const buildRow = (
  prev: readonly number[],
  rowIndex: number,
  a: string,
  b: string,
): readonly number[] =>
  Array.from({ length: b.length + 1 }).reduce<readonly number[]>((acc, _, colIndex) => {
    if (colIndex === 0) return [...acc, rowIndex];
    const cost = a.charAt(rowIndex - 1) === b.charAt(colIndex - 1) ? 0 : 1;
    const del = (prev[colIndex] ?? 0) + 1;
    const ins = (acc[colIndex - 1] ?? 0) + 1;
    const sub = (prev[colIndex - 1] ?? 0) + cost;
    return [...acc, Math.min(del, ins, sub)];
  }, []);

export const levenshtein = (a: string, b: string): number => {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const firstRow: readonly number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  const finalRow = Array.from({ length: a.length }).reduce<readonly number[]>(
    (prev, _, idx) => buildRow(prev, idx + 1, a, b),
    firstRow,
  );
  return finalRow[b.length] ?? 0;
};
