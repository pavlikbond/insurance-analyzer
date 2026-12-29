// Tidies HTML pasted from Word, Google Docs and web pages before the editor reads it.

const SAFE_HREF = /^(https?:|mailto:)/i;

export const isSafeHref = (href: string) => SAFE_HREF.test(href.trim());

const wordListLevel = (el: Element) => /mso-list:[^;"]*level(\d+)/i.exec(el.getAttribute("style") ?? "")?.[1];

/** Word pastes list items as paragraphs with a typed-out bullet or number. Turn them back into real lists. */
function convertWordLists(doc: Document) {
  const items = Array.from(doc.body.querySelectorAll("p")).filter(wordListLevel);
  let stack: HTMLElement[] = [];
  let previous: Element | null = null;

  for (const p of items) {
    const level = Number(wordListLevel(p));
    const marker = Array.from(p.querySelectorAll("span")).find((span) =>
      /mso-list:\s*ignore/i.test(span.getAttribute("style") ?? "")
    );
    const tag = /^\s*(\d+|[a-z]|[ivx]+)[.)]/i.test(marker?.textContent ?? "") ? "ol" : "ul";
    marker?.remove();

    if (p.previousElementSibling !== previous) stack = [];
    stack = stack.slice(0, level);
    if (stack.length === level && stack[level - 1].tagName.toLowerCase() !== tag) stack.pop();

    while (stack.length < level) {
      const list = doc.createElement(tag);
      const parent = stack[stack.length - 1];
      if (!parent) p.before(list);
      else (parent.lastElementChild ?? parent.appendChild(doc.createElement("li"))).appendChild(list);
      stack.push(list);
    }

    const li = doc.createElement("li");
    const text = doc.createElement("p");
    text.append(...Array.from(p.childNodes));
    li.appendChild(text);
    stack[stack.length - 1].appendChild(li);
    previous = stack[0];
    p.remove();
  }
}

export function cleanPastedHTML(html: string): string {
  // Copied from this editor: already clean
  if (html.includes("data-pm-slice")) return html;

  const doc = new DOMParser().parseFromString(html, "text/html");
  convertWordLists(doc);

  // Pictures can't be shown in the PDF
  doc.querySelectorAll("img").forEach((img) => img.remove());

  // Drop links that lead nowhere for the customer (document bookmarks, local files, scripts)
  doc.querySelectorAll("a[href]").forEach((a) => {
    if (!isSafeHref(a.getAttribute("href") ?? "")) a.removeAttribute("href");
  });

  // Headings are already bold; keeping the source's bold would save as "## **Title**"
  doc.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6").forEach((heading) => {
    heading.querySelectorAll("b,strong").forEach((el) => el.replaceWith(...Array.from(el.childNodes)));
    heading.querySelectorAll<HTMLElement>("[style]").forEach((el) => el.style.removeProperty("font-weight"));
  });

  // Blank lines used for spacing: empty paragraphs, and Google Docs' <br> between blocks
  doc.querySelectorAll("p").forEach((p) => {
    if (!p.textContent?.trim() && !p.closest("li,td,th")) p.remove();
  });
  doc.querySelectorAll("br").forEach((br) => {
    const isBlock = (el: Element | null) => !!el && /^(P|H[1-6]|UL|OL|DIV|TABLE)$/.test(el.tagName);
    const textAround = [br.previousSibling, br.nextSibling].some((n) => n?.nodeType === 3 && n.textContent?.trim());
    if (!textAround && (isBlock(br.previousElementSibling) || isBlock(br.nextElementSibling))) br.remove();
  });

  // Compact lists, as in the source document
  doc.querySelectorAll("ul,ol").forEach((list) => list.setAttribute("data-tight", "true"));

  return doc.body.innerHTML;
}
