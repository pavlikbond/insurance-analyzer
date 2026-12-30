import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Bold, IndentDecrease, IndentIncrease, Italic, Link2, List, ListOrdered, Redo2, Undo2 } from "lucide-react";
import { baseKeymap, chainCommands, exitCode, setBlockType, toggleMark } from "prosemirror-commands";
import { closeHistory, history, redo, undo } from "prosemirror-history";
import { InputRule, inputRules, undoInputRule, wrappingInputRule } from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import { schema } from "prosemirror-markdown";
import type { Mark, MarkType, Node, NodeType } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { EditorState, TextSelection } from "prosemirror-state";
import type { Command } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import "prosemirror-view/style/prosemirror.css";
import { parseReview, serializeReview } from "@/lib/review-markdown";
import { cn } from "@/lib/utils";
import { cleanPastedHTML, isSafeHref } from "./paste";

export interface ReviewEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  label: string;
}

const { heading, paragraph, bullet_list, ordered_list, list_item, hard_break } = schema.nodes;
const { strong, em, link } = schema.marks;

// Mirrors the classes in MarkdownContent, so the editor looks like the customer page
const contentClasses = [
  "min-h-[420px] p-4 outline-none wrap-break-word text-foreground",
  "[&>*:first-child]:mt-0",
  "[&_h1]:text-3xl [&_h1]:font-bold [&_h1]:mt-8 [&_h1]:mb-4",
  "[&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:mt-7 [&_h2]:mb-3",
  "[&_h3]:text-xl [&_h3]:font-semibold [&_h3]:mt-6 [&_h3]:mb-3",
  "[&_h4]:text-lg [&_h4]:font-semibold [&_h4]:mt-5 [&_h4]:mb-2",
  "[&_h5]:text-base [&_h5]:font-semibold [&_h5]:mt-4 [&_h5]:mb-2",
  "[&_h6]:text-sm [&_h6]:font-semibold [&_h6]:mt-3 [&_h6]:mb-2",
  "[&_p]:mb-4 [&_p]:leading-7",
  "[&_ul]:list-disc [&_ul]:mb-4 [&_ul]:ml-6 [&_ol]:list-decimal [&_ol]:mb-4 [&_ol]:ml-6",
  "[&_li]:leading-7 [&_li+li]:mt-2 [&_[data-tight]>li>p]:mb-0",
  "[&_strong]:font-semibold [&_em]:italic",
  "[&_a]:text-primary [&_a]:underline",
  "[&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-sm [&_code]:font-mono",
  "[&_pre]:bg-muted [&_pre]:p-4 [&_pre]:rounded-lg [&_pre]:mb-4 [&_pre_code]:p-0",
  "[&_blockquote]:border-l-4 [&_blockquote]:border-primary [&_blockquote]:pl-4 [&_blockquote]:italic",
  "[&_blockquote]:my-4 [&_blockquote]:text-muted-foreground",
  "[&_hr]:my-6 [&_hr]:border-border",
  "data-empty:[&>p]:before:content-['Start_writing...'] data-empty:[&>p]:before:text-placeholder-foreground data-empty:[&>p]:before:float-left data-empty:[&>p]:before:pointer-events-none",
].join(" ");

const isInList = (state: EditorState, type: NodeType) => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type === bullet_list || node.type === ordered_list) return node.type === type;
  }
  return false;
};

/** Turns the list on or off, or switches between bullets and numbers. */
const toggleList =
  (type: NodeType): Command =>
  (state, dispatch, view) => {
    const { $from } = state.selection;
    for (let depth = $from.depth; depth > 0; depth--) {
      const node = $from.node(depth);
      if (node.type !== bullet_list && node.type !== ordered_list) continue;
      if (node.type === type) return liftListItem(list_item)(state, dispatch, view);
      dispatch?.(state.tr.setNodeMarkup($from.before(depth), type, { tight: node.attrs.tight }));
      return true;
    }
    return wrapInList(type, { tight: true })(state, dispatch, view);
  };

const insertBreak: Command = chainCommands(exitCode, (state, dispatch) => {
  dispatch?.(state.tr.replaceSelectionWith(hard_break.create()).scrollIntoView());
  return true;
});

const hasMark = (state: EditorState, type: MarkType) => {
  const { from, to, empty, $from } = state.selection;
  if (empty) return !!type.isInSet(state.storedMarks ?? $from.marks());
  return state.doc.rangeHasMark(from, to, type);
};

/** The whole link around the cursor, so it can be edited without selecting it first. */
function linkAtCursor(state: EditorState): { from: number; to: number; mark?: Mark } {
  const { from, to, empty, $from } = state.selection;
  let found: { from: number; to: number; mark?: Mark } = { from, to };
  state.doc.nodesBetween($from.start(), $from.end(), (node: Node, pos) => {
    const mark = link.isInSet(node.marks);
    if (!mark || from < pos || from > pos + node.nodeSize) return;
    let start = pos;
    let end = pos + node.nodeSize;
    // Extend over neighbouring text with the same link (e.g. partly bold link text)
    while (start > $from.start() && mark.isInSet(state.doc.resolve(start).nodeBefore?.marks ?? [])) {
      start -= state.doc.resolve(start).nodeBefore!.nodeSize;
    }
    while (mark.isInSet(state.doc.resolve(end).nodeAfter?.marks ?? [])) {
      end += state.doc.resolve(end).nodeAfter!.nodeSize;
    }
    found = empty ? { from: start, to: end, mark } : { from, to, mark };
  });
  return found;
}

function createState(doc: Node, openLink: () => void) {
  const shortcuts: Record<string, Command> = {
    "Mod-z": undo,
    "Shift-Mod-z": redo,
    "Mod-y": redo,
    "Mod-b": toggleMark(strong),
    "Mod-i": toggleMark(em),
    "Mod-k": () => {
      openLink();
      return true;
    },
    "Mod-Alt-0": setBlockType(paragraph),
    "Mod-Alt-1": setBlockType(heading, { level: 1 }),
    "Mod-Alt-2": setBlockType(heading, { level: 2 }),
    "Mod-Alt-3": setBlockType(heading, { level: 3 }),
    "Shift-Mod-7": toggleList(ordered_list),
    "Shift-Mod-8": toggleList(bullet_list),
    "Shift-Enter": insertBreak,
    "Mod-Enter": insertBreak,
    Enter: splitListItem(list_item),
    Tab: sinkListItem(list_item),
    "Shift-Tab": liftListItem(list_item),
    Backspace: undoInputRule,
  };

  return EditorState.create({
    doc,
    plugins: [
      // Typing "- ", "1. " or "## " starts a list or heading, as in Word and Google Docs
      inputRules({
        rules: [
          wrappingInputRule(/^\s*[-*]\s$/, bullet_list, { tight: true }),
          wrappingInputRule(/^1[.)]\s$/, ordered_list, { order: 1, tight: true }),
          new InputRule(/^(#{1,3})\s$/, (state, match, start, end) => {
            const $start = state.doc.resolve(start);
            if ($start.parent.type !== paragraph) return null;
            return state.tr.delete(start, end).setBlockType(start, start, heading, { level: match[1].length });
          }),
        ],
      }),
      keymap(shortcuts),
      keymap(baseKeymap),
      history(),
    ],
  });
}

function ToolbarButton(props: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.active}
      disabled={props.disabled}
      // Keep the selection in the text while clicking
      onMouseDown={(e) => e.preventDefault()}
      onClick={props.onClick}
      className={cn(
        "inline-flex size-9 items-center justify-center rounded-md hover:bg-accent disabled:opacity-40",
        props.active && "bg-accent"
      )}
    >
      {props.children}
    </button>
  );
}

export default function ReviewEditorImpl({ value, onChange, label }: ReviewEditorProps) {
  const mount = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [state, setState] = useState<EditorState | null>(null);
  const [linkUrl, setLinkUrl] = useState<string | null>(null);
  const onChangeRef = useRef(onChange);
  // The markdown the editor currently holds, and each text that came from outside with its parsed form
  const current = useRef(value);
  const sources = useRef<{ markdown: string; doc: Node }[]>([]);
  const initial = useRef({ value, label });

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const doc = parseReview(initial.current.value);
    sources.current = [{ markdown: initial.current.value, doc }];
    current.current = initial.current.value;

    const openLink = () => setLinkUrl((linkAtCursor(view.state).mark?.attrs.href as string) ?? "");
    const view: EditorView = new EditorView(mount.current!, {
      state: createState(doc, openLink),
      attributes: (s): Record<string, string> => ({
        class: contentClasses,
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": initial.current.label,
        ...(s.doc.childCount === 1 && s.doc.firstChild!.type === paragraph && !s.doc.firstChild!.childCount
          ? { "data-empty": "" }
          : {}),
      }),
      transformPastedHTML: cleanPastedHTML,
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
        setState(view.state);
        if (!tr.docChanged || tr.getMeta("external")) return;
        // Text that is back to how it started (e.g. after undo) keeps its original markdown exactly
        const unchanged = sources.current.find((source) => view.state.doc.eq(source.doc));
        const markdown = unchanged ? unchanged.markdown : serializeReview(view.state.doc);
        current.current = markdown;
        onChangeRef.current(markdown);
      },
    });
    viewRef.current = view;
    setState(view.state);
    return () => view.destroy();
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || value === current.current) return;
    const doc = parseReview(value);
    sources.current.push({ markdown: value, doc });
    current.current = value;
    const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, doc.content).setMeta("external", true);
    view.dispatch(closeHistory(tr));
  }, [value]);

  const run = (command: Command) => {
    const view = viewRef.current!;
    command(view.state, view.dispatch, view);
    view.focus();
  };

  const applyLink = (e: FormEvent) => {
    e.preventDefault();
    const view = viewRef.current!;
    const typed = (linkUrl ?? "").trim();
    const href = !typed || isSafeHref(typed) ? typed : `${typed.includes("@") ? "mailto:" : "https://"}${typed}`;
    const range = linkAtCursor(view.state);
    let tr = view.state.tr.removeMark(range.from, range.to, link);
    if (href && range.from === range.to) {
      tr = tr.replaceSelectionWith(schema.text(typed, [link.create({ href })]), false);
    } else if (href) {
      tr = tr.addMark(range.from, range.to, link.create({ href }));
    }
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, tr.selection.to)));
    setLinkUrl(null);
    view.focus();
  };

  const block = state?.selection.$from.parent;
  const style = block?.type === heading ? String(block.attrs.level) : "0";

  return (
    <div className="rounded-md border border-input focus-within:ring-2 focus-within:ring-ring/50">
      {/* top-16 keeps the toolbar below the page header while scrolling a long review */}
      <div className="sticky top-16 z-10 rounded-t-md border-b bg-background">
        <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-1 p-1">
          <ToolbarButton label="Undo" disabled={!state || !undo(state)} onClick={() => run(undo)}>
            <Undo2 className="size-4" />
          </ToolbarButton>
          <ToolbarButton label="Redo" disabled={!state || !redo(state)} onClick={() => run(redo)}>
            <Redo2 className="size-4" />
          </ToolbarButton>
          <select
            aria-label="Text style"
            value={style}
            onChange={(e) => {
              const level = Number(e.target.value);
              run(level ? setBlockType(heading, { level }) : setBlockType(paragraph));
            }}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="0">Normal text</option>
            <option value="1">Heading 1</option>
            <option value="2">Heading 2</option>
            <option value="3">Heading 3</option>
            {Number(style) > 3 && <option value={style}>Heading {style}</option>}
          </select>
          <ToolbarButton label="Bold" active={!!state && hasMark(state, strong)} onClick={() => run(toggleMark(strong))}>
            <Bold className="size-4" />
          </ToolbarButton>
          <ToolbarButton label="Italic" active={!!state && hasMark(state, em)} onClick={() => run(toggleMark(em))}>
            <Italic className="size-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Link"
            active={!!state && hasMark(state, link)}
            onClick={() => setLinkUrl((linkAtCursor(viewRef.current!.state).mark?.attrs.href as string) ?? "")}
          >
            <Link2 className="size-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Bullet list"
            active={!!state && isInList(state, bullet_list)}
            onClick={() => run(toggleList(bullet_list))}
          >
            <List className="size-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Numbered list"
            active={!!state && isInList(state, ordered_list)}
            onClick={() => run(toggleList(ordered_list))}
          >
            <ListOrdered className="size-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Decrease indent"
            disabled={!state || !liftListItem(list_item)(state)}
            onClick={() => run(liftListItem(list_item))}
          >
            <IndentDecrease className="size-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Increase indent"
            disabled={!state || !sinkListItem(list_item)(state)}
            onClick={() => run(sinkListItem(list_item))}
          >
            <IndentIncrease className="size-4" />
          </ToolbarButton>
        </div>

        {linkUrl !== null && (
          <form onSubmit={applyLink} className="flex flex-wrap items-center gap-2 border-t p-2 text-sm">
            <input
              autoFocus
              aria-label="Link address"
              placeholder="https://..."
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setLinkUrl(null)}
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2"
            />
            <button type="submit" className="h-9 rounded-md border px-3 hover:bg-accent">
              {linkUrl.trim() ? "Apply" : "Remove link"}
            </button>
            <button type="button" onClick={() => setLinkUrl(null)} className="h-9 px-2 text-muted-foreground">
              Cancel
            </button>
          </form>
        )}
      </div>
      <div ref={mount} />
    </div>
  );
}
