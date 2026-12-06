import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { loadYamlFile } from "./shared.mjs";
import { site, areaLabel } from "../src/config/site.mjs";

const root = process.cwd();
const host = "127.0.0.1";
const port = Number(process.env.ADMIN_PORT ?? 8787);
const observationsPath = path.join(root, "src", "data", "observations.json");
const overridesDir = path.join(root, "overrides");
const publicDir = path.join(root, "public");
const speciesNotesPath = path.join(root, "data", "species-notes.yml");
const customTagsPath = path.join(root, "data", "custom-tags.yml");

await fs.mkdir(overridesDir, { recursive: true });

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://${host}:${port}`);

    if (request.method === "GET" && url.pathname === "/") {
      return sendHtml(response, adminHtml());
    }

    if (request.method === "GET" && url.pathname === "/api/observations") {
      return sendJson(response, await readObservationRows());
    }

    if (request.method === "GET" && url.pathname === "/api/species-notes") {
      return sendJson(response, await readSpeciesNoteRows());
    }

    if (request.method === "GET" && url.pathname === "/api/custom-tags") {
      return sendJson(response, await readCustomTagGroups());
    }

    if (request.method === "PUT" && url.pathname.startsWith("/api/species-notes/")) {
      const name = decodeURIComponent(url.pathname.replace("/api/species-notes/", ""));
      const body = await readRequestJson(request);
      const saved = await writeSpeciesNote(name, body);
      return sendJson(response, { ok: true, note: saved });
    }

    if (request.method === "GET" && url.pathname.startsWith("/api/overrides/")) {
      const slug = decodeURIComponent(url.pathname.replace("/api/overrides/", ""));
      return sendJson(response, await readOverride(slug));
    }

    if (request.method === "PUT" && url.pathname.startsWith("/api/overrides/")) {
      const slug = decodeURIComponent(url.pathname.replace("/api/overrides/", ""));
      const body = await readRequestJson(request);
      const saved = await writeOverride(slug, body);
      return sendJson(response, { ok: true, override: saved });
    }

    if (request.method === "GET" && url.pathname.startsWith("/images/")) {
      return sendPublicFile(response, url.pathname);
    }

    sendText(response, "Not found", 404);
  } catch (error) {
    console.error(error);
    sendJson(response, { ok: false, error: error.message }, 500);
  }
});

server.listen(port, host, () => {
  console.log(`Admin page: http://${host}:${port}/`);
});

async function readObservationRows() {
  const observations = JSON.parse(await fs.readFile(observationsPath, "utf8"));
  const rows = [];
  for (const observation of observations) {
    rows.push({
      ...observation,
      override: await readOverride(observation.slug)
    });
  }
  return rows;
}

async function readSpeciesNoteRows() {
  const observations = JSON.parse(await fs.readFile(observationsPath, "utf8"));
  const notes = await readSpeciesNotes();
  const counts = new Map();

  for (const observation of observations) {
    const name = observation.japaneseName;
    if (!name) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  const names = [...new Set([...counts.keys(), ...Object.keys(notes)])]
    .sort((a, b) => a.localeCompare(b, "ja"));

  return names.map((name) => {
    const note = normalizeSpeciesNote(notes[name] ?? {});
    return {
      name,
      observationCount: counts.get(name) ?? 0,
      note
    };
  });
}

async function readSpeciesNotes() {
  return await loadYamlFile(speciesNotesPath, {});
}

async function writeSpeciesNote(name, body) {
  const speciesName = normalizeString(name);
  if (!speciesName) throw new Error("Invalid species name");

  const notes = await readSpeciesNotes();
  const note = normalizeSpeciesNote(body);
  notes[speciesName] = note;
  await writeSpeciesNotes(notes);
  return note;
}

async function writeSpeciesNotes(notes) {
  const sortedNotes = {};
  for (const name of Object.keys(notes).sort((a, b) => a.localeCompare(b, "ja"))) {
    sortedNotes[name] = normalizeSpeciesNote(notes[name]);
  }

  const header = [
    "# 種ページに表示する図鑑的な説明です。",
    "# 分からない項目は空欄のままにします。公開ページでは「ー」と表示します。",
    "# status は draft / reviewed / needs_check / no_info のいずれかを使います。",
    "# sources は管理用の参考URLです。公開ページには wikipedia_url のみ表示します。",
    ""
  ].join("\n");

  const yaml = YAML.stringify(sortedNotes, {
    lineWidth: 0,
    nullStr: "",
    sortMapEntries: false
  });
  await fs.writeFile(speciesNotesPath, `${header}${yaml}`);
}

async function readOverride(slug) {
  assertSafeSlug(slug);
  return await loadYamlFile(path.join(overridesDir, `${slug}.yml`), {});
}

async function writeOverride(slug, body) {
  assertSafeSlug(slug);
  const override = normalizeOverride(body);
  const filePath = path.join(overridesDir, `${slug}.yml`);

  if (Object.keys(override).length === 0) {
    await fs.rm(filePath, { force: true });
    return {};
  }

  const yaml = YAML.stringify(override, { lineWidth: 0 });
  await fs.writeFile(filePath, yaml);
  return override;
}

function normalizeOverride(body) {
  const override = {};
  const stringFields = [
    "japanese_name",
    "caption",
    "memo",
    "category",
    "group",
    "family",
    "scientific_name",
    "identification_status"
  ];

  for (const field of stringFields) {
    const value = normalizeString(body[field]);
    if (value !== null) override[field] = value;
  }
  const date = normalizeDate(body.date);
  if (date !== null) override.date = date;
  if (override.identification_status === "未分類") override.identification_status = "未同定";
  if (override.category === "未分類") override.category = "未同定";
  if (override.group === "未分類") override.group = "未同定";

  const tags = Array.isArray(body.tags)
    ? body.tags.map(normalizeString).filter((value) => value !== null)
    : splitTags(body.tags);
  if (tags.length > 0) override.tags = [...new Set(tags)];

  const customTags = Array.isArray(body.customTags)
    ? body.customTags.map(normalizeString).filter((value) => value !== null)
    : splitTags(body.customTags);
  if (customTags.length > 0) override.customTags = [...new Set(customTags)];

  if (body.featured === true) override.featured = true;
  if (body.archived === true) override.archived = true;

  const location = normalizeLocationOverride(body.location);
  if (location !== undefined) override.location = location;

  return override;
}

function normalizeLocationOverride(value) {
  if (value === undefined) return undefined;
  if (value === null || value === false) return null;
  if (typeof value !== "object") return undefined;

  const location = {};
  const stringFields = ["country_code", "country", "region", "municipality", "label"];
  for (const field of stringFields) {
    const normalized = normalizeString(value[field]);
    if (normalized !== null) location[field] = normalized;
  }

  const latitude = normalizeNumber(value.latitude);
  const longitude = normalizeNumber(value.longitude);
  const zoom = normalizeInteger(value.zoom);
  if (latitude !== null) location.latitude = latitude;
  if (longitude !== null) location.longitude = longitude;
  if (zoom !== null) location.zoom = Math.max(1, Math.min(18, zoom));

  return Object.keys(location).length > 0 ? location : undefined;
}

async function readCustomTagGroups() {
  const source = await loadYamlFile(customTagsPath, {});
  if (!Array.isArray(source.groups)) return [];
  return source.groups.map((group) => ({
    id: normalizeString(group.id),
    label: normalizeString(group.label ?? group.id),
    tags: Array.isArray(group.tags)
      ? [...new Set(group.tags.map(normalizeString).filter((value) => value !== null))]
      : []
  })).filter((group) => group.id && group.label && group.tags.length > 0);
}

function normalizeSpeciesNote(body) {
  const note = {};
  const stringFields = [
    "wikipedia_url",
    "summary",
    "season",
    "habitat",
    "features",
    "behavior",
    "similar_species",
    "conservation"
  ];

  for (const field of stringFields) {
    const value = normalizeString(body[field]);
    if (value !== null) note[field] = value;
  }

  const status = normalizeString(body.status);
  if (["draft", "reviewed", "needs_check", "no_info"].includes(status)) {
    note.status = status;
  } else {
    note.status = inferSpeciesNoteStatus(body);
  }

  const sources = normalizeSources(body.sources);
  if (sources.length > 0) note.sources = sources;

  note.ai_generated = body.ai_generated !== false;
  note.reviewed = note.status === "reviewed" || body.reviewed === true;

  return note;
}

function inferSpeciesNoteStatus(body) {
  if (body.reviewed === true) return "reviewed";
  const hasContent = [
    "wikipedia_url",
    "summary",
    "season",
    "habitat",
    "features",
    "behavior",
    "similar_species",
    "conservation"
  ].some((field) => normalizeString(body[field]) !== null);
  return hasContent ? "draft" : "no_info";
}

function normalizeSources(value) {
  const rows = Array.isArray(value) ? value : splitLines(value);
  return rows.map((row) => {
    if (typeof row === "object" && row !== null) {
      const url = normalizeString(row.url);
      if (!url) return null;
      const title = normalizeString(row.title);
      return title ? { title, url } : { url };
    }

    const text = normalizeString(row);
    if (!text) return null;
    const [titlePart, urlPart] = text.includes("|")
      ? text.split("|", 2).map((item) => item.trim())
      : ["", text];
    const url = normalizeString(urlPart);
    if (!url) return null;
    const title = normalizeString(titlePart);
    return title ? { title, url } : { url };
  }).filter(Boolean);
}

function splitLines(value) {
  const text = normalizeString(value);
  if (!text) return [];
  return text.split(/\n+/u).map((item) => item.trim()).filter(Boolean);
}

function normalizeString(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}

function normalizeDate(value) {
  const text = normalizeString(value);
  if (text === null) return null;
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error("Date must be YYYY-MM-DD");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error("Invalid date");
  }
  return text;
}

function normalizeNumber(value) {
  const text = normalizeString(value);
  if (text === null) return null;
  const number = Number(text);
  if (!Number.isFinite(number)) throw new Error("Number field must be numeric");
  return number;
}

function normalizeInteger(value) {
  const number = normalizeNumber(value);
  if (number === null) return null;
  return Math.round(number);
}

function splitTags(value) {
  const text = normalizeString(value);
  if (!text) return [];
  return text.split(/[\n,、]+/u).map((item) => item.trim()).filter(Boolean);
}

function assertSafeSlug(slug) {
  if (!/^[0-9A-Za-z._-]+$/.test(slug)) {
    throw new Error("Invalid slug");
  }
}

async function sendPublicFile(response, pathname) {
  const relativePath = decodeURIComponent(pathname).replace(/^\/+/, "");
  const filePath = path.resolve(publicDir, relativePath);
  if (!filePath.startsWith(`${publicDir}${path.sep}`)) {
    return sendText(response, "Forbidden", 403);
  }

  try {
    const file = await fs.readFile(filePath);
    response.writeHead(200, {
      "Content-Type": contentType(filePath),
      "Cache-Control": "no-store"
    });
    response.end(file);
  } catch (error) {
    if (error.code === "ENOENT") return sendText(response, "Not found", 404);
    throw error;
  }
}

function contentType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".webp") return "image/webp";
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".png") return "image/png";
  if (extension === ".css") return "text/css; charset=utf-8";
  if (extension === ".js") return "text/javascript; charset=utf-8";
  return "application/octet-stream";
}

async function readRequestJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const source = Buffer.concat(chunks).toString("utf8");
  return source ? JSON.parse(source) : {};
}

function sendHtml(response, html) {
  response.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(html);
}

function sendJson(response, value, status = 200) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(value, null, 2));
}

function sendText(response, text, status = 200) {
  response.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(text);
}

function adminHtml() {
  return String.raw`<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${site.shortName} 管理</title>
    <style>
      :root {
        color-scheme: light;
        --ink: #15221d;
        --muted: #647067;
        --line: #d8e0d9;
        --paper: #fbfaf6;
        --panel: #ffffff;
        --accent: #24744f;
        --accent-soft: #e5f2ec;
        --warn: #996600;
      }

      * {
        box-sizing: border-box;
      }

      body {
        margin: 0;
        background: var(--paper);
        color: var(--ink);
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Yu Gothic", sans-serif;
      }

      button,
      input,
      textarea,
      select {
        font: inherit;
      }

      .shell {
        display: grid;
        grid-template-columns: minmax(360px, 1fr) minmax(360px, 460px);
        min-height: 100vh;
      }

      header {
        position: sticky;
        top: 0;
        z-index: 10;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 16px 22px;
        border-bottom: 1px solid var(--line);
        background: rgba(251, 250, 246, 0.94);
        backdrop-filter: blur(10px);
      }

      h1 {
        margin: 0;
        font-size: 18px;
        letter-spacing: 0;
      }

      .toolbar {
        display: grid;
        grid-template-columns: minmax(180px, 1fr) 150px 120px;
        gap: 10px;
        padding: 16px 22px;
        border-bottom: 1px solid var(--line);
      }

      .toolbar input,
      .toolbar select {
        width: 100%;
        border: 1px solid var(--line);
        border-radius: 8px;
        background: #fff;
        padding: 10px 12px;
      }

      .bulkbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
        padding: 12px 22px;
        border-bottom: 1px solid var(--line);
        background: #f4f7f2;
      }

      .bulkbar[hidden] {
        display: none;
      }

      .bulkbar .status {
        margin-left: auto;
      }

      .bulkbar select {
        min-height: 42px;
        max-width: 180px;
        border: 1px solid var(--line);
        border-radius: 8px;
        background: #fff;
        padding: 0 10px;
      }

      .list {
        padding: 18px 22px 28px;
      }

      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
        gap: 14px;
      }

      .card-wrap {
        position: relative;
        display: grid;
      }

      .card {
        display: block;
        width: 100%;
        min-width: 0;
        padding: 0;
        overflow: hidden;
        border: 1px solid var(--line);
        border-radius: 8px;
        background: var(--panel);
        color: inherit;
        text-align: left;
        cursor: pointer;
      }

      .card[aria-current="true"] {
        border-color: var(--accent);
        box-shadow: 0 0 0 3px var(--accent-soft);
      }

      .card.is-featured {
        border: 3px solid #17466f;
        background: #eef7ff;
        box-shadow: 0 0 0 2px rgba(23, 70, 111, 0.14);
      }

      .card.is-featured[aria-current="true"] {
        box-shadow:
          0 0 0 2px rgba(23, 70, 111, 0.28),
          0 0 0 6px var(--accent-soft);
      }

      .card.is-archived {
        border: 3px solid #7b6b53;
        background: #f3efe7;
        opacity: 0.82;
      }

      .card.is-archived[aria-current="true"] {
        box-shadow:
          0 0 0 2px rgba(123, 107, 83, 0.26),
          0 0 0 6px #eee7da;
      }

      .select-check {
        position: absolute;
        top: 8px;
        left: 8px;
        z-index: 2;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 30px;
        height: 30px;
        padding: 0;
        border: 1px solid rgba(21, 34, 29, 0.18);
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.92);
        box-shadow: 0 4px 14px rgba(21, 34, 29, 0.12);
      }

      .select-check input {
        width: 18px;
        height: 18px;
        accent-color: var(--accent);
      }

      .featured-indicator {
        position: absolute;
        top: 8px;
        right: 8px;
        z-index: 2;
        display: inline-flex;
        align-items: center;
        min-height: 26px;
        padding: 3px 8px;
        border: 1px solid #2f6f9f;
        border-radius: 999px;
        background: rgba(232, 246, 255, 0.96);
        color: #17466f;
        box-shadow: 0 4px 14px rgba(21, 34, 29, 0.12);
        font-size: 12px;
        font-weight: 800;
      }

      .archive-indicator {
        position: absolute;
        top: 8px;
        right: 8px;
        z-index: 2;
        display: inline-flex;
        align-items: center;
        min-height: 26px;
        padding: 3px 8px;
        border: 1px solid #7b6b53;
        border-radius: 999px;
        background: rgba(250, 246, 237, 0.96);
        color: #5f503b;
        box-shadow: 0 4px 14px rgba(21, 34, 29, 0.12);
        font-size: 12px;
        font-weight: 800;
      }

      .featured-indicator + .archive-indicator {
        top: 40px;
      }

      .thumb {
        display: block;
        width: 100%;
        aspect-ratio: 1;
        object-fit: cover;
        background: #eef2ee;
      }

      .card-body {
        display: grid;
        gap: 4px;
        padding: 10px;
      }

      .card-title {
        overflow: hidden;
        font-weight: 700;
        white-space: nowrap;
        text-overflow: ellipsis;
      }

      .card-meta {
        color: var(--muted);
        font-size: 12px;
      }

      .badge-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        min-height: 24px;
      }

      .badge {
        display: inline-flex;
        align-items: center;
        min-height: 22px;
        padding: 2px 7px;
        border: 1px solid var(--line);
        border-radius: 999px;
        color: var(--accent);
        font-size: 12px;
        font-weight: 700;
      }

      .badge.attribute {
        border-color: #a7bfd1;
        background: #edf6fc;
        color: #245a7a;
      }

      .mode-tabs {
        display: flex;
        gap: 8px;
      }

      .mode-tab {
        min-height: 34px;
        border: 1px solid var(--line);
        border-radius: 999px;
        background: #fff;
        color: var(--muted);
        padding: 0 12px;
        font-weight: 800;
        cursor: pointer;
      }

      .mode-tab[aria-current="true"] {
        border-color: var(--accent);
        background: var(--accent-soft);
        color: var(--accent);
      }

      .note-card {
        min-height: 138px;
        padding: 12px;
      }

      .note-card .card-body {
        padding: 0;
      }

      .note-summary {
        display: -webkit-box;
        overflow: hidden;
        color: var(--muted);
        font-size: 12px;
        line-height: 1.55;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 3;
      }

      .status-badge {
        color: var(--muted);
      }

      .status-badge.reviewed {
        border-color: #8bbda3;
        color: #24744f;
      }

      .status-badge.needs_check {
        border-color: #d6a74e;
        color: #996600;
      }

      .status-badge.no_info {
        color: #7e8580;
      }

      .editor {
        position: sticky;
        top: 0;
        height: 100vh;
        overflow: auto;
        border-left: 1px solid var(--line);
        background: var(--panel);
      }

      .editor-inner {
        display: grid;
        gap: 18px;
        padding: 22px;
      }

      .preview {
        width: 100%;
        max-height: 360px;
        border-radius: 8px;
        object-fit: contain;
        background: #eef2ee;
      }

      .editor h2 {
        margin: 0;
        font-size: 28px;
        line-height: 1.15;
        letter-spacing: 0;
      }

      .meta {
        display: grid;
        gap: 6px;
        color: var(--muted);
        font-size: 13px;
      }

      .form {
        display: grid;
        gap: 14px;
      }

      label {
        display: grid;
        gap: 6px;
        color: var(--muted);
        font-size: 13px;
        font-weight: 700;
      }

      label > input,
      label > textarea,
      label > select {
        width: 100%;
        border: 1px solid var(--line);
        border-radius: 8px;
        background: #fff;
        color: var(--ink);
        padding: 10px 12px;
        font-weight: 500;
      }

      textarea {
        min-height: 94px;
        resize: vertical;
      }

      .two {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
      }

      .three {
        display: grid;
        grid-template-columns: 1fr 1fr 0.7fr;
        gap: 10px;
      }

      .check {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 12px;
        border: 1px solid var(--line);
        border-radius: 8px;
        color: var(--ink);
      }

      .check input {
        width: 18px;
        height: 18px;
        accent-color: var(--accent);
      }

      .custom-tags {
        display: grid;
        gap: 12px;
        padding: 12px;
        border: 1px solid var(--line);
        border-radius: 8px;
        background: #f8fbf9;
      }

      .custom-tags h3 {
        margin: 0;
        color: var(--ink);
        font-size: 15px;
      }

      .custom-tag-group {
        display: grid;
        gap: 8px;
      }

      .custom-tag-group > span {
        color: var(--muted);
        font-size: 13px;
        font-weight: 800;
      }

      .check-grid {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }

      .tag-check {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: 34px;
        padding: 6px 10px;
        border: 1px solid var(--line);
        border-radius: 999px;
        background: #fff;
        color: var(--ink);
        font-size: 13px;
      }

      .tag-check input {
        width: 16px;
        height: 16px;
        accent-color: var(--accent);
      }

      .actions {
        position: sticky;
        bottom: 0;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 14px 0 0;
        background: linear-gradient(rgba(255,255,255,0), #fff 22px);
      }

      .primary,
      .secondary {
        min-height: 42px;
        border-radius: 8px;
        padding: 0 16px;
        font-weight: 800;
        cursor: pointer;
      }

      .primary {
        border: 1px solid var(--accent);
        background: var(--accent);
        color: #fff;
      }

      .secondary {
        border: 1px solid var(--line);
        background: #fff;
        color: var(--accent);
      }

      .status {
        min-height: 20px;
        color: var(--muted);
        font-size: 13px;
      }

      .empty {
        padding: 40px 0;
        color: var(--muted);
        text-align: center;
      }

      .notice {
        border: 1px solid #ead9aa;
        border-radius: 8px;
        background: #fff8df;
        color: var(--warn);
        padding: 12px;
        font-size: 13px;
        line-height: 1.6;
      }

      @media (max-width: 900px) {
        .shell {
          display: block;
        }

        .editor {
          position: static;
          height: auto;
          border-top: 1px solid var(--line);
          border-left: 0;
        }

        .toolbar {
          grid-template-columns: 1fr;
        }

        .two,
        .three {
          grid-template-columns: 1fr;
        }
      }
    </style>
  </head>
  <body>
    <main class="shell">
      <section>
        <header>
          <div>
            <h1>${site.shortName} 管理</h1>
            <div class="mode-tabs" role="tablist" aria-label="管理対象">
              <button id="photoMode" class="mode-tab" type="button" aria-current="true">写真</button>
              <button id="speciesMode" class="mode-tab" type="button" aria-current="false">種の説明</button>
            </div>
          </div>
          <span id="count" class="card-meta">読み込み中</span>
        </header>
        <div class="toolbar">
          <input id="search" type="search" placeholder="名前・分類・タグで検索">
          <select id="featuredFilter" aria-label="表示絞り込み">
            <option value="active">公開中</option>
            <option value="all">すべて</option>
            <option value="featured">おすすめのみ</option>
            <option value="normal">おすすめ以外</option>
            <option value="archived">倉庫のみ</option>
          </select>
          <select id="categoryFilter" aria-label="分類絞り込み">
            <option value="all">分類すべて</option>
          </select>
        </div>
        <div id="bulkbar" class="bulkbar">
          <button id="selectVisible" class="secondary" type="button">表示中を選択</button>
          <button id="clearSelection" class="secondary" type="button">選択解除</button>
          <button id="markFeatured" class="primary" type="button">選択をおすすめにする</button>
          <button id="unmarkFeatured" class="secondary" type="button">おすすめを外す</button>
          <button id="markArchived" class="secondary" type="button">倉庫に入れる</button>
          <button id="unmarkArchived" class="secondary" type="button">倉庫から戻す</button>
          <button id="bulkLocation" class="secondary" type="button">観察地を一括設定</button>
          <select id="bulkCustomTag" aria-label="属性タグ">
            <option value="">属性タグ</option>
          </select>
          <button id="addCustomTag" class="secondary" type="button">属性タグを追加</button>
          <button id="removeCustomTag" class="secondary" type="button">属性タグを外す</button>
          <span id="bulkStatus" class="status">0件選択中</span>
        </div>
        <div class="list">
          <div id="grid" class="grid"></div>
          <p id="empty" class="empty" hidden>該当する写真がありません。</p>
        </div>
      </section>

      <aside class="editor">
        <div id="editor" class="editor-inner">
          <p class="empty">左の写真を選ぶと編集できます。</p>
        </div>
      </aside>
    </main>

    <script>
      const state = {
        mode: "photos",
        observations: [],
        speciesNotes: [],
        customTagGroups: [],
        selectedSlug: null,
        selectedSpecies: null,
        query: "",
        featuredFilter: "active",
        categoryFilter: "all",
        speciesStatusFilter: "all",
        selectedSlugs: new Set()
      };

      const grid = document.querySelector("#grid");
      const editor = document.querySelector("#editor");
      const count = document.querySelector("#count");
      const empty = document.querySelector("#empty");
      const search = document.querySelector("#search");
      const featuredFilter = document.querySelector("#featuredFilter");
      const categoryFilter = document.querySelector("#categoryFilter");
      const photoMode = document.querySelector("#photoMode");
      const speciesMode = document.querySelector("#speciesMode");
      const bulkbar = document.querySelector("#bulkbar");
      const selectVisible = document.querySelector("#selectVisible");
      const clearSelection = document.querySelector("#clearSelection");
      const markFeatured = document.querySelector("#markFeatured");
      const unmarkFeatured = document.querySelector("#unmarkFeatured");
      const markArchived = document.querySelector("#markArchived");
      const unmarkArchived = document.querySelector("#unmarkArchived");
      const bulkLocation = document.querySelector("#bulkLocation");
      const bulkCustomTag = document.querySelector("#bulkCustomTag");
      const addCustomTag = document.querySelector("#addCustomTag");
      const removeCustomTag = document.querySelector("#removeCustomTag");
      const bulkStatus = document.querySelector("#bulkStatus");

      photoMode.addEventListener("click", () => setMode("photos"));
      speciesMode.addEventListener("click", () => setMode("species"));
      selectVisible.addEventListener("click", selectVisibleObservations);
      clearSelection.addEventListener("click", () => {
        state.selectedSlugs.clear();
        renderGrid();
      });
      markFeatured.addEventListener("click", () => bulkSetFeatured(true));
      unmarkFeatured.addEventListener("click", () => bulkSetFeatured(false));
      markArchived.addEventListener("click", () => bulkSetArchived(true));
      unmarkArchived.addEventListener("click", () => bulkSetArchived(false));
      bulkLocation.addEventListener("click", bulkSetLocation);
      addCustomTag.addEventListener("click", () => bulkSetCustomTag(true));
      removeCustomTag.addEventListener("click", () => bulkSetCustomTag(false));
      bulkCustomTag.addEventListener("change", () => updateBulkStatus());

      search.addEventListener("input", () => {
        state.query = search.value.trim().toLowerCase();
        renderGrid();
      });

      featuredFilter.addEventListener("change", () => {
        if (state.mode === "species") {
          state.speciesStatusFilter = featuredFilter.value;
        } else {
          state.featuredFilter = featuredFilter.value;
        }
        renderGrid();
      });

      categoryFilter.addEventListener("change", () => {
        state.categoryFilter = categoryFilter.value;
        renderGrid();
      });

      load();

      async function load() {
        const [observationsResponse, speciesResponse, customTagsResponse] = await Promise.all([
          fetch("/api/observations"),
          fetch("/api/species-notes"),
          fetch("/api/custom-tags")
        ]);
        state.observations = await observationsResponse.json();
        state.speciesNotes = await speciesResponse.json();
        state.customTagGroups = await customTagsResponse.json();
        state.selectedSlugs = new Set();
        populateCategories();
        populateBulkCustomTags();
        renderGrid();
      }

      function setMode(mode) {
        state.mode = mode;
        state.query = "";
        search.value = "";
        photoMode.setAttribute("aria-current", String(mode === "photos"));
        speciesMode.setAttribute("aria-current", String(mode === "species"));
        if (mode === "species") {
          search.placeholder = "種名・説明で検索";
          featuredFilter.innerHTML = [
            '<option value="all">状態すべて</option>',
            '<option value="draft">下書き</option>',
            '<option value="reviewed">確認済み</option>',
            '<option value="needs_check">要確認</option>',
            '<option value="no_info">情報なし</option>'
          ].join("");
          featuredFilter.value = state.speciesStatusFilter;
          categoryFilter.hidden = true;
          bulkbar.hidden = true;
          editor.innerHTML = '<p class="empty">左の種を選ぶと説明を編集できます。</p>';
        } else {
          search.placeholder = "名前・分類・タグで検索";
          featuredFilter.innerHTML = [
            '<option value="active">公開中</option>',
            '<option value="all">すべて</option>',
            '<option value="featured">おすすめのみ</option>',
            '<option value="normal">おすすめ以外</option>',
            '<option value="archived">倉庫のみ</option>'
          ].join("");
          featuredFilter.value = state.featuredFilter;
          categoryFilter.hidden = false;
          bulkbar.hidden = false;
          editor.innerHTML = '<p class="empty">左の写真を選ぶと編集できます。</p>';
        }
        renderGrid();
      }

      function populateCategories() {
        const categories = [...new Set(state.observations.map((item) => item.category).filter(Boolean))]
          .sort((a, b) => a.localeCompare(b, "ja"));
        categoryFilter.innerHTML = '<option value="all">分類すべて</option>' + categories
          .map((category) => '<option value="' + escapeHtml(category) + '">' + escapeHtml(category) + '</option>')
          .join("");
      }

      function populateBulkCustomTags() {
        const options = ['<option value="">属性タグ</option>'];
        for (const group of state.customTagGroups) {
          options.push(
            '<optgroup label="' + escapeHtml(group.label) + '">' +
              group.tags.map((tag) => '<option value="' + escapeHtml(tag) + '">' + escapeHtml(tag) + '</option>').join("") +
            '</optgroup>'
          );
        }
        bulkCustomTag.innerHTML = options.join("");
      }

      function filteredObservations() {
        return state.observations.filter((item) => {
          const featured = isFeatured(item);
          const archived = isArchived(item);
          if (state.featuredFilter === "active" && archived) return false;
          if (state.featuredFilter === "archived" && !archived) return false;
          if (state.featuredFilter === "featured" && (!featured || archived)) return false;
          if (state.featuredFilter === "normal" && (featured || archived)) return false;
          if (state.categoryFilter !== "all" && item.category !== state.categoryFilter) return false;
          if (!state.query) return true;
          const haystack = [
            displayName(item),
            item.title,
            item.japaneseName,
            item.scientificName,
            item.category,
            item.group,
            item.family,
            item.caption,
            item.memo,
            item.source?.filename,
            ...(item.tags ?? []),
            ...(item.override?.customTags ?? [])
          ].filter(Boolean).join(" ").toLowerCase();
          return haystack.includes(state.query);
        });
      }

      function renderGrid() {
        if (state.mode === "species") return renderSpeciesGrid();

        const rows = filteredObservations();
        count.textContent = rows.length + " / " + state.observations.length + " 件";
        empty.hidden = rows.length > 0;
        empty.textContent = "該当する写真がありません。";
        grid.innerHTML = rows.map((item) => cardHtml(item)).join("");
        for (const button of grid.querySelectorAll("button[data-slug]")) {
          button.addEventListener("click", () => selectObservation(button.dataset.slug));
        }
        for (const checkbox of grid.querySelectorAll("input[data-select-slug]")) {
          checkbox.addEventListener("change", () => {
            if (checkbox.checked) {
              state.selectedSlugs.add(checkbox.dataset.selectSlug);
            } else {
              state.selectedSlugs.delete(checkbox.dataset.selectSlug);
            }
            updateBulkStatus();
          });
        }
        updateBulkStatus();
      }

      function filteredSpeciesNotes() {
        return state.speciesNotes.filter((item) => {
          const status = item.note?.status ?? "draft";
          if (state.speciesStatusFilter !== "all" && status !== state.speciesStatusFilter) return false;
          if (!state.query) return true;
          const note = item.note ?? {};
          const haystack = [
            item.name,
            note.wikipedia_url,
            note.summary,
            note.season,
            note.habitat,
            note.features,
            note.behavior,
            note.similar_species,
            note.conservation,
            ...(note.sources ?? []).map((source) => [source.title, source.url].filter(Boolean).join(" "))
          ].filter(Boolean).join(" ").toLowerCase();
          return haystack.includes(state.query);
        });
      }

      function renderSpeciesGrid() {
        const rows = filteredSpeciesNotes();
        count.textContent = rows.length + " / " + state.speciesNotes.length + " 種";
        empty.hidden = rows.length > 0;
        empty.textContent = "該当する種がありません。";
        grid.innerHTML = rows.map((item) => speciesCardHtml(item)).join("");
        for (const button of grid.querySelectorAll("button[data-species]")) {
          button.addEventListener("click", () => selectSpecies(button.dataset.species));
        }
      }

      function speciesCardHtml(item) {
        const note = item.note ?? {};
        const status = note.status ?? "draft";
        return '<button class="card note-card" data-species="' + escapeHtml(item.name) + '" aria-current="' + (item.name === state.selectedSpecies ? "true" : "false") + '">' +
          '<span class="card-body">' +
            '<span class="card-title">' + escapeHtml(item.name) + '</span>' +
            '<span class="card-meta">' + escapeHtml(item.observationCount) + '件の観察記録</span>' +
            '<span class="note-summary">' + escapeHtml(note.summary || "説明はまだありません。") + '</span>' +
            '<span class="badge-row">' +
              '<span class="badge status-badge ' + escapeHtml(status) + '">' + escapeHtml(statusLabel(status)) + '</span>' +
              (note.wikipedia_url ? '<span class="badge">Wikipedia</span>' : "") +
            '</span>' +
          '</span>' +
        '</button>';
      }

      function selectSpecies(name) {
        state.selectedSpecies = name;
        renderGrid();
        const item = state.speciesNotes.find((entry) => entry.name === name);
        renderSpeciesEditor(item);
      }

      function renderSpeciesEditor(item) {
        const note = item.note ?? {};
        editor.innerHTML =
          '<div>' +
            '<h2>' + escapeHtml(item.name) + '</h2>' +
            '<div class="meta">' +
              '<span>' + escapeHtml(item.observationCount) + '件の観察記録</span>' +
              '<span>status: ' + escapeHtml(statusLabel(note.status ?? "draft")) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="notice">保存すると data/species-notes.yml を更新します。公開ページへ反映するには、このあと npm run build を実行してください。</div>' +
          '<form id="speciesForm" class="form">' +
            '<label>状態<select name="status">' +
              optionHtml("draft", note.status ?? "draft", "下書き") +
              optionHtml("reviewed", note.status ?? "draft", "確認済み") +
              optionHtml("needs_check", note.status ?? "draft", "要確認") +
              optionHtml("no_info", note.status ?? "draft", "情報なし") +
            '</select></label>' +
            '<label>Wikipedia URL<input name="wikipedia_url" value="' + escapeHtml(note.wikipedia_url ?? "") + '"></label>' +
            '<label>概要<textarea name="summary">' + escapeHtml(note.summary ?? "") + '</textarea></label>' +
            '<label>見られる時期<textarea name="season">' + escapeHtml(note.season ?? "") + '</textarea></label>' +
            '<label>見られる環境<textarea name="habitat">' + escapeHtml(note.habitat ?? "") + '</textarea></label>' +
            '<label>特徴<textarea name="features">' + escapeHtml(note.features ?? "") + '</textarea></label>' +
            '<label>生態・行動<textarea name="behavior">' + escapeHtml(note.behavior ?? "") + '</textarea></label>' +
            '<label>似た生き物<textarea name="similar_species">' + escapeHtml(note.similar_species ?? "") + '</textarea></label>' +
            '<label>保全・外来種など<textarea name="conservation">' + escapeHtml(note.conservation ?? "") + '</textarea></label>' +
            '<label>参考URL（管理用・1行に1つ。タイトルを付ける場合は タイトル|URL）<textarea name="sources">' + escapeHtml(sourceLines(note.sources ?? [])) + '</textarea></label>' +
            '<div class="actions">' +
              '<button class="primary" type="submit">保存</button>' +
              '<span id="status" class="status"></span>' +
            '</div>' +
          '</form>';

        document.querySelector("#speciesForm").addEventListener("submit", (event) => {
          event.preventDefault();
          saveSpeciesNote(item);
        });
      }

      async function saveSpeciesNote(item) {
        const form = document.querySelector("#speciesForm");
        const formData = new FormData(form);
        const payload = {
          status: formData.get("status"),
          wikipedia_url: formData.get("wikipedia_url"),
          summary: formData.get("summary"),
          season: formData.get("season"),
          habitat: formData.get("habitat"),
          features: formData.get("features"),
          behavior: formData.get("behavior"),
          similar_species: formData.get("similar_species"),
          conservation: formData.get("conservation"),
          sources: formData.get("sources"),
          ai_generated: true,
          reviewed: formData.get("status") === "reviewed"
        };

        const status = document.querySelector("#status");
        status.textContent = "保存中...";
        const response = await fetch("/api/species-notes/" + encodeURIComponent(item.name), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (!response.ok) {
          status.textContent = "保存に失敗しました";
          return;
        }
        const result = await response.json();
        item.note = result.note;
        status.textContent = "保存しました";
        renderGrid();
        renderSpeciesEditor(item);
      }

      function cardHtml(item) {
        const featured = isFeatured(item);
        const archived = isArchived(item);
        const selected = state.selectedSlugs.has(item.slug);
        const name = displayName(item);
        const customTags = currentCustomTags(item);
        return '<div class="card-wrap">' +
          '<label class="select-check" title="一括操作で選択">' +
            '<input type="checkbox" data-select-slug="' + escapeHtml(item.slug) + '" ' + (selected ? "checked" : "") + ' aria-label="' + escapeHtml(name) + 'を選択">' +
          '</label>' +
          (featured ? '<span class="featured-indicator">おすすめ</span>' : "") +
          (archived ? '<span class="archive-indicator">倉庫</span>' : "") +
          '<button class="card' + (featured ? " is-featured" : "") + (archived ? " is-archived" : "") + '" data-slug="' + escapeHtml(item.slug) + '" aria-current="' + (item.slug === state.selectedSlug ? "true" : "false") + '">' +
            '<img class="thumb" src="' + escapeHtml(item.image.thumb) + '" alt="">' +
            '<span class="card-body">' +
              '<span class="card-title">' + escapeHtml(name) + '</span>' +
              '<span class="card-meta">' + escapeHtml(formatDate(displayDate(item))) + ' / ' + escapeHtml(item.group ?? item.category ?? "") + '</span>' +
              '<span class="badge-row">' +
                (hasOverride(item) ? '<span class="badge">上書きあり</span>' : "") +
                (archived ? '<span class="badge">公開対象外</span>' : "") +
                customTags.slice(0, 2).map((tag) => '<span class="badge attribute">' + escapeHtml(tag) + '</span>').join("") +
                (customTags.length > 2 ? '<span class="badge attribute">+' + escapeHtml(String(customTags.length - 2)) + '</span>' : "") +
              '</span>' +
            '</span>' +
          '</button>' +
        '</div>';
      }

      function selectVisibleObservations() {
        for (const item of filteredObservations()) {
          state.selectedSlugs.add(item.slug);
        }
        renderGrid();
      }

      function updateBulkStatus(message) {
        const count = state.selectedSlugs.size;
        bulkStatus.textContent = message ?? count + "件選択中";
        markFeatured.disabled = count === 0;
        unmarkFeatured.disabled = count === 0;
        markArchived.disabled = count === 0;
        unmarkArchived.disabled = count === 0;
        bulkLocation.disabled = count === 0;
        addCustomTag.disabled = count === 0 || !bulkCustomTag.value;
        removeCustomTag.disabled = count === 0 || !bulkCustomTag.value;
        clearSelection.disabled = count === 0;
      }

      async function bulkSetFeatured(featured) {
        const slugs = [...state.selectedSlugs];
        if (slugs.length === 0) return;
        updateBulkStatus("保存中...");
        let saved = 0;
        for (const slug of slugs) {
          const item = state.observations.find((entry) => entry.slug === slug);
          if (!item) continue;
          const payload = { ...(item.override ?? {}) };
          if (featured) {
            payload.featured = true;
          } else {
            delete payload.featured;
          }
          const response = await fetch("/api/overrides/" + encodeURIComponent(item.slug), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          if (!response.ok) {
            updateBulkStatus("一部の保存に失敗しました");
            return;
          }
          const result = await response.json();
          item.override = result.override;
          item.customTags = result.override.customTags ?? [];
          saved += 1;
        }
        renderGrid();
        updateBulkStatus(saved + "件を更新しました");
      }

      async function bulkSetCustomTag(enabled) {
        const tag = bulkCustomTag.value;
        const slugs = [...state.selectedSlugs];
        if (!tag || slugs.length === 0) return;
        updateBulkStatus("保存中...");
        let saved = 0;
        for (const slug of slugs) {
          const item = state.observations.find((entry) => entry.slug === slug);
          if (!item) continue;
          const payload = { ...(item.override ?? {}) };
          const tags = currentCustomTags(item);
          if (enabled) {
            payload.customTags = [...new Set([...tags, tag])];
          } else {
            const nextTags = tags.filter((itemTag) => itemTag !== tag);
            if (nextTags.length > 0) {
              payload.customTags = nextTags;
            } else {
              delete payload.customTags;
            }
          }
          const response = await fetch("/api/overrides/" + encodeURIComponent(item.slug), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          if (!response.ok) {
            updateBulkStatus("一部の保存に失敗しました");
            return;
          }
          const result = await response.json();
          item.override = result.override;
          item.customTags = result.override.customTags ?? [];
          saved += 1;
        }
        renderGrid();
        updateBulkStatus(saved + "件を更新しました");
      }

      async function bulkSetArchived(archived) {
        const slugs = [...state.selectedSlugs];
        if (slugs.length === 0) return;
        updateBulkStatus("保存中...");
        let saved = 0;
        for (const slug of slugs) {
          const item = state.observations.find((entry) => entry.slug === slug);
          if (!item) continue;
          const payload = { ...(item.override ?? {}) };
          if (archived) {
            payload.archived = true;
          } else {
            delete payload.archived;
          }
          const response = await fetch("/api/overrides/" + encodeURIComponent(item.slug), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          if (!response.ok) {
            updateBulkStatus("一部の保存に失敗しました");
            return;
          }
          const result = await response.json();
          item.override = result.override;
          item.customTags = result.override.customTags ?? [];
          saved += 1;
        }
        renderGrid();
        updateBulkStatus(saved + "件を更新しました");
      }

      async function bulkSetLocation() {
        const slugs = [...state.selectedSlugs];
        if (slugs.length === 0) return;
        const firstItem = state.observations.find((entry) => entry.slug === slugs[0]);
        const baseLocation = displayLocation(firstItem ?? {}) ?? {};
        const text = window.prompt(
          "選択中の写真に設定する観察地を入力してください。\\n形式: 国コード, 国, 都道府県・州, 市区町村, 緯度, 経度, ズーム\\n例: ${site.defaultLocation.countryCode}, ${site.defaultLocation.country}, ${site.defaultLocation.region}, ${site.defaultLocation.municipality}, ${site.defaultLocation.latitude}, ${site.defaultLocation.longitude}, ${site.defaultLocation.zoom}\\n空欄のままOKすると「生息地記録なし」にします。",
          [
            baseLocation.countryCode ?? baseLocation.country_code ?? "${site.defaultLocation.countryCode}",
            baseLocation.country ?? "${site.defaultLocation.country}",
            baseLocation.region ?? "${site.defaultLocation.region}",
            baseLocation.municipality ?? "${site.defaultLocation.municipality}",
            baseLocation.latitude ?? "${site.defaultLocation.latitude}",
            baseLocation.longitude ?? "${site.defaultLocation.longitude}",
            baseLocation.zoom ?? "${site.defaultLocation.zoom}"
          ].join(", ")
        );
        if (text === null) return;
        const location = parseBulkLocation(text);

        updateBulkStatus("保存中...");
        let saved = 0;
        for (const slug of slugs) {
          const item = state.observations.find((entry) => entry.slug === slug);
          if (!item) continue;
          const payload = { ...(item.override ?? {}), location };
          const response = await fetch("/api/overrides/" + encodeURIComponent(item.slug), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          if (!response.ok) {
            updateBulkStatus("一部の保存に失敗しました");
            return;
          }
          const result = await response.json();
          item.override = result.override;
          item.customTags = result.override.customTags ?? [];
          saved += 1;
        }
        renderGrid();
        if (state.selectedSlug) {
          renderEditor(state.observations.find((entry) => entry.slug === state.selectedSlug));
        }
        updateBulkStatus(saved + "件の観察地を更新しました");
      }

      function parseBulkLocation(text) {
        if (String(text ?? "").trim() === "") return null;
        const [countryCode, country, region, municipality, latitude, longitude, zoom] = String(text)
          .split(",")
          .map((value) => value.trim());
        return {
          country_code: countryCode,
          country,
          region,
          municipality,
          latitude,
          longitude,
          zoom
        };
      }

      function isFeatured(item) {
        return item.override?.featured === true;
      }

      function isArchived(item) {
        return item.override?.archived === true;
      }

      function currentCustomTags(item) {
        return [...new Set([
          ...(Array.isArray(item.customTags) ? item.customTags : []),
          ...(Array.isArray(item.override?.customTags) ? item.override.customTags : [])
        ])];
      }

      function displayName(item) {
        return item.override?.japanese_name ?? item.japaneseName ?? item.title ?? "";
      }

      function displayDate(item) {
        return item.override?.date ?? item.date ?? "";
      }

      function displayLocation(item) {
        if (item.override && Object.hasOwn(item.override, "location")) return item.override.location;
        return item.location ?? null;
      }

      function displayLocationLabel(item) {
        const location = displayLocation(item);
        if (!location) return "生息地記録なし";
        return location.label || [location.country, location.region, location.municipality].filter(Boolean).join(" ") || "生息地記録なし";
      }

      function selectObservation(slug) {
        state.selectedSlug = slug;
        renderGrid();
        const item = state.observations.find((entry) => entry.slug === slug);
        renderEditor(item);
      }

      function renderEditor(item) {
        const override = item.override ?? {};
        const name = displayName(item);
        editor.innerHTML =
          '<img class="preview" src="' + escapeHtml(item.image.large) + '" alt="">' +
          '<div>' +
            '<h2>' + escapeHtml(name) + '</h2>' +
            '<div class="meta">' +
              '<span>' + escapeHtml(formatDate(displayDate(item))) + ' / ' + escapeHtml(displayLocationLabel(item)) + '</span>' +
              '<span>' + escapeHtml(item.source?.filename ?? "") + '</span>' +
              '<span>slug: ' + escapeHtml(item.slug) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="notice">保存すると overrides/' + escapeHtml(item.slug) + '.yml を作成・更新します。公開ページへ反映するには、このあと npm run ingest を実行してください。</div>' +
          '<form id="form" class="form">' +
            '<label class="check"><input name="featured" type="checkbox" ' + (override.featured === true ? "checked" : "") + '>おすすめに表示する</label>' +
            '<label class="check"><input name="archived" type="checkbox" ' + (override.archived === true ? "checked" : "") + '>倉庫に入れる（公開サイトから一時的に下げる）</label>' +
            '<label>名前（和名）<input name="japanese_name" value="' + escapeHtml(override.japanese_name ?? item.japaneseName ?? item.title ?? "") + '"></label>' +
            '<label>日付<input name="date" type="date" value="' + escapeHtml(displayDate(item)) + '"></label>' +
            locationControls(item) +
            '<label>説明文<textarea name="caption">' + escapeHtml(override.caption ?? item.caption ?? "") + '</textarea></label>' +
            '<label>メモ<input name="memo" value="' + escapeHtml(override.memo ?? item.memo ?? "") + '"></label>' +
            '<div class="two">' +
              '<label>分類<input name="category" value="' + escapeHtml(override.category ?? item.category ?? "") + '"></label>' +
              '<label>グループ<input name="group" value="' + escapeHtml(override.group ?? item.group ?? "") + '"></label>' +
            '</div>' +
            '<div class="two">' +
              '<label>科<input name="family" value="' + escapeHtml(override.family ?? item.family ?? "") + '"></label>' +
              '<label>学名<input name="scientific_name" value="' + escapeHtml(override.scientific_name ?? item.scientificName ?? "") + '"></label>' +
            '</div>' +
            '<label>同定状態<select name="identification_status">' +
              optionHtml("同定済み", override.identification_status ?? item.identificationStatus) +
              optionHtml("未同定", override.identification_status ?? item.identificationStatus) +
            '</select></label>' +
            customTagControls(currentCustomTags(item)) +
            '<label>追加タグ<textarea name="tags" placeholder="1行に1つ、またはカンマ区切り">' + escapeHtml((override.tags ?? []).join("\\n")) + '</textarea></label>' +
            '<div class="actions">' +
              '<button class="primary" type="submit">保存</button>' +
              '<button class="secondary" type="button" id="clear">上書きを空にする</button>' +
              '<span id="status" class="status"></span>' +
            '</div>' +
          '</form>';

        document.querySelector("#form").addEventListener("submit", (event) => {
          event.preventDefault();
          save(item);
        });
        document.querySelector("#clear").addEventListener("click", () => clearOverride(item));
      }

      async function save(item) {
        const form = document.querySelector("#form");
        const formData = new FormData(form);
        const payload = {};
        const override = item.override ?? {};

        if (formData.get("featured") === "on") payload.featured = true;
        if (formData.get("archived") === "on") payload.archived = true;
        addChangedField(payload, override, "japanese_name", formData.get("japanese_name"), item.japaneseName ?? item.title);
        addChangedField(payload, override, "date", formData.get("date"), item.date);
        addChangedLocation(payload, override, form, item.location);
        addChangedField(payload, override, "caption", formData.get("caption"), item.caption);
        addChangedField(payload, override, "memo", formData.get("memo"), item.memo);
        addChangedField(payload, override, "category", formData.get("category"), item.category);
        addChangedField(payload, override, "group", formData.get("group"), item.group);
        addChangedField(payload, override, "family", formData.get("family"), item.family);
        addChangedField(payload, override, "scientific_name", formData.get("scientific_name"), item.scientificName);
        addChangedField(payload, override, "identification_status", formData.get("identification_status"), item.identificationStatus);

        const tags = splitTags(formData.get("tags"));
        if (tags.length > 0) payload.tags = tags;
        const customTags = selectedCustomTags(form);
        if (customTags.length > 0) payload.customTags = customTags;
        await saveOverride(item, payload);
      }

      async function clearOverride(item) {
        await saveOverride(item, {});
      }

      async function saveOverride(item, payload) {
        const status = document.querySelector("#status");
        status.textContent = "保存中...";
        const response = await fetch("/api/overrides/" + encodeURIComponent(item.slug), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (!response.ok) {
          status.textContent = "保存に失敗しました";
          return;
        }
        const result = await response.json();
        item.override = result.override;
        item.customTags = result.override.customTags ?? [];
        status.textContent = "保存しました";
        renderGrid();
        renderEditor(item);
      }

      function splitTags(value) {
        return String(value ?? "").split(/[\\n,、]+/u).map((item) => item.trim()).filter(Boolean);
      }

      function locationControls(item) {
        const location = displayLocation(item);
        const missing = !location;
        const value = (key) => missing ? "" : location?.[key] ?? "";
        return '<section class="custom-tags">' +
          '<h3>観察地</h3>' +
          '<p class="status">公開サイトでは市区町村の中心付近を表示します。詳しい撮影場所は入力しません。</p>' +
          '<label class="check"><input name="location_missing" type="checkbox" ' + (missing ? "checked" : "") + '>生息地記録なし</label>' +
          '<div class="two">' +
            '<label>国コード<input name="location_country_code" value="' + escapeHtml(value("countryCode") || value("country_code")) + '" placeholder="JP"></label>' +
            '<label>国<input name="location_country" value="' + escapeHtml(value("country")) + '" placeholder="日本"></label>' +
          '</div>' +
          '<div class="two">' +
            '<label>都道府県・州<input name="location_region" value="' + escapeHtml(value("region")) + '" placeholder="${site.defaultLocation.region}"></label>' +
            '<label>市区町村<input name="location_municipality" value="' + escapeHtml(value("municipality")) + '" placeholder="${site.defaultLocation.municipality}"></label>' +
          '</div>' +
          '<label>表示名<input name="location_label" value="' + escapeHtml(value("label")) + '" placeholder="${site.defaultLocation.country} ${areaLabel}"></label>' +
          '<div class="three">' +
            '<label>緯度<input name="location_latitude" value="' + escapeHtml(value("latitude")) + '" placeholder="${site.defaultLocation.latitude}"></label>' +
            '<label>経度<input name="location_longitude" value="' + escapeHtml(value("longitude")) + '" placeholder="${site.defaultLocation.longitude}"></label>' +
            '<label>ズーム<input name="location_zoom" value="' + escapeHtml(value("zoom")) + '" placeholder="${site.defaultLocation.zoom}"></label>' +
          '</div>' +
        '</section>';
      }

      function customTagControls(selectedTags) {
        const selected = new Set(selectedTags ?? []);
        const configuredTags = new Set(allConfiguredCustomTags());
        const extraTags = [...selected].filter((tag) => !configuredTags.has(tag));
        const groupsHtml = state.customTagGroups.map((group) =>
          '<div class="custom-tag-group">' +
            '<span>' + escapeHtml(group.label) + '</span>' +
            '<div class="check-grid">' +
              group.tags.map((tag) =>
                '<label class="tag-check"><input name="customTags" type="checkbox" value="' + escapeHtml(tag) + '" ' + (selected.has(tag) ? "checked" : "") + '>' + escapeHtml(tag) + '</label>'
              ).join("") +
            '</div>' +
          '</div>'
        ).join("");

        return '<section class="custom-tags">' +
          '<h3>観察属性タグ</h3>' +
          (groupsHtml || '<p class="status">data/custom-tags.yml にタグ定義を追加できます。</p>') +
          '<label>その他の属性タグ<textarea name="customTagsExtra" placeholder="設定にない属性タグを一時的に追加">' + escapeHtml(extraTags.join("\\n")) + '</textarea></label>' +
        '</section>';
      }

      function selectedCustomTags(form) {
        const checkedTags = [...form.querySelectorAll('input[name="customTags"]:checked')]
          .map((input) => input.value);
        return [...new Set([...checkedTags, ...splitTags(form.querySelector('[name="customTagsExtra"]')?.value)])];
      }

      function allConfiguredCustomTags() {
        return state.customTagGroups.flatMap((group) => group.tags ?? []);
      }

      function addChangedField(payload, override, key, value, fallback) {
        const normalizedValue = String(value ?? "").trim();
        const normalizedFallback = String(fallback ?? "").trim();
        if (normalizedValue === "") return;
        if (Object.hasOwn(override, key) || normalizedValue !== normalizedFallback) {
          payload[key] = normalizedValue;
        }
      }

      function addChangedLocation(payload, override, form, fallback) {
        if (form.querySelector('[name="location_missing"]')?.checked) {
          payload.location = null;
          return;
        }

        const location = {
          country_code: form.querySelector('[name="location_country_code"]')?.value.trim(),
          country: form.querySelector('[name="location_country"]')?.value.trim(),
          region: form.querySelector('[name="location_region"]')?.value.trim(),
          municipality: form.querySelector('[name="location_municipality"]')?.value.trim(),
          label: form.querySelector('[name="location_label"]')?.value.trim(),
          latitude: form.querySelector('[name="location_latitude"]')?.value.trim(),
          longitude: form.querySelector('[name="location_longitude"]')?.value.trim(),
          zoom: form.querySelector('[name="location_zoom"]')?.value.trim()
        };
        const cleaned = Object.fromEntries(Object.entries(location).filter(([, value]) => value !== ""));
        if (Object.keys(cleaned).length === 0) return;

        const fallbackComparable = fallback ? {
          country_code: fallback.countryCode,
          country: fallback.country,
          region: fallback.region,
          municipality: fallback.municipality,
          label: fallback.label,
          latitude: String(fallback.latitude ?? ""),
          longitude: String(fallback.longitude ?? ""),
          zoom: String(fallback.zoom ?? "")
        } : null;
        const normalizedFallback = fallbackComparable
          ? Object.fromEntries(Object.entries(fallbackComparable).filter(([, value]) => value !== "" && value !== null && value !== undefined))
          : null;

        if (Object.hasOwn(override, "location") || JSON.stringify(cleaned) !== JSON.stringify(normalizedFallback)) {
          payload.location = cleaned;
        }
      }

      function hasOverride(item) {
        return Object.keys(item.override ?? {}).length > 0;
      }

      function optionHtml(value, current, label = value) {
        return '<option value="' + escapeHtml(value) + '"' + (value === current ? " selected" : "") + '>' + escapeHtml(label) + '</option>';
      }

      function statusLabel(value) {
        if (value === "reviewed") return "確認済み";
        if (value === "needs_check") return "要確認";
        if (value === "no_info") return "情報なし";
        return "下書き";
      }

      function sourceLines(sources) {
        return sources.map((source) => {
          if (source.title) return source.title + "|" + source.url;
          return source.url;
        }).join("\\n");
      }

      function formatDate(value) {
        if (!value) return "";
        const [year, month, day] = value.split("-");
        return year + "年" + Number(month) + "月" + Number(day) + "日";
      }

      function escapeHtml(value) {
        return String(value ?? "")
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;")
          .replaceAll('"', "&quot;")
          .replaceAll("'", "&#039;");
      }
    </script>
  </body>
</html>`;
}
