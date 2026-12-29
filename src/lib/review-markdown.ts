// Markdown <-> editor document. Only the review editor imports this, so it stays out of the main bundle.
import { MarkdownSerializer, defaultMarkdownParser, defaultMarkdownSerializer } from "prosemirror-markdown";
import type { Node } from "prosemirror-model";

const serializer = new MarkdownSerializer(
  {
    ...defaultMarkdownSerializer.nodes,
    // "-" bullets, as reviews have been written so far (the default is "*")
    bullet_list: (state, node) => state.renderList(node, "  ", () => "- "),
  },
  defaultMarkdownSerializer.marks
);

/** CommonMark without raw HTML: tags in the text stay literal text. */
export const parseReview = (markdown: string): Node => defaultMarkdownParser.parse(markdown);

export const serializeReview = (doc: Node): string => serializer.serialize(doc);
