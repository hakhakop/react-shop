import path from "node:path";

export function getBuilderMediaScopeKey(websiteId?: string | null) {
  if (!websiteId) return "root";
  if (!/^[a-zA-Z0-9_-]+$/.test(websiteId)) throw new Error("Invalid website id.");
  return websiteId;
}

export function getBuilderMediaDirectory(websiteId?: string | null) {
  return path.join(process.cwd(), "public", "uploads", "builder", getBuilderMediaScopeKey(websiteId));
}

export function getBuilderMediaUrl(websiteId: string | undefined, filename: string) {
  return `/uploads/builder/${getBuilderMediaScopeKey(websiteId)}/${encodeURIComponent(filename)}`;
}
