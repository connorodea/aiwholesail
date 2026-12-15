import { useRef, useState } from "react";
import { Camera, FileText, Layers, Paperclip, Plus, X } from "lucide-react";
import { toast } from "sonner";
import {
  buildPromptWithAttachments,
  formatAttachmentChipLabel,
  MAX_CSV_LEAD_ROWS,
  MAX_INSPECTION_CHARS,
  MAX_VISION_PHOTO_URLS,
  parseHttpsPhotoUrls,
  parseInspectionScopeDocument,
  parseLeadCsvOrTsv,
  validateHttpsPhotoUrl,
  type ComposerAttachment,
} from "@/lib/agent-stream";

export {
  buildPromptWithAttachments,
  formatAttachmentChipLabel,
  MAX_CSV_LEAD_ROWS,
  MAX_INSPECTION_CHARS,
  MAX_VISION_PHOTO_URLS,
  parseHttpsPhotoUrls,
  parseInspectionScopeDocument,
  parseLeadCsvOrTsv,
  validateHttpsPhotoUrl,
  type ComposerAttachment,
};

const CSV_EXT_RE = /\.(csv|tsv)$/i;
const DOC_EXT_RE = /\.(txt|md|markdown|json)$/i;

export async function ingestComposerFiles(
  fileList: FileList | File[],
  existing: ComposerAttachment[] = []
): Promise<{ added: ComposerAttachment[]; warnings: string[] }> {
  const files = Array.from(fileList || []);
  const added: ComposerAttachment[] = [];
  const warnings: string[] = [];

  for (const file of files) {
    const name = file.name || "attachment";
    if (CSV_EXT_RE.test(name) || file.type === "text/csv" || file.type === "text/tab-separated-values") {
      const raw = await file.text();
      const parsed = parseLeadCsvOrTsv(raw, name);
      if (parsed.items.length === 0) {
        warnings.push(`"${name}" contained no recognizable address or LLC rows.`);
        continue;
      }
      added.push({
        id: `att-csv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind: "csv_leads",
        filename: name,
        items: parsed.items,
        totalRows: parsed.totalRows,
      });
      continue;
    }

    if (
      DOC_EXT_RE.test(name) ||
      file.type === "text/plain" ||
      file.type === "text/markdown" ||
      file.type === "application/json"
    ) {
      const raw = await file.text();
      const parsed = parseInspectionScopeDocument(raw, name);
      if (!parsed.content) {
        warnings.push(`"${name}" is empty.`);
        continue;
      }
      added.push({
        id: `att-doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind: "inspection_doc",
        filename: name,
        content: parsed.content,
        truncated: parsed.truncated,
      });
      continue;
    }

    const existingPhotos =
      existing.filter((a) => a.kind === "photo_url").length +
      added.filter((a) => a.kind === "photo_url").length;

    warnings.push(
      existingPhotos < MAX_VISION_PHOTO_URLS
        ? `"${name}" is not a text/CSV file — use .csv/.tsv for leads, .txt/.md/.json for inspection scope, or paste https:// photo URLs.`
        : `Unsupported file "${name}".`
    );
  }

  return { added, warnings };
}

interface AttachmentTrayProps {
  attachments: ComposerAttachment[];
  onRemove: (id: string) => void;
  onClearAll?: () => void;
}

export function AgentAttachmentTray({
  attachments,
  onRemove,
  onClearAll,
}: AttachmentTrayProps) {
  if (!attachments || attachments.length === 0) return null;

  let photoCounter = 0;

  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5">
      {attachments.map((att) => {
        if (att.kind === "photo_url") {
          photoCounter += 1;
        }
        const label = formatAttachmentChipLabel(att, photoCounter);
        const Icon =
          att.kind === "csv_leads"
            ? Layers
            : att.kind === "inspection_doc"
            ? FileText
            : Camera;
        const badgeStyles =
          att.kind === "csv_leads"
            ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/35"
            : att.kind === "inspection_doc"
            ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
            : "bg-amber-500/15 text-amber-300 border-amber-500/35";

        return (
          <span
            key={att.id}
            title={att.kind === "photo_url" ? att.url : label}
            className={`inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-lg text-xs font-medium border ${badgeStyles}`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate max-w-[300px]">{label}</span>
            <button
              type="button"
              onClick={() => onRemove(att.id)}
              aria-label={`Remove ${label}`}
              className="ml-0.5 p-0.5 rounded hover:bg-neutral-800/60 transition-colors shrink-0"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        );
      })}
      {attachments.length > 1 && onClearAll && (
        <button
          type="button"
          onClick={onClearAll}
          className="px-2 py-1 rounded-md text-[11px] text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800 transition-colors"
        >
          Clear all
        </button>
      )}
    </div>
  );
}

interface AttachmentControlsProps {
  attachments: ComposerAttachment[];
  onAddAttachments: (next: ComposerAttachment[]) => void;
  disabled?: boolean;
}

export function AgentComposerAttachmentControls({
  attachments,
  onAddAttachments,
  disabled = false,
}: AttachmentControlsProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [photoPopoverOpen, setPhotoPopoverOpen] = useState(false);
  const [photoInput, setPhotoInput] = useState("");

  const existingPhotoCount = attachments.filter((a) => a.kind === "photo_url").length;

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      const { added, warnings } = await ingestComposerFiles(files, attachments);
      for (const w of warnings) {
        toast.error(w);
      }
      if (added.length > 0) {
        onAddAttachments(added);
        const first = added[0];
        if (first.kind === "csv_leads") {
          toast.success(
            `${first.filename} · ${first.items.length} ${
              first.items.length === 1 ? "row" : "rows"
            } ready for Batch LLC Enrichment`
          );
        } else if (first.kind === "inspection_doc") {
          toast.success(
            `Attached ${first.filename} · Inspection Scope${
              first.truncated ? " (first 6,000 chars)" : ""
            }`
          );
        }
      }
    } catch (err) {
      toast.error((err as Error).message || "Failed to read attachment");
    } finally {
      e.target.value = "";
    }
  };

  const handleAddPhotoUrls = () => {
    if (!photoInput.trim()) {
      toast.error("Paste 1–6 public https:// walkthrough photo URLs");
      return;
    }
    const { urls, errors } = parseHttpsPhotoUrls(photoInput, existingPhotoCount);
    if (errors.length > 0 && urls.length === 0) {
      toast.error(errors[0]);
      return;
    }
    if (errors.length > 0) {
      toast.warning(errors[0]);
    }
    if (urls.length > 0) {
      const items: ComposerAttachment[] = urls.map((url, idx) => ({
        id: `att-photo-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        kind: "photo_url",
        url,
        label: `Photo ${existingPhotoCount + idx + 1}`,
      }));
      onAddAttachments(items);
      setPhotoInput("");
      setPhotoPopoverOpen(false);
      toast.success(
        `Added ${urls.length} walkthrough photo URL${urls.length === 1 ? "" : "s"}`
      );
    }
  };

  return (
    <div className="relative flex flex-wrap items-center gap-1.5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.txt,.md,.markdown,.json,text/csv,text/tab-separated-values,text/plain,text/markdown,application/json"
        multiple
        onChange={handleFilesSelected}
        className="hidden"
        disabled={disabled}
      />

      <button
        type="button"
        disabled={disabled}
        onClick={() => fileInputRef.current?.click()}
        title="Attach CSV/TSV Lead List or .txt/.md/.json Inspection Scope"
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-neutral-900/90 hover:bg-neutral-800 text-neutral-300 hover:text-white border border-neutral-800 transition-colors disabled:opacity-50"
      >
        <Paperclip className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
        <span>Attach CSV / Inspection</span>
      </button>

      <button
        type="button"
        disabled={disabled || existingPhotoCount >= MAX_VISION_PHOTO_URLS}
        onClick={() => setPhotoPopoverOpen((v) => !v)}
        title="Add 1–6 public https:// walkthrough or listing photo URLs for Vision Rehab Analysis"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 ${
          photoPopoverOpen
            ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
            : "bg-neutral-900/90 hover:bg-neutral-800 text-neutral-300 hover:text-white border-neutral-800"
        }`}
      >
        <Camera className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
        <span>
          Add Photo URL
          {existingPhotoCount > 0 ? ` (${existingPhotoCount}/${MAX_VISION_PHOTO_URLS})` : ""}
        </span>
      </button>

      {photoPopoverOpen && (
        <div className="w-full sm:w-auto sm:min-w-[380px] flex items-center gap-1.5 rounded-xl bg-neutral-900 border border-cyan-500/35 px-2.5 py-1.5">
          <input
            type="url"
            value={photoInput}
            onChange={(e) => setPhotoInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddPhotoUrls();
              } else if (e.key === "Escape") {
                setPhotoPopoverOpen(false);
              }
            }}
            placeholder="https://... (paste 1–6 walkthrough photo URLs)"
            className="flex-1 min-w-0 bg-transparent text-xs font-mono text-white placeholder:text-neutral-500 outline-none"
          />
          <button
            type="button"
            onClick={handleAddPhotoUrls}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-neutral-950 transition-colors shrink-0"
          >
            <Plus className="h-3 w-3" /> Add
          </button>
          <button
            type="button"
            onClick={() => setPhotoPopoverOpen(false)}
            aria-label="Close photo URL input"
            className="p-1 rounded text-neutral-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
