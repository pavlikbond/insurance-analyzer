const isRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
const isDivider = (line: string) => isRow(line) && /^[\s|:-]+$/.test(line) && line.includes("-");
const cells = (line: string) =>
  line
    .trim()
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));

/**
 * Rewrites GFM tables as bullet lists. The AI draft often contains tables, which neither the editor, the customer page
 * nor the PDF can show: they would appear as one run of "|" characters.
 */
export function tablesToLists(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i]) || !isDivider(lines[i + 1] ?? "")) {
      out.push(lines[i]);
      continue;
    }
    const headers = cells(lines[i]);
    out.push("");
    for (i += 2; i < lines.length && isRow(lines[i]); i++) {
      const [first, ...rest] = cells(lines[i]);
      const details = rest.map((cell, n) => (cell ? `${headers[n + 1] ? `${headers[n + 1]}: ` : ""}${cell}` : ""));
      out.push(`- ${[first, ...details].filter(Boolean).join("; ")}`);
    }
    out.push("");
    i--;
  }
  return out.join("\n");
}
