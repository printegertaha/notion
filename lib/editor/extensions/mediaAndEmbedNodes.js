import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import ImageBlockView from "@/components/editor/ImageBlockView.jsx";
import FileMediaBlockView from "@/components/editor/FileMediaBlockView.jsx";
import EmbedBlockView from "@/components/editor/EmbedBlockView.jsx";

export const ImageBlockNode = Node.create({
  name: "imageBlock",
  group: "block",
  atom: true,

  addAttributes() {
    return {
      assetId: { default: null },
      src: { default: null },
      fileName: { default: "" },
      caption: { default: "" },
      alt: { default: "" },
      widthPercent: { default: 100 },
      heightPx: { default: null },
      aspectLocked: { default: true },
      cropX: { default: 50 },
      cropY: { default: 50 },
      align: { default: "center" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "img[src]",
        getAttrs: (el) => ({
          src: el.getAttribute("src"),
          alt: el.getAttribute("alt") || "",
          caption: el.getAttribute("title") || "",
        }),
      },
      { tag: 'figure[data-type="image-block"]' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["figure", mergeAttributes({ "data-type": "image-block" }, HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageBlockView);
  },
});

export const FileBlockNode = Node.create({
  name: "fileBlock",
  group: "block",
  atom: true,

  addAttributes() {
    return {
      files: { default: [] }, // [{ assetId, fileName, mimeType, size }]
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="file-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "file-block" }, HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer((props) => (
      <FileMediaBlockView {...props} mediaKind="file" />
    ));
  },
});

export const VideoBlockNode = Node.create({
  name: "videoBlock",
  group: "block",
  atom: true,

  addAttributes() {
    return {
      assetId: { default: null },
      url: { default: "" },
      fileName: { default: "" },
      mimeType: { default: "video/mp4" },
      size: { default: 0 },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="video-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "video-block" }, HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer((props) => (
      <FileMediaBlockView {...props} mediaKind="video" />
    ));
  },
});

export const AudioBlockNode = Node.create({
  name: "audioBlock",
  group: "block",
  atom: true,

  addAttributes() {
    return {
      assetId: { default: null },
      url: { default: "" },
      fileName: { default: "" },
      mimeType: { default: "audio/mpeg" },
      size: { default: 0 },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="audio-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "audio-block" }, HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer((props) => (
      <FileMediaBlockView {...props} mediaKind="audio" />
    ));
  },
});

export const BookmarkBlockNode = Node.create({
  name: "bookmarkBlock",
  group: "block",
  atom: true,

  addAttributes() {
    return {
      url: { default: "" },
      title: { default: "" },
      description: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="bookmark-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "bookmark-block" }, HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer((props) => (
      <EmbedBlockView {...props} mode="bookmark" />
    ));
  },
});

export const EmbedBlockNode = Node.create({
  name: "embedBlock",
  group: "block",
  atom: true,

  addAttributes() {
    return {
      url: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="embed-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "embed-block" }, HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer((props) => (
      <EmbedBlockView {...props} mode="embed" />
    ));
  },
});
