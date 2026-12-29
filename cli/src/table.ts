// 中文按两列宽计，保证表格对齐
function width(s: string): number {
  let w = 0;
  for (const ch of s) w += /[\u1100-\uffff]/.test(ch) ? 2 : 1;
  return w;
}

function pad(s: string, w: number): string {
  return s + " ".repeat(Math.max(0, w - width(s)));
}

export function formatRows(header: string[], rows: string[][]): string {
  const widths = header.map((h, i) =>
    Math.max(width(h), ...rows.map(r => width(r[i]!)))
  );
  return [header, ...rows]
    .map(r =>
      r
        .map((c, i) => (i === r.length - 1 ? c : pad(c, widths[i]!)))
        .join("  ")
    )
    .join("\n");
}
