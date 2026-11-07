"use client";

import Image from "next/image";
import {
  Clipboard,
  Copy,
  FileText,
  ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Video,
  Maximize2,
  Minimize2,
  PanelTop,
  Grid2X2,
  Grid3X3,
  Rows3,
  X,
} from "lucide-react";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { WordPressMediaItem } from "@/components/dashboard/builderTypes";
import {
  type MediaLibraryFilter,
  useMediaLibrary,
} from "@/components/dashboard/media/useMediaLibrary";

type MediaManagerProps = {
  open: boolean;
  title: string;
  currentUrl?: string;
  websiteId?: string;
  multiple?: boolean;
  onSelect: (media: WordPressMediaItem) => void;
  onSelectMany?: (media: WordPressMediaItem[]) => void;
  onClose: () => void;
};

const filters: {
  value: MediaLibraryFilter;
  label: string;
  icon: typeof ImageIcon;
}[] = [
  { value: "all", label: "All Media", icon: ImageIcon },
  { value: "image", label: "Images", icon: ImageIcon },
  { value: "documents", label: "Documents", icon: FileText },
  { value: "videos", label: "Videos", icon: Video },
];

type MediaManagerSize = "compact" | "comfortable" | "fullscreen";
type MediaGridDensity = "large" | "medium" | "compact";
const sizeLabels: Record<MediaManagerSize, string> = {
  compact: "Compact",
  comfortable: "Comfortable",
  fullscreen: "Fullscreen",
};
const gridDensityLabels: Record<MediaGridDensity, string> = {
  compact: "Compact scan",
  medium: "Browse grid",
  large: "Large preview",
};

function formatBytes(value?: number) {
  if (!value) return "Unknown";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(value?: string) {
  if (!value) return "Unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function isImage(item: WordPressMediaItem) {
  return item.mimeType?.startsWith("image/");
}

function imageSourcesFromClipboard(markup: string) {
  const document = new DOMParser().parseFromString(markup, "text/html");
  const sources = Array.from(document.querySelectorAll("img[src], image[href], imagedata[src]"))
    .map((image) => image.getAttribute("src") || image.getAttribute("href") || "");
  for (const sourceSet of Array.from(document.querySelectorAll("img[srcset], source[srcset]"))) {
    sources.push(...(sourceSet.getAttribute("srcset") ?? "")
      .split(",")
      .map((candidate) => candidate.trim().split(/\s+/)[0] ?? ""));
  }
  return sources.filter(Boolean);
}

function isClipboardImageUrl(value: string) {
  if (/^data:image\//i.test(value)) return true;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol);
  } catch {
    return false;
  }
}

export default function MediaManager({
  open,
  title,
  currentUrl,
  websiteId,
  multiple = false,
  onSelect,
  onSelectMany,
  onClose,
}: MediaManagerProps) {
  const {
    visibleItems,
    selectedItem,
    setSelectedItem,
    search,
    setSearch,
    filter,
    setFilter,
    totalItems,
    hasNextPage,
    loading,
    loadingMore,
    uploading,
    uploadProgress,
    error,
    status,
    refresh,
    loadMore,
    uploadFile,
    updateMedia,
    deleteMedia,
  } = useMediaLibrary({ open, websiteId });
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [dragging, setDragging] = useState(false);
  const [pasteError, setPasteError] = useState("");
  const [sizeMode, setSizeMode] = useState<MediaManagerSize>("comfortable");
  const [gridDensity, setGridDensity] = useState<MediaGridDensity>("medium");
  const gridRef = useRef<HTMLDivElement>(null);
  const pasteTargetRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const selectedItems = useMemo(
    () => visibleItems.filter((item) => selectedIds.has(item.id)),
    [selectedIds, visibleItems],
  );

  useEffect(() => {
    if (!open) {
      setSelectedIds(new Set());
      return;
    }
    const match = currentUrl
      ? visibleItems.find((item) => item.sourceUrl === currentUrl)
      : null;
    if (match) {
      setSelectedItem(match);
      setSelectedIds(new Set([match.id]));
    }
  }, [currentUrl, open, setSelectedItem, visibleItems]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const saved = window.localStorage.getItem("builder-media-manager-size");
    if (
      saved === "compact" ||
      saved === "comfortable" ||
      saved === "fullscreen"
    ) {
      setSizeMode(saved);
    }
    const savedGrid = window.localStorage.getItem("builder-media-grid-density");
    if (
      savedGrid === "compact" ||
      savedGrid === "medium" ||
      savedGrid === "large"
    ) {
      setGridDensity(savedGrid);
    }
  }, [open]);

  const updateSizeMode = (next: MediaManagerSize) => {
    setSizeMode(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("builder-media-manager-size", next);
    }
  };

  const updateGridDensity = (next: MediaGridDensity) => {
    setGridDensity(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("builder-media-grid-density", next);
    }
  };

  const uploadPastedImage = useCallback(async (blob: Blob) => {
    const extension = blob.type.split("/")[1]?.split(";")[0] || "png";
    const file = new File([blob], `pasted-image.${extension}`, {
      type: blob.type || "image/png",
    });
    setPasteError("");
    const media = await uploadFile(file);
    if (media) setSelectedIds(new Set([media.id]));
  }, [uploadFile]);

  const uploadClipboardImageSources = useCallback(async (sources: string[]) => {
    for (const source of sources) {
      try {
        const response = await fetch(source);
        if (!response.ok) continue;
        const image = await response.blob();
        if (!image.type.toLowerCase().startsWith("image/")) continue;
        await uploadPastedImage(image);
        return true;
      } catch {
        // Remote clipboard images may disallow cross-origin reads.
      }
    }
    return false;
  }, [uploadPastedImage]);

  const uploadPastedMarkup = useCallback(async (html: string, plainText = "") => {
    const sources = imageSourcesFromClipboard(html);
    const textUrl = plainText.trim();
    if (textUrl && isClipboardImageUrl(textUrl)) sources.push(textUrl);
    return uploadClipboardImageSources(sources);
  }, [uploadClipboardImageSources]);

  const pasteImageFromClipboard = async () => {
    setPasteError("");
    if (!navigator.clipboard?.read) {
      setPasteError("Clipboard image access is unavailable. Try Ctrl+V or Command+V instead.");
      pasteTargetRef.current?.focus();
      return;
    }

    try {
      const clipboardItems = await navigator.clipboard.read();
      for (const clipboardItem of clipboardItems) {
        const imageType = clipboardItem.types.find((type) => type.toLowerCase().startsWith("image/"));
        if (!imageType) continue;
        const image = await clipboardItem.getType(imageType);
        await uploadPastedImage(image);
        return;
      }
      for (const clipboardItem of clipboardItems) {
        const htmlType = clipboardItem.types.find((type) => type.toLowerCase() === "text/html");
        const textType = clipboardItem.types.find((type) => type.toLowerCase() === "text/plain");
        const html = htmlType ? await (await clipboardItem.getType(htmlType)).text() : "";
        const plainText = textType ? await (await clipboardItem.getType(textType)).text() : "";
        if (await uploadPastedMarkup(html, plainText)) return;
      }
      const plainText = await navigator.clipboard.readText().catch(() => "");
      if (isClipboardImageUrl(plainText.trim()) && await uploadClipboardImageSources([plainText.trim()])) return;
      const formats = Array.from(new Set(clipboardItems.flatMap((item) => item.types))).join(", ") || "no readable formats";
      setPasteError(`The browser provided ${formats}, without image data. Try Ctrl+V or Command+V in the library instead.`);
      pasteTargetRef.current?.focus();
    } catch {
      setPasteError("Could not read the clipboard. Try Ctrl+V or Command+V instead.");
      pasteTargetRef.current?.focus();
    }
  };

  useEffect(() => {
    if (!open) return;

    const onPaste = (event: ClipboardEvent) => {
      const clipboardData = event.clipboardData;
      if (!clipboardData) return;
      const items = clipboardData.items;

      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        const blob = item.getAsFile();
        if (!blob) continue;
        if (!blob.type.toLowerCase().startsWith("image/")) continue;
        event.preventDefault();
        void uploadPastedImage(blob);
        return;
      }

      const clipboardFile = Array.from(clipboardData.files)
        .find((file) => file.type.toLowerCase().startsWith("image/"));
      if (clipboardFile) {
        event.preventDefault();
        void uploadPastedImage(clipboardFile);
        return;
      }

      const html = clipboardData.getData("text/html") ?? "";
      const plainText = clipboardData.getData("text/plain") ?? "";
      if (
        imageSourcesFromClipboard(html).length > 0 ||
        (event.target === pasteTargetRef.current && isClipboardImageUrl(plainText.trim()))
      ) {
        event.preventDefault();
        void uploadPastedMarkup(html, plainText).then((uploaded) => {
          if (!uploaded) {
            setPasteError("The copied image could not be read. Try the Paste image button or upload the file.");
          }
        });
        return;
      }

      if (event.target === pasteTargetRef.current) {
        event.preventDefault();
        const formats = Array.from(clipboardData.types).join(", ") || "no readable formats";
        setPasteError(`The browser provided ${formats}, without image data. Try Paste image or upload the file.`);
      }
    };

    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [open, uploadPastedImage, uploadPastedMarkup]);

  const handleFiles = async (files: FileList | File[]) => {
    const file = files[0];
    if (!file) return;
    const media = await uploadFile(file);
    if (media) setSelectedIds(new Set([media.id]));
  };

  const handlePick = (item: WordPressMediaItem, additive: boolean) => {
    setSelectedItem(item);
    setSelectedIds((current) => {
      if (!multiple || !additive) return new Set([item.id]);
      const next = new Set(current);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
  };

  const handleGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!selectedItem || visibleItems.length === 0) return;
    const currentIndex = visibleItems.findIndex(
      (item) => item.id === selectedItem.id,
    );
    if (currentIndex < 0) return;
    const columns = 5;
    const nextIndex =
      event.key === "ArrowRight"
        ? currentIndex + 1
        : event.key === "ArrowLeft"
          ? currentIndex - 1
          : event.key === "ArrowDown"
            ? currentIndex + columns
            : event.key === "ArrowUp"
              ? currentIndex - columns
              : currentIndex;
    if (nextIndex === currentIndex) return;
    const nextItem = visibleItems[Math.max(0, Math.min(visibleItems.length - 1, nextIndex))];
    if (nextItem) {
      event.preventDefault();
      handlePick(nextItem, event.shiftKey || event.metaKey || event.ctrlKey);
    }
  };

  const handleSelect = () => {
    if (multiple && selectedItems.length > 0) {
      onSelectMany?.(selectedItems);
      onSelect(selectedItems[0]);
      onClose();
      return;
    }
    if (selectedItem) {
      onSelect(selectedItem);
      onClose();
    }
  };

  const saveDetails = async () => {
    if (!selectedItem) return;
    await updateMedia(selectedItem.id, selectedItem);
  };

  if (!open) return null;

  return (
    <div className="builder-media-manager" role="dialog" aria-modal="true">
      <div
        className={`builder-media-manager-dialog builder-panel is-${sizeMode}`}
      >
        <header className="builder-media-manager-toolbar">
          <div className="builder-media-manager-title">
            <strong>{title}</strong>
            <span>{status}</span>
          </div>
          <div className="builder-media-manager-actions">
            <button
              type="button"
              className="builder-secondary-button"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={15} /> Upload
            </button>
            <button
              type="button"
              className="builder-secondary-button"
              onClick={() => void pasteImageFromClipboard()}
              disabled={uploading}
              title="Paste an image copied to your clipboard"
            >
              <Clipboard size={15} /> Paste image
            </button>
            <button
              type="button"
              className="builder-secondary-button"
              onClick={refresh}
              disabled={loading}
            >
              <RefreshCw size={15} /> Refresh
            </button>
            <div
              className="builder-media-window-controls"
              aria-label="Media manager size"
            >
              <button
                type="button"
                className={`is-compact ${sizeMode === "compact" ? "is-active" : ""}`}
                onClick={() => updateSizeMode("compact")}
                title="Compact"
                aria-label="Compact media manager"
              >
                <Minimize2 size={11} />
              </button>
              <button
                type="button"
                className={`is-comfortable ${sizeMode === "comfortable" ? "is-active" : ""}`}
                onClick={() => updateSizeMode("comfortable")}
                title="Comfortable"
                aria-label="Comfortable media manager"
              >
                <PanelTop size={11} />
              </button>
              <button
                type="button"
                className={`is-fullscreen ${sizeMode === "fullscreen" ? "is-active" : ""}`}
                onClick={() => updateSizeMode("fullscreen")}
                title="Fullscreen"
                aria-label="Fullscreen media manager"
              >
                <Maximize2 size={11} />
              </button>
            </div>
            <button type="button" onClick={onClose} aria-label="Close media manager">
              <X size={16} />
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            onChange={(event) => void handleFiles(event.target.files ?? [])}
          />
          <input
            ref={replaceInputRef}
            type="file"
            hidden
            onChange={(event) => void handleFiles(event.target.files ?? [])}
          />
        </header>

        <div className="builder-media-manager-search">
          <label>
            <Search size={15} />
            <input
              value={search}
              placeholder="Search by filename, title, alt text..."
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <div className="builder-media-manager-filters" role="tablist">
            {filters.map((option) => {
              const Icon = option.icon;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={filter === option.value ? "is-active" : ""}
                  onClick={() => setFilter(option.value)}
                >
                  <Icon size={14} />
                  {option.label}
                </button>
              );
            })}
          </div>
          <div
            className="builder-media-grid-controls"
            aria-label="Media grid density"
          >
            <button
              type="button"
              className={gridDensity === "large" ? "is-active" : ""}
              onClick={() => updateGridDensity("large")}
              title={gridDensityLabels.large}
              aria-label={gridDensityLabels.large}
            >
              <Grid2X2 size={14} />
            </button>
            <button
              type="button"
              className={gridDensity === "medium" ? "is-active" : ""}
              onClick={() => updateGridDensity("medium")}
              title={gridDensityLabels.medium}
              aria-label={gridDensityLabels.medium}
            >
              <Grid3X3 size={14} />
            </button>
            <button
              type="button"
              className={gridDensity === "compact" ? "is-active" : ""}
              onClick={() => updateGridDensity("compact")}
              title={gridDensityLabels.compact}
              aria-label={gridDensityLabels.compact}
            >
              <Rows3 size={14} />
            </button>
          </div>
        </div>

        <div className="builder-media-upload-progress" aria-hidden={!uploading}>
          <span style={{ width: uploading ? `${uploadProgress}%` : "0%" }} />
        </div>

        <main className="builder-media-manager-body">
          <section
            className={`builder-media-manager-canvas ${dragging ? "is-dragging" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void handleFiles(event.dataTransfer.files);
            }}
          >
            <div
              ref={pasteTargetRef}
              className="builder-media-drop-hint"
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-label="Paste image from clipboard"
            >
              <Clipboard size={16} />
              Drop files here, upload, or paste an image with Ctrl+V / Command+V.
            </div>
            {pasteError && <div className="builder-media-error" role="status">{pasteError}</div>}
            <div
              ref={gridRef}
              className={`builder-media-manager-grid is-${gridDensity}`}
              tabIndex={0}
              onKeyDown={handleGridKeyDown}
              onScroll={(event) => {
                const target = event.currentTarget;
                const distance =
                  target.scrollHeight - target.scrollTop - target.clientHeight;
                if (distance < 260) loadMore();
              }}
            >
              {loading && visibleItems.length === 0
                ? Array.from({ length: 16 }).map((_, index) => (
                    <div
                      key={index}
                      className="builder-media-skeleton"
                      aria-hidden="true"
                    />
                  ))
                : visibleItems.map((item) => {
                    const selected = selectedIds.has(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={selected ? "is-selected" : ""}
                        onClick={(event) =>
                          handlePick(
                            item,
                            event.shiftKey || event.metaKey || event.ctrlKey,
                          )
                        }
                        onDoubleClick={() => {
                          onSelect(item);
                          onClose();
                        }}
                      >
                        <span className="builder-media-manager-thumb">
                          {isImage(item) && item.thumbnailUrl ? (
                            <Image
                              src={item.thumbnailUrl}
                              alt={item.altText || item.title}
                              width={260}
                              height={200}
                              unoptimized
                              loading="lazy"
                            />
                          ) : item.mimeType?.startsWith("video/") ? (
                            <Video size={24} />
                          ) : (
                            <FileText size={24} />
                          )}
                        </span>
                        <span>{item.title || item.filename}</span>
                      </button>
                    );
                  })}
              {loadingMore ? (
                <div className="builder-media-loading-more">
                  <Loader2 size={16} /> Loading more...
                </div>
              ) : null}
            </div>
            <div className="builder-media-load-more-row">
              {hasNextPage ? (
                <button
                  type="button"
                  className="builder-secondary-button"
                  onClick={loadMore}
                  disabled={loading || loadingMore}
                >
                  {loadingMore ? (
                    <>
                      <Loader2 size={15} /> Loading more...
                    </>
                  ) : (
                    "Load more media"
                  )}
                </button>
              ) : visibleItems.length > 0 ? (
                <span>End of loaded media for this view.</span>
              ) : null}
            </div>
            {!loading && visibleItems.length === 0 ? (
              <div className="builder-media-empty">
                <ImageIcon size={24} />
                <strong>No media found</strong>
                <span>Try another search, filter, or upload a file.</span>
              </div>
            ) : null}
            {error ? (
              <div className="builder-media-error">
                <span>{error}</span>
                <button type="button" onClick={refresh}>
                  Retry
                </button>
              </div>
            ) : null}
          </section>

          <aside className="builder-media-manager-details">
            {selectedItem ? (
              <>
                <div className="builder-media-detail-preview">
                  {isImage(selectedItem) ? (
                    <Image
                      src={selectedItem.sourceUrl}
                      alt={selectedItem.altText || selectedItem.title}
                      width={420}
                      height={320}
                      unoptimized
                    />
                  ) : (
                    <FileText size={36} />
                  )}
                </div>
                <div className="builder-media-detail-meta">
                  <strong>{selectedItem.filename || selectedItem.title}</strong>
                  <span>{selectedItem.mimeType || "Unknown type"}</span>
                  <span>Uploaded {formatDate(selectedItem.date)}</span>
                  <span>
                    {selectedItem.width && selectedItem.height
                      ? `${selectedItem.width} x ${selectedItem.height}px`
                      : "Dimensions unknown"}
                  </span>
                  <span>{formatBytes(selectedItem.fileSize)}</span>
                </div>
                <label className="builder-field">
                  <span>Alt Text</span>
                  <input
                    value={selectedItem.altText ?? ""}
                    onChange={(event) =>
                      setSelectedItem({
                        ...selectedItem,
                        altText: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="builder-field">
                  <span>Caption</span>
                  <textarea
                    value={selectedItem.caption ?? ""}
                    onChange={(event) =>
                      setSelectedItem({
                        ...selectedItem,
                        caption: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="builder-field">
                  <span>Description</span>
                  <textarea
                    value={selectedItem.description ?? ""}
                    onChange={(event) =>
                      setSelectedItem({
                        ...selectedItem,
                        description: event.target.value,
                      })
                    }
                  />
                </label>
                <div className="builder-media-detail-actions">
                  <button
                    type="button"
                    className="builder-secondary-button"
                    onClick={() => void navigator.clipboard.writeText(selectedItem.sourceUrl)}
                  >
                    <Copy size={14} /> Copy URL
                  </button>
                  <button
                    type="button"
                    className="builder-secondary-button"
                    onClick={() => replaceInputRef.current?.click()}
                  >
                    <Upload size={14} /> Replace file
                  </button>
                  <button
                    type="button"
                    className="builder-secondary-button"
                    onClick={saveDetails}
                  >
                    Save details
                  </button>
                  <button
                    type="button"
                    className="builder-danger-button"
                    onClick={() => void deleteMedia(selectedItem.id)}
                  >
                    <Trash2 size={14} /> Delete
                  </button>
                </div>
              </>
            ) : (
              <div className="builder-media-empty">
                <ImageIcon size={22} />
                <strong>Select a media item</strong>
                <span>Details and actions appear here.</span>
              </div>
            )}
          </aside>
        </main>

        <footer className="builder-media-manager-footer">
          <span>
            {selectedIds.size
              ? `${selectedIds.size} selected`
              : hasNextPage
                ? `${visibleItems.length} loaded · more available`
                : `${visibleItems.length} loaded of ${totalItems}`}
          </span>
          <div>
            <button
              type="button"
              className="builder-secondary-button"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="builder-primary-button"
              onClick={handleSelect}
              disabled={!selectedItem}
            >
              Select
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
