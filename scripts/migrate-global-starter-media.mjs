import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const repoDataDir = path.join(process.cwd(), "data");
const dataDir = process.env.WEBPAGES_DATA_DIR
  ? path.resolve(process.cwd(), process.env.WEBPAGES_DATA_DIR)
  : repoDataDir;
const publicMediaRoot = path.join(process.cwd(), "public", "uploads", "builder");
const apply = process.argv.includes("--apply");
const bundleFiles = [
  "builder-layouts.json",
  "builder-pages.json",
  "builder-shell.json",
  "builder-templates.json",
  "builder-routing.json",
  "builder-theme-settings.json",
];
const uploadReference = /((?:https?:)?\/\/[^\s"'<>\\]*?\/wp-content\/uploads\/[^\s"'<>\\)\]},;]+|\/?wp-content\/uploads\/[^\s"'<>\\)\]},;]+)/gi;
const migrationStamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupRoot = path.join(dataDir, "backups", "global-starter-media", migrationStamp);
const maxImageBytes = 40 * 1024 * 1024;
const maxVideoBytes = 180 * 1024 * 1024;
const assetCopyPromises = new Map();

function log(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function safeFilename(value) {
  return value.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-100) || "asset";
}

function sourceBase(website) {
  const value = website?.cmsConnection?.siteUrl;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function isPlatformAssetUrl(value) {
  return /^https:\/\/(?:[a-z0-9-]+\.)*webpages\.am$/i.test(new URL(value).origin);
}

function resolveAssetUrl(reference, base) {
  try {
    const url = new URL(reference, base ?? "https://webpages.am");
    if (url.protocol !== "https:" || !isPlatformAssetUrl(url.toString())) return null;
    if (!url.pathname.toLowerCase().includes("/wp-content/uploads/")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function fallbackAssetUrl(original, base) {
  if (!base) return null;
  const target = new URL(original);
  const source = new URL(base);
  if (target.origin === source.origin) return null;
  target.host = source.host;
  target.protocol = source.protocol;
  return target.toString();
}

async function fetchAllowedAsset(url) {
  let current = url;
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    if (!isPlatformAssetUrl(current)) throw new Error("Asset redirect left the WebPages media hosts.");
    const response = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
      headers: { Accept: "image/*,video/*,application/octet-stream;q=0.8,*/*;q=0.1" },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) throw new Error(`Redirect ${response.status} had no location.`);
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(new Error(`Media returned HTTP ${response.status}.`), { status: response.status });
    }
    const pathname = new URL(current).pathname;
    const extension = path.extname(pathname).toLowerCase();
    const maxBytes = [".mp4", ".webm", ".mov", ".m4v"].includes(extension) ? maxVideoBytes : maxImageBytes;
    const contentLength = Number(response.headers.get("content-length"));
    if (contentLength > maxBytes) {
      await response.body?.cancel();
      throw new Error(`Media exceeded the ${Math.round(maxBytes / 1024 / 1024)}MB migration limit.`);
    }
    if (!response.body) throw new Error("Media response had no body.");

    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Media exceeded the ${Math.round(maxBytes / 1024 / 1024)}MB migration limit.`);
      }
      chunks.push(Buffer.from(value));
    }
    return { bytes: Buffer.concat(chunks), effectiveUrl: current };
  }
  throw new Error("Media exceeded the redirect limit.");
}

async function saveAsset(reference, sourceWebsiteId, base, dryRun, scopeOverride) {
  const scope = scopeOverride ?? sourceWebsiteId;
  const cacheKey = `${scope}:${base ?? ""}:${reference}`;
  if (assetCopyPromises.has(cacheKey)) return assetCopyPromises.get(cacheKey);
  const promise = saveAssetOnce(reference, sourceWebsiteId, base, dryRun, scope);
  assetCopyPromises.set(cacheKey, promise);
  return promise;
}

async function saveAssetOnce(reference, sourceWebsiteId, base, dryRun, scope) {
  const original = resolveAssetUrl(reference, base);
  if (!original) return { status: "ignored", reference };
  const candidates = [original];
  const fallback = fallbackAssetUrl(original, base);
  if (fallback && fallback !== original) candidates.push(fallback);
  let downloaded;
  let effectiveUrl = original;
  let lastError;
  for (const candidate of candidates) {
    try {
      downloaded = await fetchAllowedAsset(candidate);
      effectiveUrl = downloaded.effectiveUrl;
      break;
    } catch (error) {
      lastError = error;
      if (error?.status !== 404) break;
    }
  }
  if (!downloaded) {
    return { status: "failed", reference, message: lastError?.message ?? "Could not download media." };
  }

  const parsed = new URL(effectiveUrl);
  const originalFilename = safeFilename(decodeURIComponent(path.basename(parsed.pathname)));
  const digest = createHash("sha256").update(effectiveUrl).digest("hex").slice(0, 20);
  const filename = `wp-${digest}-${originalFilename}`;
  const destinationDir = path.join(publicMediaRoot, scope);
  const destinationPath = path.join(destinationDir, filename);
  if (!dryRun) {
    await mkdir(destinationDir, { recursive: true });
    let alreadyPresent = false;
    try {
      const existing = await stat(destinationPath);
      alreadyPresent = existing.size === downloaded.bytes.length;
    } catch {}
    if (!alreadyPresent) {
      const temporary = `${destinationPath}.${randomUUID()}.tmp`;
      await writeFile(temporary, downloaded.bytes, { flag: "wx" });
      await rename(temporary, destinationPath);
    }
  }
  return {
    status: "copied",
    original,
    url: `/uploads/builder/${scope}/${filename}`,
    bytes: downloaded.bytes.length,
    usedSourceFallback: effectiveUrl !== original,
  };
}

async function processDocument({ filePath, sourceWebsiteId, base, dryRun, backupPath }) {
  const raw = await readFile(filePath, "utf8");
  const references = [...raw.matchAll(uploadReference)].map((match) => match[0]);
  const uniqueReferences = [...new Set(references)];
  if (!uniqueReferences.length) return { filePath, references: 0, copied: 0, failed: [] };

  const results = new Map();
  let cursor = 0;
  async function worker() {
    while (true) {
      const index = cursor++;
      if (index >= uniqueReferences.length) return;
      const reference = uniqueReferences[index];
      results.set(reference, await saveAsset(reference, sourceWebsiteId, base, dryRun));
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));

  let next = raw;
  for (const [reference, result] of results) {
    if (result.status === "copied") next = next.replaceAll(reference, result.url);
  }
  const failed = [...results.values()].filter((item) => item.status === "failed");
  if (!dryRun && next !== raw) {
    await mkdir(path.dirname(backupPath), { recursive: true });
    await copyFile(filePath, backupPath);
    const temporary = `${filePath}.${randomUUID()}.tmp`;
    await writeFile(temporary, next, "utf8");
    await rename(temporary, filePath);
  }
  return {
    filePath,
    references: uniqueReferences.length,
    copied: [...results.values()].filter((item) => item.status === "copied").length,
    fallbackCopies: [...results.values()].filter((item) => item.status === "copied" && item.usedSourceFallback).length,
    failed,
  };
}

async function main() {
  const starters = JSON.parse(await readFile(path.join(dataDir, "global-starters.json"), "utf8"));
  const websites = JSON.parse(await readFile(path.join(dataDir, "websites.json"), "utf8"));
  const enabledStarters = starters.filter((starter) => starter.enabled);
  const summaries = [];
  for (const starter of enabledStarters) {
    const website = websites.find((item) => item.id === starter.sourceWebsiteId);
    const base = sourceBase(website);
    if (!website || !base) {
      summaries.push({ starter: starter.title, status: "skipped", reason: "Source website or HTTPS WordPress URL is missing." });
      continue;
    }
    const sourceDir = path.join(dataDir, "websites", starter.sourceWebsiteId);
    const files = [];
    for (const filename of bundleFiles) {
      const filePath = path.join(sourceDir, filename);
      try { await stat(filePath); files.push(filename); } catch {}
    }
    const results = [];
    for (const filename of files) {
      results.push(await processDocument({
        filePath: path.join(sourceDir, filename),
        sourceWebsiteId: starter.sourceWebsiteId,
        base,
        dryRun: !apply,
        backupPath: path.join(backupRoot, starter.sourceWebsiteId, filename),
      }));
    }
    summaries.push({
      starter: starter.title,
      sourceWebsiteId: starter.sourceWebsiteId,
      sourceFiles: files.length,
      references: results.reduce((total, result) => total + result.references, 0),
      copied: results.reduce((total, result) => total + result.copied, 0),
      fallbackCopies: results.reduce((total, result) => total + (result.fallbackCopies ?? 0), 0),
      failed: results.flatMap((result) => result.failed ?? []),
    });
  }

  const catalogResults = [];
  for (const starter of enabledStarters) {
    const website = websites.find((item) => item.id === starter.sourceWebsiteId);
    const base = sourceBase(website);
    for (const field of ["previewImageUrl", "hoverImageUrl", "hoverVideoUrl"]) {
      const value = starter[field];
      if (typeof value !== "string" || !value.includes("wp-content/uploads")) continue;
      const result = await saveAsset(value, starter.sourceWebsiteId, base, !apply, "root");
      if (result.status === "copied") starter[field] = result.url;
      else catalogResults.push({ starter: starter.title, field, result });
    }
  }
  if (apply && JSON.stringify(starters) !== await readFile(path.join(dataDir, "global-starters.json"), "utf8").then((value) => JSON.stringify(JSON.parse(value)))) {
    const catalogPath = path.join(dataDir, "global-starters.json");
    await mkdir(backupRoot, { recursive: true });
    await copyFile(catalogPath, path.join(backupRoot, "global-starters.json"));
    const temporary = `${catalogPath}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(starters, null, 2)}\n`, "utf8");
    await rename(temporary, catalogPath);
  }

  log({ mode: apply ? "applied" : "dry-run", dataDir, backupRoot: apply ? backupRoot : undefined, summaries, catalogFailures: catalogResults });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
