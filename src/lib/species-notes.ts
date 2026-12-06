import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

export type SpeciesNote = {
  wikipedia_url?: string | null;
  summary?: string | null;
  season?: string | null;
  habitat?: string | null;
  features?: string | null;
  behavior?: string | null;
  similar_species?: string | null;
  conservation?: string | null;
  status?: "draft" | "reviewed" | "needs_check" | "no_info";
  sources?: { title?: string | null; url: string }[];
  ai_generated?: boolean;
  reviewed?: boolean;
};

const notesPath = path.join(process.cwd(), "data", "species-notes.yml");

export const speciesNotes = loadSpeciesNotes();

export function speciesNoteFor(name: string): SpeciesNote | null {
  return speciesNotes[name] ?? null;
}

function loadSpeciesNotes(): Record<string, SpeciesNote> {
  if (!fs.existsSync(notesPath)) return {};
  const source = fs.readFileSync(notesPath, "utf8");
  return YAML.parse(source) ?? {};
}
