import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { getRuntimeDataDir, getSeedDataDir } from "@/lib/runtimeDataDir";
import { getBuilderMediaDirectory } from "@/lib/builderMediaStorage.server";
import {
  createStarterWebsiteData,
  type StarterWebsiteId,
} from "@/lib/starterWebsites";

const SEED_DATA_DIR = getSeedDataDir();

const BUILDER_FILES = [
  "builder-layouts.json",
  "builder-pages.json",
  "builder-shell.json",
] as const;
const BUILDER_TEMPLATES_FILE = "builder-templates.json";
const BUILDER_ROUTING_FILE = "builder-routing.json";
const BUILDER_THEME_SETTINGS_FILE = "builder-theme-settings.json";

type BuilderFileName = (typeof BUILDER_FILES)[number];
type RuntimeBuilderFileName = BuilderFileName | typeof BUILDER_TEMPLATES_FILE | typeof BUILDER_ROUTING_FILE | typeof BUILDER_THEME_SETTINGS_FILE;
const WEBSITE_BUILDER_BUNDLE_FILES: readonly RuntimeBuilderFileName[] = [
  ...BUILDER_FILES,
  BUILDER_THEME_SETTINGS_FILE,
  BUILDER_ROUTING_FILE,
  BUILDER_TEMPLATES_FILE,
];
type BuilderFileState = "missing" | "empty" | "non-empty" | "invalid";
let rootBuilderDataEnsurePromise: Promise<void> | null = null;
// Builder files are initialized once per process. Re-checking the filesystem
// for all three files on every storefront navigation adds avoidable latency
// (especially on the first request after a cold dev/server start).
const websiteBuilderDataEnsurePromises = new Map<string, Promise<void>>();

function assertSafeWebsiteId(websiteId: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(websiteId)) {
    throw new Error("Invalid website id.");
  }
}

export function getWebsiteBuilderDir(websiteId: string) {
  assertSafeWebsiteId(websiteId);
  return path.join(getRuntimeDataDir(), "websites", websiteId);
}

export function getWebsiteBuilderFilePath(
  websiteId: string,
  fileName: RuntimeBuilderFileName,
) {
  return path.join(getWebsiteBuilderDir(websiteId), fileName);
}

function getRuntimeBuilderFilePath(fileName: RuntimeBuilderFileName) {
  return path.join(getRuntimeDataDir(), fileName);
}

function getSeedBuilderFilePath(fileName: BuilderFileName) {
  return path.join(SEED_DATA_DIR, fileName);
}

export function getBuilderLayoutStorePath(websiteId?: string) {
  return websiteId
    ? getWebsiteBuilderFilePath(websiteId, "builder-layouts.json")
    : getRuntimeBuilderFilePath("builder-layouts.json");
}

export function getBuilderPagesPath(websiteId?: string) {
  return websiteId
    ? getWebsiteBuilderFilePath(websiteId, "builder-pages.json")
    : getRuntimeBuilderFilePath("builder-pages.json");
}

export function getBuilderShellPath(websiteId?: string) {
  return websiteId
    ? getWebsiteBuilderFilePath(websiteId, "builder-shell.json")
    : getRuntimeBuilderFilePath("builder-shell.json");
}

export function getBuilderThemeSettingsPath(websiteId?: string) {
  return websiteId
    ? path.join(getWebsiteBuilderDir(websiteId), BUILDER_THEME_SETTINGS_FILE)
    : getRuntimeBuilderFilePath(BUILDER_THEME_SETTINGS_FILE);
}

export function getBuilderTemplatesPath(websiteId?: string) {
  return websiteId
    ? path.join(getWebsiteBuilderDir(websiteId), BUILDER_TEMPLATES_FILE)
    : getRuntimeBuilderFilePath(BUILDER_TEMPLATES_FILE);
}

export function getBuilderRoutingPath(websiteId?: string) {
  return websiteId
    ? path.join(getWebsiteBuilderDir(websiteId), BUILDER_ROUTING_FILE)
    : getRuntimeBuilderFilePath(BUILDER_ROUTING_FILE);
}

async function fileExists(filePath: string) {
  try {
    await readFile(filePath, "utf8");
    return true;
  } catch {
    return false;
  }
}

function getBackupTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function getBuilderFileState(
  filePath: string,
  fileName: BuilderFileName,
): Promise<BuilderFileState> {
  try {
    const raw = await readFile(filePath, "utf8");
    if (!raw.trim()) return "empty";

    const parsed = JSON.parse(raw);
    if (fileName === "builder-pages.json") {
      return Array.isArray(parsed) && parsed.length > 0 ? "non-empty" : "empty";
    }

    return parsed && typeof parsed === "object" && Object.keys(parsed).length > 0
      ? "non-empty"
      : "empty";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    return "invalid";
  }
}

async function isUsableSeedFile(filePath: string, fileName: BuilderFileName) {
  const state = await getBuilderFileState(filePath, fileName);
  if (fileName === "builder-pages.json") {
    return state === "non-empty" || state === "empty";
  }
  return state === "non-empty";
}

async function getRootBuilderSeedSource(
  target: string,
  fileName: BuilderFileName,
) {
  const candidates = [
    getSeedBuilderFilePath(fileName),
    path.join(SEED_DATA_DIR, `${fileName} backup.json`),
  ];

  for (const candidate of candidates) {
    if (path.resolve(candidate) === path.resolve(target)) continue;
    if (await isUsableSeedFile(candidate, fileName)) return candidate;
  }

  return null;
}

export async function backupRootBuilderFileBeforeWrite(fileName: BuilderFileName) {
  const target = getRuntimeBuilderFilePath(fileName);
  const state = await getBuilderFileState(target, fileName);
  if (state === "missing") return;

  const category = fileName.replace(/\.json$/, "");
  const { backupDataFile } = await import("@/lib/dataBackup");
  await backupDataFile(target, category);
  console.info("[webpages-data] backup root builder file", {
    fileName,
    source: target,
    category,
    state,
  });
}

async function seedRootBuilderFile(fileName: BuilderFileName) {
  const target = getRuntimeBuilderFilePath(fileName);
  const state = await getBuilderFileState(target, fileName);
  if (state === "non-empty") return;

  const source = await getRootBuilderSeedSource(target, fileName);
  if (!source) {
    console.warn("[webpages-data] no root builder seed source found", {
      fileName,
      target,
      state,
      seedDir: SEED_DATA_DIR,
    });
    return;
  }

  await mkdir(path.dirname(target), { recursive: true });
  if (state !== "missing") {
    await backupRootBuilderFileBeforeWrite(fileName);
  }
  await copyFile(source, target);
  console.info("[webpages-data] seed root builder file", {
    fileName,
    source,
    target,
    previousState: state,
  });
}

export async function ensureRootBuilderData() {
  rootBuilderDataEnsurePromise ??= Promise.all(
    BUILDER_FILES.map((fileName) => seedRootBuilderFile(fileName)),
  ).then(() => undefined);

  await rootBuilderDataEnsurePromise;
  rootBuilderDataEnsurePromise = null;
}

async function seedBuilderFile(websiteId: string, fileName: BuilderFileName) {
  const target = getWebsiteBuilderFilePath(websiteId, fileName);
  if (await fileExists(target)) return;

  const source = getSeedBuilderFilePath(fileName);
  console.info("[webpages-data] seed website builder file", {
    websiteId,
    fileName,
    source,
    target,
  });
  try {
    await copyFile(source, target);
  } catch {
    await writeFile(
      target,
      fileName === "builder-pages.json" ? "[]\n" : "{}\n",
      "utf8",
    );
  }
}

export async function ensureWebsiteBuilderData(websiteId: string) {
  const existing = websiteBuilderDataEnsurePromises.get(websiteId);
  if (existing) {
    await existing;
    return;
  }
  const dir = getWebsiteBuilderDir(websiteId);
  const pending = (async () => {
    await mkdir(dir, { recursive: true });
    await Promise.all(
    BUILDER_FILES.map((fileName) => seedBuilderFile(websiteId, fileName)),
    );
  })();
  websiteBuilderDataEnsurePromises.set(websiteId, pending);
  try {
    await pending;
  } catch (error) {
    websiteBuilderDataEnsurePromises.delete(websiteId);
    throw error;
  }
}

/**
 * Clone the current scoped Builder bundle into a new website scope.
 * Optional files are copied only when they exist on the source. Backups and
 * operational website data intentionally remain outside this bundle.
 */
export async function cloneWebsiteBuilderData(input: {
  sourceWebsiteId: string;
  destinationWebsiteId: string;
}) {
  if (input.sourceWebsiteId === input.destinationWebsiteId) {
    throw new Error("A website cannot be cloned into itself.");
  }

  await ensureWebsiteBuilderData(input.sourceWebsiteId);
  const sourceDir = getWebsiteBuilderDir(input.sourceWebsiteId);
  const destinationDir = getWebsiteBuilderDir(input.destinationWebsiteId);
  await mkdir(destinationDir, { recursive: true });

  const destinationHasData = await Promise.all(
    WEBSITE_BUILDER_BUNDLE_FILES.map((fileName) =>
      fileExists(getWebsiteBuilderFilePath(input.destinationWebsiteId, fileName)),
    ),
  );
  if (destinationHasData.some(Boolean)) {
    throw new Error("Website Builder data already exists and was not replaced.");
  }

  await Promise.all(
    WEBSITE_BUILDER_BUNDLE_FILES.map(async (fileName) => {
      const sourcePath = path.join(sourceDir, fileName);
      if (await fileExists(sourcePath)) {
        await copyFile(sourcePath, getWebsiteBuilderFilePath(input.destinationWebsiteId, fileName));
      }
    }),
  );

  // A Global Starter may use images uploaded to its Builder media library.
  // Copy those files with the Builder bundle so the new site owns its media
  // references and does not need the starter website or WordPress.
  const sourceMediaDir = getBuilderMediaDirectory(input.sourceWebsiteId);
  const destinationMediaDir = getBuilderMediaDirectory(input.destinationWebsiteId);
  try {
    const mediaFiles = await readdir(sourceMediaDir, { withFileTypes: true });
    const ownedMedia = mediaFiles.filter((entry) => entry.isFile());
    if (ownedMedia.length) {
      await mkdir(destinationMediaDir, { recursive: true });
      await Promise.all(ownedMedia.map((entry) =>
        copyFile(path.join(sourceMediaDir, entry.name), path.join(destinationMediaDir, entry.name)),
      ));

      const sourcePrefix = `/uploads/builder/${input.sourceWebsiteId}/`;
      const destinationPrefix = `/uploads/builder/${input.destinationWebsiteId}/`;
      await Promise.all(WEBSITE_BUILDER_BUNDLE_FILES.map(async (fileName) => {
        const filePath = getWebsiteBuilderFilePath(input.destinationWebsiteId, fileName);
        if (!(await fileExists(filePath))) return;
        const contents = await readFile(filePath, "utf8");
        if (contents.includes(sourcePrefix)) {
          await writeFile(filePath, contents.replaceAll(sourcePrefix, destinationPrefix), "utf8");
        }
      }));
    }
  } catch (error) {
    await rm(destinationMediaDir, { recursive: true, force: true }).catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function initializeWebsiteBuilderData(input: {
  websiteId: string;
  websiteName: string;
  starterId?: StarterWebsiteId;
}) {
  const dir = getWebsiteBuilderDir(input.websiteId);
  await mkdir(dir, { recursive: true });

  const targets = BUILDER_FILES.map((fileName) =>
    getWebsiteBuilderFilePath(input.websiteId, fileName),
  );
  const existing = await Promise.all(targets.map(fileExists));
  if (existing.some(Boolean)) {
    throw new Error("Website Builder data already exists and was not replaced.");
  }

  const starter = createStarterWebsiteData({
    starterId: input.starterId,
    websiteName: input.websiteName,
  });
  const files: Record<BuilderFileName, unknown> = {
    "builder-layouts.json": starter.layouts,
    "builder-pages.json": starter.pages,
    "builder-shell.json": starter.shell,
  };

  await Promise.all(
    BUILDER_FILES.map((fileName) =>
      writeFile(
        getWebsiteBuilderFilePath(input.websiteId, fileName),
        `${JSON.stringify(files[fileName], null, 2)}\n`,
        "utf8",
      ),
    ),
  );
  if (starter.routing) {
    await writeFile(
      path.join(dir, BUILDER_ROUTING_FILE),
      `${JSON.stringify(starter.routing, null, 2)}\n`,
      "utf8",
    );
  }
}
