import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import Underline from "@tiptap/extension-underline";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Link from "@tiptap/extension-link";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import Placeholder from "@tiptap/extension-placeholder";

// Allow inline `code` to coexist with bold, italic, underline, strike, link, color, and highlight
const NoshaCode = Code.extend({
  excludes: "code",
});

const ExtendedTaskItem = TaskItem.extend({
  content: "block+",
});

import { NoshaHighlight } from "@/lib/editor/extensions/noshaHighlight.js";

import { BlockAttributesExtension } from "@/lib/editor/extensions/blockAttrs.js";
import { NotionBlockBehaviorExtension } from "@/lib/editor/extensions/notionBlockBehavior.js";
import { SlashTriggerExtension } from "@/lib/editor/extensions/slashTrigger.js";
import {
  ExtendedListItem,
  NoshaBlockquote,
  ToggleHeadingNode,
  ToggleNode,
  ToggleSummary,
} from "@/lib/editor/extensions/toggleNodes.js";
import { CodeBlockEnhanced } from "@/lib/editor/extensions/codeBlockEnhanced.js";
import { BlockMathNode, InlineMathNode } from "@/lib/editor/extensions/mathNodes.js";
import {
  CalloutNode,
  ColumnNode,
  ColumnsNode,
} from "@/lib/editor/extensions/richContainerNodes.js";
import {
  AudioBlockNode,
  BookmarkBlockNode,
  EmbedBlockNode,
  FileBlockNode,
  ImageBlockNode,
  VideoBlockNode,
} from "@/lib/editor/extensions/mediaAndEmbedNodes.js";
import {
  BlockLinkNode,
  BreadcrumbBlockNode,
  InlineDatabaseNode,
  LinkToPageNode,
  PageMentionNode,
  TableOfContentsNode,
  TemplateButtonNode,
  UnsupportedBlockNode,
} from "@/lib/editor/extensions/structuralNodes.js";

export function createNoshaExtensions({ placeholderText = "Write here..." } = {}) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      blockquote: false,
      listItem: false,
      codeBlock: false,
      code: false,
      link: false,
      underline: false,
      // Disable built-in in-memory undoRedo so unified IndexedDB UndoManager handles Ctrl+Z / Ctrl+Y across Sync ACKs
      undoRedo: false,
    }),
    NoshaCode,
    NoshaBlockquote,
    ExtendedListItem,
    Underline,
    TextStyle,
    Color,
    NoshaHighlight.configure({ multicolor: true }),
    Link.configure({
      openOnClick: false,
      autolink: true,
      protocols: ["http", "https", "mailto"],
      validate: (href) => /^https?:\/\/|^mailto:|^\/(page|database)\//i.test(href),
    }),
    TaskList,
    ExtendedTaskItem.configure({ nested: true }),
    Table.configure({ resizable: true }),
    TableRow,
    TableCell,
    TableHeader,
    Placeholder.configure({ placeholder: placeholderText }),
    CodeBlockEnhanced,
    ToggleSummary,
    ToggleNode,
    ToggleHeadingNode,
    InlineMathNode,
    BlockMathNode,
    CalloutNode,
    ColumnNode,
    ColumnsNode,
    ImageBlockNode,
    FileBlockNode,
    VideoBlockNode,
    AudioBlockNode,
    BookmarkBlockNode,
    EmbedBlockNode,
    TableOfContentsNode,
    BreadcrumbBlockNode,
    LinkToPageNode,
    InlineDatabaseNode,
    TemplateButtonNode,
    PageMentionNode,
    BlockLinkNode,
    UnsupportedBlockNode,
    NotionBlockBehaviorExtension,
    BlockAttributesExtension,
    SlashTriggerExtension,
  ];
}
