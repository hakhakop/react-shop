import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";

import type { WordPressMediaItem } from "@/components/dashboard/builderTypes";
import { getAuthorizedWebsiteBuilderScope } from "@/lib/websiteBuilderAccess";
import { getRuntimeDataDir } from "@/lib/runtimeDataDir";
import { getBuilderMediaDirectory, getBuilderMediaUrl } from "@/lib/builderMediaStorage.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_UPLOAD_SIZE = 6 * 1024 * 1024;
const metadataFile = () => path.join(getRuntimeDataDir(), "builder-media.json");
const allowedTypes = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
  ["image/svg+xml", "svg"],
  ["video/mp4", "mp4"],
  ["video/webm", "webm"],
  ["application/pdf", "pdf"],
  ["text/plain", "txt"],
  ["application/msword", "doc"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
]);
const mimeTypesByExtension = new Map(Array.from(allowedTypes, ([mime, extension]) => [extension, mime]));

type MediaMetadata = Record<string, Pick<WordPressMediaItem, "title" | "altText" | "caption" | "description">>;

function itemId(filename: string) {
  return Number.parseInt(createHash("sha256").update(filename).digest("hex").slice(0, 12), 16);
}

async function readMetadata(): Promise<MediaMetadata> {
  try {
    const parsed = JSON.parse(await readFile(metadataFile(), "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as MediaMetadata
      : {};
  } catch {
    return {};
  }
}

async function writeMetadata(value: MediaMetadata) {
  const filename = metadataFile();
  await mkdir(path.dirname(filename), { recursive: true });
  await writeFile(filename, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function listMedia(websiteId?: string) {
  const directory = getBuilderMediaDirectory(websiteId);
  await mkdir(directory, { recursive: true });
  const metadata = await readMetadata();
  const files = await readdir(directory, { withFileTypes: true });
  const supportedExtensions = new Set(allowedTypes.values());
  const items = await Promise.all(files.filter((entry) =>
    entry.isFile() && supportedExtensions.has(entry.name.split(".").pop()?.toLowerCase() ?? ""),
  ).map(async (entry) => {
    const details = await stat(path.join(directory, entry.name));
    const extension = entry.name.split(".").pop()?.toLowerCase() ?? "";
    const mimeType = mimeTypesByExtension.get(extension) ?? "application/octet-stream";
    const saved = metadata[entry.name];
    const url = getBuilderMediaUrl(websiteId, entry.name);
    return {
      id: itemId(entry.name),
      title: saved?.title || entry.name,
      altText: saved?.altText || "",
      caption: saved?.caption || "",
      description: saved?.description || "",
      mimeType,
      sourceUrl: url,
      thumbnailUrl: url,
      date: details.mtime.toISOString(),
      filename: entry.name,
      fileSize: details.size,
    } satisfies WordPressMediaItem;
  }));
  return items.sort((left, right) => (right.date ?? "").localeCompare(left.date ?? ""));
}

function filterMedia(items: WordPressMediaItem[], filter: string) {
  if (filter === "image") return items.filter((item) => item.mimeType?.startsWith("image/"));
  if (filter === "documents") return items.filter((item) => !item.mimeType?.startsWith("image/") && !item.mimeType?.startsWith("video/"));
  if (filter === "videos") return items.filter((item) => item.mimeType?.startsWith("video/"));
  return items;
}

async function authorize(request: NextRequest) {
  const access = await getAuthorizedWebsiteBuilderScope(request);
  return "error" in access ? { error: access.error } : { websiteId: access.scope.websiteId };
}

export async function GET(request: NextRequest) {
  const access = await authorize(request);
  if ("error" in access) return access.error;

  const params = request.nextUrl.searchParams;
  const perPage = Math.min(100, Math.max(1, Number(params.get("perPage")) || 40));
  const page = Math.max(1, Number(params.get("page")) || 1);
  const search = (params.get("search") ?? "").trim().toLowerCase();
  const filtered = filterMedia(await listMedia(access.websiteId), params.get("type") ?? "image").filter((item) =>
    !search || [item.title, item.altText, item.filename, item.caption, item.description]
      .some((value) => value?.toLowerCase().includes(search)),
  );
  const start = (page - 1) * perPage;
  const media = filtered.slice(start, start + perPage);
  return NextResponse.json({
    media,
    total: filtered.length,
    totalPages: Math.max(1, Math.ceil(filtered.length / perPage)),
    hasNextPage: start + perPage < filtered.length,
    page,
  });
}

export async function POST(request: NextRequest) {
  const access = await authorize(request);
  if ("error" in access) return access.error;

  const formData = await request.formData();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ message: "Choose an image to upload." }, { status: 400 });
  }
  const extension = allowedTypes.get(file.type);
  if (!extension) {
    return NextResponse.json({ message: "This file type is not supported." }, { status: 415 });
  }
  if (file.size > MAX_UPLOAD_SIZE) {
    return NextResponse.json({ message: "Image must be smaller than 6MB." }, { status: 413 });
  }

  const directory = getBuilderMediaDirectory(access.websiteId);
  await mkdir(directory, { recursive: true });
  const filename = `${randomUUID()}.${extension}`;
  await writeFile(path.join(directory, filename), Buffer.from(await file.arrayBuffer()), { flag: "wx" });
  const [media] = (await listMedia(access.websiteId)).filter((item) => item.filename === filename);
  if (!media) return NextResponse.json({ message: "Uploaded image could not be indexed." }, { status: 500 });
  await updateItemMetadata(filename, { title: file.name });
  return NextResponse.json({ media: { ...media, title: file.name } });
}

async function updateItemMetadata(filename: string, patch: Partial<MediaMetadata[string]>) {
  const metadata = await readMetadata();
  metadata[filename] = { ...metadata[filename], ...patch };
  await writeMetadata(metadata);
}

async function findFilenameById(id: number, websiteId?: string) {
  return (await listMedia(websiteId)).find((item) => item.id === id)?.filename ?? null;
}

export async function PATCH(request: NextRequest) {
  const access = await authorize(request);
  if ("error" in access) return access.error;

  const body = await request.json().catch(() => null) as (Partial<WordPressMediaItem> & { id?: number }) | null;
  if (!body || !Number.isInteger(body.id)) {
    return NextResponse.json({ message: "Missing media id." }, { status: 400 });
  }
  const filename = await findFilenameById(body.id!, access.websiteId);
  if (!filename) return NextResponse.json({ message: "Media was not found." }, { status: 404 });
  const patch = Object.fromEntries(["title", "altText", "caption", "description"]
    .filter((key) => typeof body[key as keyof typeof body] === "string")
    .map((key) => [key, String(body[key as keyof typeof body]).slice(0, 2000)])) as Partial<MediaMetadata[string]>;
  await updateItemMetadata(filename, patch);
  const media = (await listMedia(access.websiteId)).find((item) => item.id === body.id);
  return NextResponse.json({ media });
}

export async function DELETE(request: NextRequest) {
  const access = await authorize(request);
  if ("error" in access) return access.error;

  const id = Number(request.nextUrl.searchParams.get("id"));
  const filename = Number.isInteger(id) ? await findFilenameById(id, access.websiteId) : null;
  if (!filename) return NextResponse.json({ message: "Media was not found." }, { status: 404 });
  await unlink(path.join(getBuilderMediaDirectory(access.websiteId), filename));
  const metadata = await readMetadata();
  delete metadata[filename];
  await writeMetadata(metadata);
  return NextResponse.json({ ok: true });
}
