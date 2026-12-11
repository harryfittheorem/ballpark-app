"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Code2,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  Palette,
  Redo2,
  RemoveFormatting,
  Sparkles,
  Strikethrough,
  Tag,
  Underline,
  Undo2,
  Upload,
} from "lucide-react";
import { countTextStats } from "@/lib/crm/workflow-email";

const QUICK_MERGE_TOKENS = [
  { label: "Contact First Name", token: "{{contact.first_name}}" },
  { label: "Contact Last Name", token: "{{contact.last_name}}" },
  { label: "Contact Full Name", token: "{{contact.name}}" },
  { label: "Contact Email", token: "{{contact.email}}" },
  { label: "Contact Phone", token: "{{contact.phone}}" },
  { label: "Location Name", token: "{{location.name}}" },
];

const FONT_FAMILIES = ["Verdana", "Arial", "Georgia", "Helvetica", "Times New Roman", "Courier New"];
const FONT_SIZES = ["12px", "14px", "16px", "18px", "20px", "24px", "28px", "32px"];
const LINE_HEIGHTS = ["1.0", "1.25", "1.5", "1.75", "2.0"];

type Props = {
  html: string;
  disabled?: boolean;
  locationId: string;
  locationName: string;
  preview?: boolean;
  currentSubject?: string;
  onChange: (nextHtml: string) => void;
  onAiDraft?: (draft: { subject?: string; preheader?: string; body_html: string }) => void;
  onOpenCustomMerge?: () => void;
  error?: string;
};

export default function WorkflowEmailEditor({
  html,
  disabled = false,
  locationId,
  locationName,
  preview = false,
  currentSubject,
  onChange,
  onAiDraft,
  onOpenCustomMerge,
  error,
}: Props) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const lastHtmlRef = useRef(html);
  const [sourceMode, setSourceMode] = useState(false);
  const [tokenMenuOpen, setTokenMenuOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [imageOpen, setImageOpen] = useState(false);
  const [imageUrl, setImageUrl] = useState("");
  const [imageUploading, setImageUploading] = useState(false);
  const [toolError, setToolError] = useState("");
  const [fontFamily, setFontFamily] = useState("Verdana");
  const [fontSize, setFontSize] = useState("16px");
  const [lineHeight, setLineHeight] = useState("1.5");
  const [textColor, setTextColor] = useState("#111827");
  const [highlightColor, setHighlightColor] = useState("#fef08a");

  // Write with AI state
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");

  useEffect(() => {
    if (!sourceMode && editorRef.current && html !== lastHtmlRef.current) {
      if (editorRef.current.innerHTML !== html) {
        editorRef.current.innerHTML = html;
      }
      lastHtmlRef.current = html;
    }
  }, [html, sourceMode]);

  useEffect(() => {
    if (!sourceMode && editorRef.current) {
      editorRef.current.innerHTML = html;
      lastHtmlRef.current = html;
    }
    // Sync when switching back from source view
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceMode]);

  const emitFromDom = () => {
    if (!editorRef.current) return;
    const next = editorRef.current.innerHTML;
    lastHtmlRef.current = next;
    onChange(next);
  };

  const exec = (command: string, value?: string) => {
    if (disabled || sourceMode) return;
    editorRef.current?.focus();
    try {
      document.execCommand(command, false, value);
    } catch {
      // Ignore unsupported browser commands gracefully
    }
    emitFromDom();
  };

  const applyFontSize = (size: string) => {
    setFontSize(size);
    if (disabled || sourceMode) return;
    editorRef.current?.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      document.execCommand("fontSize", false, "4");
      editorRef.current?.querySelectorAll('font[size="4"]').forEach(el => {
        const span = document.createElement("span");
        span.style.fontSize = size;
        span.innerHTML = el.innerHTML;
        el.replaceWith(span);
      });
      emitFromDom();
    } else if (editorRef.current) {
      editorRef.current.style.fontSize = size;
    }
  };

  const applyLineHeight = (lh: string) => {
    setLineHeight(lh);
    if (disabled || sourceMode || !editorRef.current) return;
    editorRef.current.style.lineHeight = lh;
    const sel = window.getSelection();
    const anchor = sel?.anchorNode;
    const block = anchor instanceof HTMLElement
      ? anchor.closest("p, div, li, h1, h2, h3")
      : anchor?.parentElement?.closest("p, div, li, h1, h2, h3");
    if (block && block !== editorRef.current && block instanceof HTMLElement) {
      block.style.lineHeight = lh;
      emitFromDom();
    }
  };

  const insertToken = (token: string) => {
    setTokenMenuOpen(false);
    if (disabled) return;
    if (sourceMode) {
      const next = `${html}${token}`;
      lastHtmlRef.current = next;
      onChange(next);
      return;
    }
    editorRef.current?.focus();
    document.execCommand("insertText", false, token);
    emitFromDom();
  };

  const insertLink = () => {
    const trimmed = linkUrl.trim();
    if (!trimmed) return;
    if (!/^https?:\/\/|^mailto:/i.test(trimmed)) {
      setToolError("Link URL must start with https://, http://, or mailto:");
      return;
    }
    setToolError("");
    exec("createLink", trimmed);
    setLinkUrl("");
    setLinkOpen(false);
  };

  const insertImageUrl = (url: string, alt = "Email image") => {
    const trimmed = url.trim();
    if (!/^https:\/\//i.test(trimmed)) {
      setToolError("Image URL must start with https://");
      return;
    }
    setToolError("");
    const safeUrl = trimmed.replace(/"/g, "&quot;");
    const safeAlt = alt.replace(/"/g, "&quot;");
    if (sourceMode) {
      const next = `${html}<p><img src="${safeUrl}" alt="${safeAlt}" style="max-width:100%;height:auto;" /></p>`;
      lastHtmlRef.current = next;
      onChange(next);
    } else {
      editorRef.current?.focus();
      document.execCommand(
        "insertHTML",
        false,
        `<img src="${safeUrl}" alt="${safeAlt}" style="max-width:100%;height:auto;" />`,
      );
      emitFromDom();
    }
    setImageUrl("");
    setImageOpen(false);
  };

  const handleImageUpload = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setImageUploading(true);
    setToolError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const qs = new URLSearchParams({ location_id: locationId });
      if (preview) qs.set("preview", "1");
      const res = await fetch(`/api/crm/workflows/attachments?${qs.toString()}`, {
        method: "POST",
        body: formData,
      });
      const data = (await res.json().catch(() => ({}))) as { url?: string; name?: string; error?: string };
      if (!res.ok || !data.url) {
        setToolError(data.error || "Could not upload image.");
        return;
      }
      insertImageUrl(data.url, data.name || file.name);
    } catch {
      setToolError("Image upload failed. Check your connection and try again.");
    } finally {
      setImageUploading(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
    }
  };

  const handleWriteWithAi = async () => {
    if (!aiPrompt.trim() || aiBusy) return;
    setAiBusy(true);
    setAiError("");
    try {
      const qs = new URLSearchParams({ location_id: locationId });
      if (preview) qs.set("preview", "1");
      const res = await fetch(`/api/crm/workflows/ai-email?${qs.toString()}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: aiPrompt.trim(),
          subject: currentSubject,
          location_name: locationName,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        subject?: string;
        preheader?: string;
        body_html?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.body_html) {
        setAiError(data.error || "Could not generate email draft.");
        return;
      }
      lastHtmlRef.current = data.body_html;
      if (editorRef.current && !sourceMode) {
        editorRef.current.innerHTML = data.body_html;
      }
      onChange(data.body_html);
      onAiDraft?.({
        subject: data.subject,
        preheader: data.preheader,
        body_html: data.body_html,
      });
      setAiPrompt("");
      setAiOpen(false);
    } catch {
      setAiError("Could not reach AI email writer.");
    } finally {
      setAiBusy(false);
    }
  };

  const stats = countTextStats(html);
  const btnStyle = {
    minHeight: 26,
    minWidth: 26,
    padding: "3px 6px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 12,
  } as const;

  return (
    <div style={{ display: "grid", gap: 6 }}>
      <div
        style={{
          border: `1px solid ${error ? "var(--ui-danger-text, #f87171)" : "var(--cg-border)"}`,
          borderRadius: 8,
          overflow: "hidden",
          background: "var(--cg-surface, rgba(255,255,255,0.02))",
        }}
      >
        {/* Toolbar Row 1 */}
        <div
          role="toolbar"
          aria-label="Email formatting toolbar"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 4,
            padding: "6px 8px",
            borderBottom: "1px solid var(--cg-border)",
            background: "var(--cg-surface-subtle, rgba(0,0,0,0.04))",
          }}
        >
          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="cg-button"
              style={btnStyle}
              title="Insert merge token"
              aria-label="Insert merge token"
              disabled={disabled}
              onClick={() => setTokenMenuOpen(v => !v)}
            >
              <Tag size={13} />
            </button>
            {tokenMenuOpen && (
              <div
                style={{
                  position: "absolute",
                  top: "100%",
                  left: 0,
                  zIndex: 30,
                  marginTop: 4,
                  minWidth: 210,
                  padding: 6,
                  borderRadius: 8,
                  border: "1px solid var(--cg-border)",
                  background: "var(--cg-bg, #141414)",
                  boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
                  display: "grid",
                  gap: 4,
                }}
              >
                {QUICK_MERGE_TOKENS.map(item => (
                  <button
                    key={item.token}
                    type="button"
                    className="cg-button"
                    style={{ justifyContent: "space-between", fontSize: 12, padding: "4px 8px" }}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => insertToken(item.token)}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
                {onOpenCustomMerge && (
                  <button
                    type="button"
                    className="cg-button primary"
                    style={{ fontSize: 12, padding: "4px 8px", marginTop: 2 }}
                    onClick={() => {
                      setTokenMenuOpen(false);
                      onOpenCustomMerge();
                    }}
                  >
                    All custom values…
                  </button>
                )}
              </div>
            )}
          </div>

          <button type="button" className="cg-button" style={btnStyle} title="Undo" aria-label="Undo" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("undo")}><Undo2 size={13} /></button>
          <button type="button" className="cg-button" style={btnStyle} title="Redo" aria-label="Redo" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("redo")}><Redo2 size={13} /></button>

          <button type="button" className="cg-button" style={btnStyle} title="Bold" aria-label="Bold" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("bold")}><Bold size={13} /></button>
          <button type="button" className="cg-button" style={btnStyle} title="Italic" aria-label="Italic" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("italic")}><Italic size={13} /></button>
          <button type="button" className="cg-button" style={btnStyle} title="Underline" aria-label="Underline" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("underline")}><Underline size={13} /></button>
          <button type="button" className="cg-button" style={btnStyle} title="Strikethrough" aria-label="Strikethrough" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("strikeThrough")}><Strikethrough size={13} /></button>

          <select
            aria-label="Font family"
            value={fontFamily}
            disabled={disabled || sourceMode}
            style={{ width: "auto", minHeight: 26, padding: "2px 6px", fontSize: 12 }}
            onChange={e => {
              setFontFamily(e.target.value);
              exec("fontName", e.target.value);
            }}
          >
            {FONT_FAMILIES.map(f => <option key={f} value={f}>{f}</option>)}
          </select>

          <select
            aria-label="Font size"
            value={fontSize}
            disabled={disabled || sourceMode}
            style={{ width: "auto", minHeight: 26, padding: "2px 6px", fontSize: 12 }}
            onChange={e => applyFontSize(e.target.value)}
          >
            {FONT_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>

          <select
            aria-label="Paragraph style"
            defaultValue="P"
            disabled={disabled || sourceMode}
            style={{ width: "auto", minHeight: 26, padding: "2px 6px", fontSize: 12 }}
            onChange={e => exec("formatBlock", e.target.value)}
          >
            <option value="P">Paragraph</option>
            <option value="H1">Heading 1</option>
            <option value="H2">Heading 2</option>
            <option value="H3">Heading 3</option>
          </select>

          <select
            aria-label="Line height"
            value={lineHeight}
            disabled={disabled || sourceMode}
            style={{ width: "auto", minHeight: 26, padding: "2px 6px", fontSize: 12 }}
            onChange={e => applyLineHeight(e.target.value)}
          >
            {LINE_HEIGHTS.map(lh => <option key={lh} value={lh}>{lh}</option>)}
          </select>

          {/* Text color & highlight */}
          <label
            title="Text colour"
            style={{ ...btnStyle, cursor: disabled || sourceMode ? "default" : "pointer", position: "relative", border: "1px solid var(--cg-border)", borderRadius: 6 }}
          >
            <Palette size={13} />
            <input
              type="color"
              aria-label="Text colour"
              value={textColor}
              disabled={disabled || sourceMode}
              onChange={e => {
                setTextColor(e.target.value);
                exec("foreColor", e.target.value);
              }}
              style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }}
            />
          </label>
          <label
            title="Highlight colour"
            style={{ ...btnStyle, cursor: disabled || sourceMode ? "default" : "pointer", position: "relative", border: "1px solid var(--cg-border)", borderRadius: 6 }}
          >
            <Highlighter size={13} />
            <input
              type="color"
              aria-label="Highlight colour"
              value={highlightColor}
              disabled={disabled || sourceMode}
              onChange={e => {
                setHighlightColor(e.target.value);
                exec("hiliteColor", e.target.value);
              }}
              style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }}
            />
          </label>

          {/* Lists & alignment */}
          <button type="button" className="cg-button" style={btnStyle} title="Bullet list" aria-label="Bullet list" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("insertUnorderedList")}><List size={13} /></button>
          <button type="button" className="cg-button" style={btnStyle} title="Numbered list" aria-label="Numbered list" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("insertOrderedList")}><ListOrdered size={13} /></button>
          <button type="button" className="cg-button" style={btnStyle} title="Align left" aria-label="Align left" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("justifyLeft")}><AlignLeft size={13} /></button>
          <button type="button" className="cg-button" style={btnStyle} title="Align center" aria-label="Align center" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("justifyCenter")}><AlignCenter size={13} /></button>
          <button type="button" className="cg-button" style={btnStyle} title="Align right" aria-label="Align right" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("justifyRight")}><AlignRight size={13} /></button>

          {/* Link, Image, HTML source, Clear formatting */}
          <button type="button" className="cg-button" style={btnStyle} title="Insert link" aria-label="Insert link" disabled={disabled || sourceMode} onClick={() => { setLinkOpen(v => !v); setImageOpen(false); setToolError(""); }}><Link2 size={13} /></button>
          <button type="button" className="cg-button" style={btnStyle} title="Insert image" aria-label="Insert image" disabled={disabled} onClick={() => { setImageOpen(v => !v); setLinkOpen(false); setToolError(""); }}><ImageIcon size={13} /></button>
          <button
            type="button"
            className={`cg-button${sourceMode ? " primary" : ""}`}
            style={btnStyle}
            title={sourceMode ? "Switch to visual editor" : "View / edit HTML source"}
            aria-label="Toggle HTML source view"
            aria-pressed={sourceMode}
            disabled={disabled}
            onClick={() => setSourceMode(v => !v)}
          >
            <Code2 size={13} />
          </button>
          <button type="button" className="cg-button" style={btnStyle} title="Clear formatting" aria-label="Clear formatting" disabled={disabled || sourceMode} onMouseDown={e => e.preventDefault()} onClick={() => exec("removeFormat")}><RemoveFormatting size={13} /></button>
        </div>

        {/* Inline Link bar */}
        {linkOpen && (
          <div style={{ display: "flex", gap: 6, padding: "6px 8px", borderBottom: "1px solid var(--cg-border)", alignItems: "center" }}>
            <input
              type="url"
              aria-label="Link URL"
              placeholder="https://example.com"
              value={linkUrl}
              style={{ flex: 1 }}
              onChange={e => setLinkUrl(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); insertLink(); } }}
            />
            <button type="button" className="cg-button primary" style={{ minHeight: 28, fontSize: 12 }} onClick={insertLink}>Insert</button>
            <button type="button" className="cg-button" style={{ minHeight: 28, fontSize: 12 }} onClick={() => setLinkOpen(false)}>Cancel</button>
          </div>
        )}

        {/* Inline Image bar */}
        {imageOpen && (
          <div style={{ display: "flex", gap: 6, padding: "6px 8px", borderBottom: "1px solid var(--cg-border)", alignItems: "center", flexWrap: "wrap" }}>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              hidden
              onChange={e => void handleImageUpload(e.target.files)}
            />
            <button
              type="button"
              className="cg-button"
              style={{ minHeight: 28, fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}
              disabled={imageUploading}
              onClick={() => imageInputRef.current?.click()}
            >
              <Upload size={12} /> {imageUploading ? "Uploading…" : "Upload image"}
            </button>
            <input
              type="url"
              aria-label="Image URL"
              placeholder="Or paste https:// image URL"
              value={imageUrl}
              style={{ flex: 1, minWidth: 140 }}
              onChange={e => setImageUrl(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); insertImageUrl(imageUrl); } }}
            />
            <button type="button" className="cg-button primary" style={{ minHeight: 28, fontSize: 12 }} disabled={!imageUrl.trim()} onClick={() => insertImageUrl(imageUrl)}>Insert</button>
          </div>
        )}

        {toolError && (
          <p role="alert" style={{ margin: 0, padding: "4px 8px", fontSize: 12, color: "var(--ui-danger-text, #f87171)" }}>
            {toolError}
          </p>
        )}

        {/* Editor Canvas or HTML Source */}
        {sourceMode ? (
          <textarea
            aria-label="Email HTML source"
            value={html}
            disabled={disabled}
            rows={10}
            style={{
              width: "100%",
              minHeight: 190,
              border: "none",
              borderRadius: 0,
              fontFamily: "monospace",
              fontSize: 12,
              padding: 10,
              resize: "vertical",
            }}
            onChange={e => {
              lastHtmlRef.current = e.target.value;
              onChange(e.target.value);
            }}
          />
        ) : (
          <div
            ref={editorRef}
            role="textbox"
            aria-label="Email body"
            aria-multiline="true"
            contentEditable={!disabled}
            suppressContentEditableWarning
            onInput={emitFromDom}
            data-placeholder="Type a message…"
            style={{
              minHeight: 190,
              maxHeight: 360,
              overflowY: "auto",
              padding: 12,
              outline: "none",
              fontFamily,
              fontSize,
              lineHeight,
              wordBreak: "break-word",
            }}
          />
        )}

        {/* Footer: Write with AI + character/word count */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            padding: "6px 10px",
            borderTop: "1px solid var(--cg-border)",
            background: "var(--cg-surface-subtle, rgba(0,0,0,0.03))",
            fontSize: 12,
          }}
        >
          <button
            type="button"
            className="cg-button"
            disabled={disabled || aiBusy}
            onClick={() => { setAiOpen(v => !v); setAiError(""); }}
            style={{ minHeight: 26, padding: "2px 8px", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}
          >
            <Sparkles size={13} />
            <span>Write with AI</span>
          </button>
          <span style={{ color: "var(--cg-muted)" }}>
            {stats.characters} {stats.characters === 1 ? "character" : "characters"} | {stats.words} {stats.words === 1 ? "word" : "words"}
          </span>
        </div>

        {/* Inline Write with AI prompt bar */}
        {aiOpen && (
          <div style={{ padding: "8px 10px", borderTop: "1px solid var(--cg-border)", display: "grid", gap: 6 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                type="text"
                aria-label="AI email prompt"
                placeholder="Describe the email (e.g. Invite parents to book a free hitting evaluation)…"
                value={aiPrompt}
                disabled={aiBusy}
                style={{ flex: 1 }}
                onChange={e => setAiPrompt(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void handleWriteWithAi(); } }}
              />
              <button
                type="button"
                className="cg-button primary"
                disabled={aiBusy || !aiPrompt.trim()}
                onClick={() => void handleWriteWithAi()}
              >
                {aiBusy ? "Writing…" : "Generate"}
              </button>
            </div>
            {aiError && (
              <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--ui-danger-text, #f87171)" }}>
                {aiError}
              </p>
            )}
          </div>
        )}
      </div>

      {error && (
        <p role="alert" style={{ margin: 0, color: "var(--ui-danger-text, #f87171)", fontSize: 12, fontWeight: 600 }}>
          {error}
        </p>
      )}
    </div>
  );
}
