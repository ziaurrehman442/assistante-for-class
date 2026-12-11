import * as SecureStore from "expo-secure-store";

export type Provider = "local" | "gemini" | "openai" | "claude";
export type Entry = {
  id: string; provider: Provider; key: string; model: string; base: string;
  transcription: string; audio: boolean; notes: boolean;
};
export type Settings = Entry[];
export const names = { local:"Local", gemini:"Gemini", openai:"OpenAI", claude:"Claude" };
const models = { local:"qwen2.5:3b", gemini:"gemini-2.5-flash", openai:"gpt-4o-mini", claude:"claude-sonnet-4-6" };
const legacyKey = "lecture.models.v1";
const indexKey = "lecture.models.v2";
const entryKey = (id: string) => indexKey + "." + id;

export function newEntry(provider: Provider, id = Date.now().toString(36) + Math.random().toString(36).slice(2)): Entry {
  return { id, provider, key:"", model:models[provider], base:provider === "local" ? process.env.EXPO_PUBLIC_LOCAL_MODEL_URL ?? "" : "",
    transcription:provider === "openai" ? "gpt-4o-transcribe-diarize" : "", audio:provider !== "claude", notes:true };
}

export function validate(entry: Entry) {
  if (entry.provider === "local") {
    if (!/^https?:\/\/[^\s/?#@]+(?:\/[^\s?#]*)?$/i.test(entry.base.trim())) throw new Error("Enter the local model API base URL.");
  } else if (!entry.key.trim()) throw new Error("Enter an API key.");
  if (!entry.audio && !entry.notes) throw new Error("Select transcription or study materials.");
}

let initializing: Promise<Settings> | undefined;
async function read(): Promise<Settings> {
  const index = await SecureStore.getItemAsync(indexKey);
  if (index) {
    const ids: string[] = JSON.parse(index);
    return Promise.all(ids.map(async id => {
      const raw = await SecureStore.getItemAsync(entryKey(id));
      if (!raw) throw new Error("Could not read a saved model entry.");
      return JSON.parse(raw) as Entry;
    }));
  }
  const entries: Settings = [];
  const raw = await SecureStore.getItemAsync(legacyKey);
  const old = raw && JSON.parse(raw);
  for (const provider of ["local","gemini","claude"] as const) {
    const tokens: string[] = (old?.[provider + "Keys"] ?? "").split(/[,\n]/).map((k:string)=>k.trim()).filter(Boolean);
    if (provider === "local" && !tokens.length) tokens.push("");
    for (const token of tokens) {
      const entry = newEntry(provider);
      entry.key = token;
      if (old) {
        entry.model = old[provider] || entry.model;
        entry.audio = old.audio === provider;
        entry.notes = old.notes === provider;
        if (provider === "local") { entry.base = old.base || entry.base; entry.transcription = old.transcription || ""; }
      }
      entries.push(entry);
    }
  }
  for (const entry of entries) await SecureStore.setItemAsync(entryKey(entry.id),JSON.stringify(entry));
  await writeIndex(entries);
  if (raw) await SecureStore.deleteItemAsync(legacyKey);
  return entries;
}
export function settings(): Promise<Settings> {
  if (!initializing) initializing = read().finally(()=>{ initializing = undefined; });
  return initializing;
}
function writeIndex(entries: Settings) {
  return SecureStore.setItemAsync(indexKey,JSON.stringify(entries.map(e=>e.id)));
}
export async function saveEntry(entries: Settings, entry: Entry) {
  validate(entry);
  await SecureStore.setItemAsync(entryKey(entry.id),JSON.stringify(entry));
  const next = entries.some(e=>e.id === entry.id) ? entries.map(e=>e.id === entry.id ? entry : e) : [...entries,entry];
  await writeIndex(next);
  return next;
}
export async function removeEntry(entries: Settings,id: string) {
  const next = entries.filter(e=>e.id !== id);
  await writeIndex(next);
  await SecureStore.deleteItemAsync(entryKey(id));
  return next;
}
