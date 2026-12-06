import fs from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import exifr from "exifr";
import sharp from "sharp";

export const allowedImageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff"]);
export const filenamePattern = /^(\d{8})_([^_]+)_(\d{2,3})(?:_(.+))?$/u;

export async function loadYamlFile(filePath, fallback = {}) {
  try {
    const source = await fs.readFile(filePath, "utf8");
    return YAML.parse(source) ?? fallback;
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

export async function listImages(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...await listImages(fullPath));
      continue;
    }
    if (allowedImageExtensions.has(path.extname(entry.name).toLowerCase())) {
      results.push(fullPath);
    }
  }
  return results.sort((a, b) => path.basename(a).localeCompare(path.basename(b), "ja"));
}

export function parseStandardFilename(file) {
  const extension = path.extname(file);
  const basename = path.basename(file, extension);
  const match = basename.match(filenamePattern);
  if (!match) return null;
  const [, rawDate, japaneseName, sequence, memo] = match;
  return {
    date: `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`,
    rawDate,
    japaneseName: japaneseName.normalize("NFC"),
    sequence,
    memo: memo ? memo.normalize("NFC") : null
  };
}

export async function readExif(file) {
  const metadata = await sharp(file, { limitInputPixels: false }).metadata();
  let exif = {};
  try {
    exif = await exifr.parse(file, {
      pick: [
        "DateTimeOriginal",
        "CreateDate",
        "Make",
        "Model",
        "LensModel",
        "FocalLength",
        "FNumber",
        "ExposureTime",
        "ISO",
        "latitude",
        "longitude",
        "GPSLatitude",
        "GPSLongitude",
        "GPSLatitudeRef",
        "GPSLongitudeRef"
      ]
    }) ?? {};
  } catch {
    exif = {};
  }

  const takenAt = exif.DateTimeOriginal ?? exif.CreateDate ?? null;
  return {
    date: takenAt instanceof Date ? formatDate(takenAt) : null,
    rawDate: takenAt instanceof Date ? formatDate(takenAt).replaceAll("-", "") : null,
    dateTime: takenAt instanceof Date ? takenAt.toISOString() : null,
    width: metadata.width ?? null,
    height: metadata.height ?? null,
    gps: normalizeGps(exif),
    camera: {
      make: exif.Make ?? null,
      model: exif.Model ?? null,
      lens: exif.LensModel ?? null,
      focalLength: formatNumber(exif.FocalLength, "mm"),
      aperture: exif.FNumber ? `f/${formatNumber(exif.FNumber)}` : null,
      shutterSpeed: formatShutter(exif.ExposureTime),
      iso: exif.ISO ?? null
    }
  };
}

function normalizeGps(exif) {
  const latitude = gpsCoordinate(exif.latitude ?? exif.GPSLatitude, exif.GPSLatitudeRef);
  const longitude = gpsCoordinate(exif.longitude ?? exif.GPSLongitude, exif.GPSLongitudeRef);
  if (latitude === null || longitude === null) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

function gpsCoordinate(value, ref) {
  if (value === null || value === undefined) return null;

  let number = null;
  if (Array.isArray(value)) {
    const [degrees, minutes = 0, seconds = 0] = value.map(Number);
    if ([degrees, minutes, seconds].every(Number.isFinite)) {
      number = Math.abs(degrees) + (minutes / 60) + (seconds / 3600);
      if (degrees < 0) number *= -1;
    }
  } else {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) number = parsed;
  }

  if (number === null) return null;
  const normalizedRef = String(ref ?? "").toUpperCase();
  if (normalizedRef === "S" || normalizedRef === "W") return -Math.abs(number);
  return number;
}

export function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatNumber(value, suffix = "") {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  return `${Number.isInteger(number) ? number : number.toFixed(1)}${suffix}`;
}

export function formatShutter(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  if (number >= 1) return `${formatNumber(number)}s`;
  return `1/${Math.round(1 / number)}s`;
}
