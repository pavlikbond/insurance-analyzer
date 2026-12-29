import jsPDF from "jspdf";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { PhrasingContent, Root, RootContent } from "mdast";
import boldUrl from "@/assets/fonts/pdf-bold.ttf?url";
import boldItalicUrl from "@/assets/fonts/pdf-bolditalic.ttf?url";
import italicUrl from "@/assets/fonts/pdf-italic.ttf?url";
import normalUrl from "@/assets/fonts/pdf-normal.ttf?url";

/** A piece of text with one style */
interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  mono?: boolean;
  href?: string;
}

const PAGE_WIDTH = 210; // A4, mm
const PAGE_HEIGHT = 297;
const MARGIN = 20;
const HEADING_SIZES = [21, 18, 15.5, 14, 13, 13];
const BODY_SIZE = 13; // Cormorant's letters are small for their size
const BRAND_FONT = "CormorantGaramond";
const FONT_URLS = { normal: normalUrl, bold: boldUrl, italic: italicUrl, bolditalic: boldItalicUrl };

/** Font style name to the font file, base64 encoded */
type PdfFonts = Partial<Record<keyof typeof FONT_URLS, string>>;
const GAP = 3;

/** Text is limited to Latin-1, which the standard fallback fonts cover; swap common characters outside it for lookalikes. */
function cleanTextForPDF(text: string): string {
  return text
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[\u00A0\t]/g, " ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014/g, "--")
    .replace(/[\u2013\u2212\u2022]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u2192/g, "->")
    .replace(/\u2264/g, "<=")
    .replace(/\u2265/g, ">=")
    .replace(/[^\n\x20-\x7E\xA1-\xFF\u20AC]/gu, "?");
}

/** Inline markdown to styled runs. A run of "\n" is a forced line break. */
function toRuns(nodes: PhrasingContent[], style: Omit<Run, "text"> = {}): Run[] {
  return nodes.flatMap((node): Run[] => {
    switch (node.type) {
      case "text":
        // A single newline in the source is a space, as on the web page
        return [{ ...style, text: node.value.replace(/\s*\n\s*/g, " ") }];
      case "strong":
        return toRuns(node.children, { ...style, bold: true });
      case "emphasis":
        return toRuns(node.children, { ...style, italic: true });
      case "link": {
        const href = /^(https?:|mailto:)/i.test(node.url) ? node.url : undefined;
        return toRuns(node.children, { ...style, href });
      }
      case "inlineCode":
        return [{ ...style, mono: true, text: node.value }];
      case "html":
        return [{ ...style, text: node.value }];
      case "break":
        return [{ ...style, text: "\n" }];
      case "image":
        return [{ ...style, text: node.alt ?? "" }];
      default:
        return "children" in node ? toRuns(node.children as PhrasingContent[], style) : [];
    }
  });
}

/**
 * Lay out a markdown review as a text PDF. It reads markdown with the same parser as the web page
 * (react-markdown), so both show the same formatting.
 */
export function buildMarkdownPdf(markdown: string, logo?: HTMLImageElement, fonts?: PdfFonts): jsPDF {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  for (const [style, data] of Object.entries(fonts ?? {})) {
    pdf.addFileToVFS(`${style}.ttf`, data);
    pdf.addFont(`${style}.ttf`, BRAND_FONT, style);
  }
  const textFont = fonts ? BRAND_FONT : "helvetica";
  let y = MARGIN;

  // Logo at the top of the first page
  if (logo) {
    const width = 50;
    const height = (width * logo.naturalHeight) / logo.naturalWidth;
    pdf.addImage(logo, "PNG", MARGIN, MARGIN - 5, width, height, undefined, "FAST");
    y += height + 6;
  }

  const setStyle = (run: Omit<Run, "text">, size: number) => {
    const style = run.bold && run.italic ? "bolditalic" : run.bold ? "bold" : run.italic ? "italic" : "normal";
    pdf.setFont(run.mono ? "courier" : textFont, style);
    pdf.setFontSize(size);
    if (run.href) pdf.setTextColor(179, 25, 31);
    else pdf.setTextColor(36, 23, 24);
  };

  const lineHeightFor = (size: number) => size * 0.5;

  // pdf.text() draws without kerning, so measure without it too; otherwise the gaps between words drift
  const widthOf = (text: string) =>
    (pdf.getStringUnitWidth(text, { kerning: {} }) * pdf.getFontSize()) / pdf.internal.scaleFactor;

  const ensureRoom = (height: number) => {
    if (y + height > PAGE_HEIGHT - MARGIN) {
      pdf.addPage();
      y = MARGIN;
    }
  };

  /** Word-wraps styled runs between `x` and the right margin. `marker` is a bullet or number left of the first line. */
  const writeRuns = (runs: Run[], x: number, size: number, marker?: { text: string; x: number }) => {
    const width = PAGE_WIDTH - MARGIN - x;
    const lineHeight = lineHeightFor(size);
    let line: (Run & { width: number })[] = [];
    let used = 0;
    let pendingMarker = marker;

    const flush = () => {
      ensureRoom(lineHeight);
      if (pendingMarker) {
        setStyle({}, size);
        pdf.text(pendingMarker.text, pendingMarker.x, y);
        pendingMarker = undefined;
      }
      let cursor = x;
      for (const piece of line) {
        setStyle(piece, size);
        pdf.text(piece.text, cursor, y);
        if (piece.href) {
          pdf.setDrawColor(179, 25, 31);
          pdf.setLineWidth(0.2);
          pdf.line(cursor, y + 0.8, cursor + piece.width, y + 0.8);
          pdf.link(cursor, y - lineHeight * 0.75, piece.width, lineHeight, { url: piece.href });
        }
        cursor += piece.width;
      }
      y += lineHeight;
      line = [];
      used = 0;
    };

    const add = (run: Run, text: string) => {
      setStyle(run, size);
      const textWidth = widthOf(text);
      line.push({ ...run, text, width: textWidth });
      used += textWidth;
    };

    for (const run of runs) {
      if (run.text === "\n") {
        flush();
        continue;
      }
      for (const word of cleanTextForPDF(run.text).split(/( +)/)) {
        if (!word) continue;
        setStyle(run, size);
        const isSpace = word.startsWith(" ");
        if (used + widthOf(word) > width) {
          if (isSpace) {
            flush();
            continue;
          }
          if (used > 0) flush();
          // A single word wider than the page (e.g. a long address) is split
          setStyle(run, size);
          if (widthOf(word) > width) {
            let rest = word;
            while (rest) {
              setStyle(run, size);
              let end = rest.length;
              while (end > 1 && widthOf(rest.slice(0, end)) > width) end--;
              add(run, rest.slice(0, end));
              rest = rest.slice(end);
              if (rest) flush();
            }
            continue;
          }
        }
        if (isSpace && used === 0) continue;
        add(run, word);
      }
    }
    if (line.length || pendingMarker) flush();
  };

  interface Context {
    x: number;
    italic?: boolean;
    tight?: boolean;
    marker?: { text: string; x: number };
  }

  const writeBlock = (node: RootContent, context: Context) => {
    const { x, italic, marker } = context;
    const gap = context.tight ? 1 : GAP;
    switch (node.type) {
      case "heading": {
        const size = HEADING_SIZES[node.depth - 1];
        if (y > MARGIN) y += GAP;
        // Don't leave a heading alone at the bottom of a page
        ensureRoom(lineHeightFor(size) + 2 * lineHeightFor(BODY_SIZE));
        writeRuns(toRuns(node.children, { bold: true, italic }), x, size, marker);
        y += GAP - 1;
        break;
      }
      case "paragraph":
        writeRuns(toRuns(node.children, { italic }), x, BODY_SIZE, marker);
        y += gap;
        break;
      case "list": {
        const tight = !node.spread && node.children.every((item) => !item.spread);
        node.children.forEach((item, i) => {
          const text = node.ordered ? `${(node.start ?? 1) + i}.` : "-";
          const indent = node.ordered ? 8 : 6;
          const itemMarker = { text, x: x + 1 };
          if (!item.children.length) writeRuns([], x + indent, BODY_SIZE, itemMarker);
          item.children.forEach((child, n) =>
            writeBlock(child, { x: x + indent, italic, tight, marker: n === 0 ? itemMarker : undefined })
          );
        });
        if (tight) y += GAP - 1;
        break;
      }
      case "blockquote":
        node.children.forEach((child) => writeBlock(child, { x: x + 5, italic: true }));
        break;
      case "code": {
        setStyle({ mono: true }, 10);
        const width = PAGE_WIDTH - MARGIN - x;
        for (const source of cleanTextForPDF(node.value).split("\n")) {
          for (const text of pdf.splitTextToSize(source || " ", width) as string[]) {
            ensureRoom(lineHeightFor(10));
            setStyle({ mono: true }, 10);
            pdf.text(text, x, y);
            y += lineHeightFor(10);
          }
        }
        y += gap;
        break;
      }
      case "thematicBreak":
        ensureRoom(GAP * 2);
        pdf.setDrawColor(200, 200, 200);
        pdf.setLineWidth(0.3);
        pdf.line(x, y - 2, PAGE_WIDTH - MARGIN, y - 2);
        y += 5;
        break;
      case "html":
        writeRuns([{ text: node.value.replace(/\s*\n\s*/g, " "), italic }], x, BODY_SIZE, marker);
        y += gap;
        break;
    }
  };

  const tree: Root = fromMarkdown(markdown);
  tree.children.forEach((node) => writeBlock(node, { x: MARGIN }));
  return pdf;
}

async function toBase64(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} loading ${url}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function loadFonts(): Promise<PdfFonts | undefined> {
  try {
    const entries = await Promise.all(
      Object.entries(FONT_URLS).map(async ([style, url]) => [style, await toBase64(url)] as const)
    );
    return Object.fromEntries(entries);
  } catch (error) {
    // The review still downloads, in a standard font
    console.warn("Could not add the brand font to the PDF", error);
    return undefined;
  }
}

/**
 * Export markdown content as a text-based PDF
 * @param markdownContent - The markdown content to export
 * @param filename - The filename for the PDF
 */
export async function exportMarkdownToPDF(markdownContent: string, filename: string): Promise<void> {
  // The review still downloads if the logo can't be loaded
  let logo: HTMLImageElement | undefined = new Image();
  logo.src = "/logo-red.png";
  try {
    await logo.decode();
  } catch (error) {
    console.warn("Could not add the logo to the PDF", error);
    logo = undefined;
  }
  buildMarkdownPdf(markdownContent, logo, await loadFonts()).save(filename);
}
