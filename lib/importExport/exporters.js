import Papa from "papaparse";
import JSZip from "jszip";
import { formatCellText } from "@/lib/database/engine.js";
import { resolveHighlightMeta } from "@/lib/editor/textColors.js";

function serializeInline(nodes = []) {
  return nodes
    .map((n) => {
      if (n.type === "hardBreak") return "\n";
      if (n.type === "inlineMath") return `$${n.attrs?.latex || ""}$`;
      if (n.type === "pageMention") return `[[${n.attrs?.title || "Page"}]]`;
      if (n.type !== "text") return "";
      let txt = n.text || "";
      for (const m of n.marks || []) {
        if (m.type === "code") txt = `\`${txt}\``;
        else if (m.type === "bold") txt = `**${txt}**`;
        else if (m.type === "italic") txt = `*${txt}*`;
        else if (m.type === "strike") txt = `~~${txt}~~`;
        else if (m.type === "underline") txt = `<u>${txt}</u>`;
        else if (m.type === "link" && m.attrs?.href) {
          txt = `[${txt}](${m.attrs.href})`;
        }
      }
      return txt;
    })
    .join("");
}

function serializeBlocksToMarkdown(nodes = [], popupsByBlock = new Map(), indent = "") {
  const out = [];
  for (const node of nodes) {
    if (!node) continue;
    let md = "";
    if (node.type === "paragraph") {
      md = `${indent}${serializeInline(node.content)}`;
    } else if (node.type === "heading") {
      const lvl = Math.min(6, Math.max(1, node.attrs?.level || 1));
      md = `${indent}${"#".repeat(lvl)} ${serializeInline(node.content)}`;
    } else if (node.type === "toggle" || node.type === "toggleHeading") {
      const children = node.content || [];
      const sum = serializeInline(children[0]?.content || []);
      const sumWrapped =
        node.type === "toggleHeading"
          ? `<h${node.attrs?.level || 3}>${sum}</h${node.attrs?.level || 3}>`
          : sum;
      const body = serializeBlocksToMarkdown(children.slice(1), popupsByBlock, indent);
      md = `<details>\n<summary>${sumWrapped}</summary>\n\n${body}\n\n</details>`;
    } else if (node.type === "bulletList" || node.type === "orderedList") {
      const items = (node.content || []).map((li, idx) => {
        const prefix = node.type === "orderedList" ? `${idx + 1}. ` : "- ";
        const inner = serializeBlocksToMarkdown(li.content || [], popupsByBlock, `${indent}   `);
        return `${indent}${prefix}${inner.trimStart()}`;
      });
      md = items.join("\n");
    } else if (node.type === "taskList") {
      const items = (node.content || []).map((ti) => {
        const box = ti.attrs?.checked ? "[x] " : "[ ] ";
        const inner = serializeBlocksToMarkdown(ti.content || [], popupsByBlock, `${indent}   `);
        return `${indent}- ${box}${inner.trimStart()}`;
      });
      md = items.join("\n");
    } else if (node.type === "blockquote") {
      const inner = serializeBlocksToMarkdown(node.content || [], popupsByBlock, "");
      md = inner
        .split("\n")
        .map((line) => `${indent}> ${line}`)
        .join("\n");
    } else if (node.type === "callout") {
      const inner = serializeBlocksToMarkdown(node.content || [], popupsByBlock, "");
      md = `${indent}> ${node.attrs?.icon || "💡"} ${inner}`;
    } else if (node.type === "codeBlock") {
      const lang = node.attrs?.language || "";
      const code = (node.content || []).map((c) => c.text || "").join("");
      md = `${indent}\`\`\`${lang}\n${code}\n${indent}\`\`\``;
    } else if (node.type === "horizontalRule") {
      md = `${indent}---`;
    } else if (node.type === "mathBlock") {
      md = `${indent}$$\n${node.attrs?.latex || ""}\n${indent}$$`;
    } else if (node.type === "imageBlock") {
      md = `${indent}![${node.attrs?.alt || ""}](${node.attrs?.src || `asset://${node.attrs?.assetId || ""}`})`;
    } else if (node.type === "table") {
      const rows = node.content || [];
      const rowLines = rows.map((tr) => {
        const cells = (tr.content || []).map((cell) =>
          serializeBlocksToMarkdown(cell.content || [], popupsByBlock, "").replace(/\n/g, " "),
        );
        return `| ${cells.join(" | ")} |`;
      });
      if (rowLines.length > 0) {
        const colCount = rows[0]?.content?.length || 1;
        rowLines.splice(1, 0, `| ${Array(colCount).fill("---").join(" | ")} |`);
      }
      md = rowLines.join("\n");
    }

    if (md) out.push(md);

    const attached = node.attrs?.id ? popupsByBlock.get(node.attrs.id) || [] : [];
    for (const pop of attached) {
      const popBody = serializeBlocksToMarkdown(
        pop.contentJson?.content || [],
        popupsByBlock,
        "",
      );
      out.push(
        `<details>\n<summary>${pop.title || "Explanation"}</summary>\n\n${popBody}\n\n</details>`,
      );
    }
  }
  return out.join("\n\n");
}

export function exportPageToMarkdown({
  page,
  doc,
  popups = [],
  allPages = [],
  allDocs = [],
  includeSubpages = false,
}) {
  const popupsByBlock = new Map();
  for (const p of popups) {
    if (!popupsByBlock.has(p.sourceBlockId)) popupsByBlock.set(p.sourceBlockId, []);
    popupsByBlock.get(p.sourceBlockId).push(p);
  }

  let md = `# ${page.title || "Untitled"}\n\n${serializeBlocksToMarkdown(
    doc?.contentJson?.content || doc?.content || [],
    popupsByBlock,
  )}`;

  if (includeSubpages) {
    const docMap = new Map(allDocs.map((d) => [d.pageId, d]));
    const children = allPages.filter((p) => p.parentPageId === page.id && !p.deletedAt);
    for (const child of children) {
      md += `\n\n---\n\n${exportPageToMarkdown({
        page: child,
        doc: docMap.get(child.id),
        popups,
        allPages,
        allDocs,
        includeSubpages: true,
      })}`;
    }
  }

  return md.trim() + "\n";
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function serializeBlocksToHtml(nodes = [], popupsByBlock = new Map()) {
  return nodes
    .map((node) => {
      if (!node) return "";
      const dirAttr = node.attrs?.direction ? ` dir="${node.attrs.direction}"` : "";
      const alignStyle = node.attrs?.alignment ? ` style="text-align:${node.attrs.alignment}"` : "";
      let html = "";

      const renderInlines = (inlines = []) =>
        inlines
          .map((n) => {
            if (n.type === "hardBreak") return "<br />";
            if (n.type === "inlineMath") {
              return `<span class="math-inline">$${escapeHtml(n.attrs?.latex || "")}$</span>`;
            }
            if (n.type === "pageMention") return `<span class="mention">@${escapeHtml(n.attrs?.title)}</span>`;
            if (n.type !== "text") return "";
            let t = escapeHtml(n.text || "");
            for (const m of n.marks || []) {
              if (m.type === "bold") t = `<strong>${t}</strong>`;
              else if (m.type === "italic") t = `<em>${t}</em>`;
              else if (m.type === "underline") t = `<u>${t}</u>`;
              else if (m.type === "strike") t = `<s>${t}</s>`;
              else if (m.type === "code") t = `<code>${t}</code>`;
              else if (m.type === "textStyle" && m.attrs?.color) {
                t = `<span style="color:${escapeHtml(m.attrs.color)}">${t}</span>`;
              } else if (m.type === "highlight") {
                const bg = m.attrs?.color || "#fef08a";
                const meta = resolveHighlightMeta(bg);
                const toneAttr = meta.tone ? ` data-nosha-bg="${escapeHtml(meta.tone)}"` : "";
                const fgAttr = meta.fgLight ? ` data-nosha-fg-light="${escapeHtml(meta.fgLight)}"` : "";
                t = `<mark${toneAttr}${fgAttr} style="background-color:${escapeHtml(bg)}">${t}</mark>`;
              } else if (m.type === "link" && m.attrs?.href) {
                t = `<a href="${escapeHtml(m.attrs.href)}">${t}</a>`;
              }
            }
            return t;
          })
          .join("");

      if (node.type === "paragraph") {
        html = `<p${dirAttr}${alignStyle}>${renderInlines(node.content)}</p>`;
      } else if (node.type === "heading") {
        const lvl = Math.min(6, Math.max(1, node.attrs?.level || 1));
        html = `<h${lvl}${dirAttr}${alignStyle}>${renderInlines(node.content)}</h${lvl}>`;
      } else if (node.type === "toggle" || node.type === "toggleHeading") {
        const children = node.content || [];
        const sum = renderInlines(children[0]?.content || []);
        const sumTag =
          node.type === "toggleHeading"
            ? `<h${node.attrs?.level || 3}>${sum}</h${node.attrs?.level || 3}>`
            : sum;
        const body = serializeBlocksToHtml(children.slice(1), popupsByBlock);
        html = `<details${node.attrs?.isOpen ? " open" : ""}><summary>${sumTag}</summary>${body}</details>`;
      } else if (node.type === "bulletList") {
        html = `<ul>${(node.content || []).map((li) => `<li>${serializeBlocksToHtml(li.content, popupsByBlock)}</li>`).join("")}</ul>`;
      } else if (node.type === "orderedList") {
        html = `<ol>${(node.content || []).map((li) => `<li>${serializeBlocksToHtml(li.content, popupsByBlock)}</li>`).join("")}</ol>`;
      } else if (node.type === "taskList") {
        html = `<ul class="task-list">${(node.content || [])
          .map((ti) => {
            const checked = ti.attrs?.checked ? " checked" : "";
            return `<li><input type="checkbox" disabled${checked} /> <span>${serializeBlocksToHtml(ti.content, popupsByBlock)}</span></li>`;
          })
          .join("")}</ul>`;
      } else if (node.type === "blockquote") {
        html = `<blockquote${dirAttr}${alignStyle}>${serializeBlocksToHtml(node.content, popupsByBlock)}</blockquote>`;
      } else if (node.type === "callout") {
        const icon = escapeHtml(node.attrs?.icon || "💡");
        html = `<div class="callout"${dirAttr}${alignStyle}><span class="callout-icon">${icon}</span><div class="callout-body">${serializeBlocksToHtml(node.content, popupsByBlock)}</div></div>`;
      } else if (node.type === "codeBlock") {
        const code = (node.content || []).map((c) => c.text || "").join("");
        html = `<pre dir="ltr" style="text-align:left"><code class="language-${escapeHtml(node.attrs?.language || "plaintext")}">${escapeHtml(code)}</code></pre>`;
      } else if (node.type === "mathBlock") {
        html = `<div class="math-block" dir="ltr">$$${escapeHtml(node.attrs?.latex || "")}$$</div>`;
      } else if (node.type === "imageBlock") {
        const src = node.attrs?.src || "";
        if (src) {
          html = `<figure><img src="${escapeHtml(src)}" alt="${escapeHtml(node.attrs?.alt || "")}" /></figure>`;
        }
      } else if (node.type === "horizontalRule") {
        html = "<hr />";
      } else if (node.type === "table") {
        html = `<table>${(node.content || [])
          .map(
            (tr) =>
              `<tr>${(tr.content || [])
                .map((cell) => {
                  const tag = cell.type === "tableHeader" ? "th" : "td";
                  return `<${tag}>${serializeBlocksToHtml(cell.content, popupsByBlock)}</${tag}>`;
                })
                .join("")}</tr>`,
          )
          .join("")}</table>`;
      }

      const attached = node.attrs?.id ? popupsByBlock.get(node.attrs.id) || [] : [];
      for (const pop of attached) {
        html += `<details><summary>${escapeHtml(pop.title || "Explanation")}</summary>${serializeBlocksToHtml(
          pop.contentJson?.content || [],
          popupsByBlock,
        )}</details>`;
      }

      return html;
    })
    .join("\n");
}

export function exportPageToHtml({
  page,
  doc,
  popups = [],
  allPages = [],
  allDocs = [],
  includeSubpages = false,
}) {
  const popupsByBlock = new Map();
  for (const p of popups) {
    if (!popupsByBlock.has(p.sourceBlockId)) popupsByBlock.set(p.sourceBlockId, []);
    popupsByBlock.get(p.sourceBlockId).push(p);
  }

  let body = `<h1>${escapeHtml(page.title || "Untitled")}</h1>\n${serializeBlocksToHtml(
    doc?.contentJson?.content || doc?.content || [],
    popupsByBlock,
  )}`;

  if (includeSubpages) {
    const docMap = new Map(allDocs.map((d) => [d.pageId, d]));
    const children = allPages.filter((p) => p.parentPageId === page.id && !p.deletedAt);
    for (const child of children) {
      body += `\n<hr />\n<section>${exportPageToHtmlInner(child, docMap.get(child.id), popupsByBlock, allPages, docMap)}</section>`;
    }
  }

  return `<!DOCTYPE html>
<html lang="ar" dir="${page.titleDirection || "rtl"}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(page.title || "Nosha Export")}</title>
<style>body{font-family:system-ui,sans-serif;max-width:820px;margin:2rem auto;padding:0 1rem;line-height:1.7}mark{color:inherit;border-radius:4px;padding:1px 4px;box-decoration-break:clone;-webkit-box-decoration-break:clone}mark[data-nosha-fg-light="light"]{color:#fafafa}mark[data-nosha-fg-light="dark"]{color:#18181b}mark[data-nosha-bg="white"],mark[data-nosha-bg^="white-"]{box-shadow:inset 0 0 0 1px rgba(0,0,0,.15)}span[style*="color"] mark{color:inherit!important}pre{background:#18181b;color:#f4f4f5;padding:1rem;border-radius:8px;overflow:auto;direction:ltr;text-align:left}details{margin:.5rem 0;padding:.4rem .8rem;border:1px solid #e5e5e5;border-radius:8px}blockquote{border-inline-start:3px solid #ccc;padding-inline-start:1rem;color:#555}.callout{display:flex;gap:.65rem;align-items:flex-start;margin:.65rem 0;padding:.75rem 1rem;border:1px solid #e5e5e5;border-radius:8px;background:#f8fafc}.callout-body{flex:1;min-width:0}.task-list{list-style:none;padding-inline-start:0}.task-list li{display:flex;gap:.5rem;align-items:flex-start}table{width:100%;border-collapse:collapse;margin:.75rem 0}th,td{border:1px solid #e5e5e5;padding:.45rem .65rem;text-align:start}th{background:#f8fafc;font-weight:600}img{max-width:100%;border-radius:8px}.math-block{margin:.75rem 0;padding:.65rem 1rem;background:#f8fafc;border-radius:8px;text-align:center;font-family:ui-monospace,monospace}</style>
</head>
<body>
${body}
</body>
</html>`;
}

function exportPageToHtmlInner(page, doc, popupsByBlock, allPages, docMap) {
  let out = `<h2>${escapeHtml(page.title || "Untitled")}</h2>\n${serializeBlocksToHtml(
    doc?.contentJson?.content || [],
    popupsByBlock,
  )}`;
  const children = allPages.filter((p) => p.parentPageId === page.id && !p.deletedAt);
  for (const child of children) {
    out += `\n<section>${exportPageToHtmlInner(child, docMap.get(child.id), popupsByBlock, allPages, docMap)}</section>`;
  }
  return out;
}

/**
 * Neutralizes CSV formula injection (Excel/Sheets cells starting with =, +, -, @, \t, \r).
 */
export function neutralizeCsvCell(val) {
  const s = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

export function exportDatabaseToCsv(database, properties, rows, triggerDownload = true) {
  const headers = properties.map((p) => neutralizeCsvCell(p.name));
  const dataRows = rows.map((r) =>
    properties.map((p) => neutralizeCsvCell(formatCellText(r.resolved[p.id], p))),
  );
  const csv = Papa.unparse({ fields: headers, data: dataRows });

  if (triggerDownload && typeof document !== "undefined") {
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${database?.title || "database"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  return csv;
}

/**
 * Builds lossless Nosha Full Export ZIP with manifest.json, structured JSON, and Markdown files.
 */
export async function buildNoshaFullExportZip(snapshot) {
  const zip = new JSZip();
  const manifest = {
    format: "nosha-full-export",
    exportVersion: 1,
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
  };

  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  zip.file("data.json", JSON.stringify(snapshot, null, 2));

  const mdFolder = zip.folder("markdown");
  const docMap = new Map((snapshot.pageDocuments || []).map((d) => [d.pageId, d]));
  for (const page of snapshot.pages || []) {
    if (page.deletedAt) continue;
    const popups = (snapshot.popupDocuments || []).filter(
      (p) => p.sourceDocumentId === page.id,
    );
    const md = exportPageToMarkdown({
      page,
      doc: docMap.get(page.id),
      popups,
    });
    const safeName = (page.title || page.id).replace(/[/\\?%*:|"<>]/g, "_").slice(0, 60);
    mdFolder.file(`${safeName}-${page.id.slice(0, 8)}.md`, md);
  }

  return zip.generateAsync({ type: "uint8array" });
}

export function sanitizeExportFilename(name, fallback = "page") {
  const cleaned = String(name || "")
    .replace(/[/\\?%*:|"<>]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

export function buildSelectedPagesExportFiles({
  pages = [],
  docs = [],
  popups = [],
  allPages = [],
  allDocs = [],
}) {
  const docMap = new Map((docs || []).map((d) => [d.pageId, d]));
  const usedNames = new Map();
  const files = [];

  for (const page of pages || []) {
    if (!page || page.deletedAt) continue;
    const baseName = sanitizeExportFilename(page.title, "Untitled");
    const seen = usedNames.get(baseName) || 0;
    usedNames.set(baseName, seen + 1);
    const uniqueBase = seen > 0 ? `${baseName} (${seen + 1})` : baseName;
    const pagePopups = (popups || []).filter(
      (p) => p.sourceDocumentId === page.id,
    );
    const html = exportPageToHtml({
      page,
      doc: docMap.get(page.id),
      popups: pagePopups,
      allPages,
      allDocs,
      includeSubpages: false,
    });
    const markdown = exportPageToMarkdown({
      page,
      doc: docMap.get(page.id),
      popups: pagePopups,
      allPages,
      allDocs,
      includeSubpages: false,
    });
    files.push({
      page,
      fileName: `${uniqueBase}.html`,
      html,
      markdown,
    });
  }

  return files;
}

export async function buildSelectedPagesZip({
  pages = [],
  docs = [],
  popups = [],
  allPages = [],
  allDocs = [],
  folderName = "",
}) {
  const zip = new JSZip();
  const files = buildSelectedPagesExportFiles({
    pages,
    docs,
    popups,
    allPages,
    allDocs,
  });
  const safeFolder = folderName
    ? sanitizeExportFilename(folderName, "pages")
    : "";
  const target = safeFolder ? zip.folder(safeFolder) : zip;
  for (const f of files) {
    target.file(f.fileName, f.html);
  }
  return zip.generateAsync({ type: "uint8array" });
}
