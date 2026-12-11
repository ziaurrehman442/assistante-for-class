import { Directory, File, FileHandle, FileMode, Paths } from "expo-file-system";
import { getDocumentAsync } from "expo-document-picker";
import { Platform } from "react-native";
import { ClassRecording, SubjectFolder } from "../types";
import { isObject, isSpeakerTurn, isStudyMaterials } from "./apiTypes";
import { changeRecordings, createRecordingPath, loadRecordings, loadSubjectFolders, mergeSubjectFolders, prepareRecordingDirectory } from "./recordingStore";

type Asset = { extension: string; size: number };
type Packed = {row: ClassRecording; audio?: Asset; notes?: Asset};
const signature = "class-notes-backup-v1";
function describe(uri: string): Asset {
  const file = new File(uri);
  if (!file.exists) throw new Error("A saved lecture file is missing.");
  return {extension:file.extension.toLowerCase().replace(/^\./,""),size:file.size};
}
async function transfer(reader: FileHandle, writer: FileHandle, size: number) {
  while (size > 0) {
    const bytes = await reader.readBytes(Math.min(size,1024*1024));
    if (!bytes.length) throw new Error("Incomplete backup file.");
    await writer.writeBytes(bytes);
    size -= bytes.length;
  }
}
export async function exportLibrary() {
  const folders = await loadSubjectFolders();
  const rows = await loadRecordings();
  if (!rows.length && !folders.length) throw new Error("There are no saved lectures or folders to back up.");
  const packed = rows.map(row => ({
    row:{...row,uri:"",runningFile:undefined,processingJobId:undefined,
      importedNotes:row.importedNotes && {...row.importedNotes,uri:""}},
    audio:row.uri ? describe(row.uri) : undefined,
    notes:row.importedNotes ? describe(row.importedNotes.uri) : undefined,
  }));
  const header = new TextEncoder().encode(JSON.stringify({signature,folders,packed}));
  const directory = await Directory.pickDirectoryAsync();
  const file = directory.createFile("ClassNotes-" + Date.now() + ".classnotes","application/octet-stream");
  try {
    const writer = file.open(FileMode.WriteOnly);
    try {
      const prefix = new Uint8Array(4);
      new DataView(prefix.buffer).setUint32(0,header.length);
      await writer.writeBytes(prefix);
      await writer.writeBytes(header);
      for (const [index,row] of rows.entries()) {
        for (const [uri,asset] of [[row.uri,packed[index].audio],[row.importedNotes?.uri,packed[index].notes]] as const) {
          if (!uri || !asset) continue;
          const reader = new File(uri).open(FileMode.ReadOnly);
          try { await transfer(reader,writer,asset.size); } finally { reader.close(); }
        }
      }
    } finally { writer.close(); }
  } catch(error) { file.delete(); throw error; }
  return rows.length;
}

function validAsset(asset: unknown): asset is Asset {
  return isObject(asset) && typeof asset.extension === "string" && /^[a-z0-9]{1,8}$/.test(asset.extension)
    && typeof asset.size === "number" && Number.isSafeInteger(asset.size) && asset.size >= 0;
}
function validFolder(s: unknown): s is SubjectFolder {
  return isObject(s) && typeof s.id === "string" && typeof s.name === "string" && typeof s.createdAt === "string";
}
function validItem(p: unknown): p is Packed {
  if (!isObject(p) || !isObject(p.row)) return false;
  const r = p.row;
  return typeof r.id === "string" && typeof r.title === "string" && typeof r.createdAt === "string" &&
    typeof r.durationSeconds === "number" && r.durationSeconds >= 0 &&
    (r.transcript === undefined || typeof r.transcript === "string") &&
    (r.dialogue === undefined || (Array.isArray(r.dialogue) && r.dialogue.every(isSpeakerTurn))) &&
    (r.speakers === undefined || (Array.isArray(r.speakers) && r.speakers.every(s=>isObject(s) && typeof s.id === "string" && typeof s.display_name === "string"))) &&
    (r.materials === undefined || isStudyMaterials(r.materials)) &&
    (r.noteSections === undefined || (Array.isArray(r.noteSections) && r.noteSections.every(isStudyMaterials))) &&
    (p.audio === undefined || validAsset(p.audio)) &&
    (p.notes === undefined ? r.importedNotes === undefined : validAsset(p.notes) && isObject(r.importedNotes) &&
      typeof r.importedNotes.name === "string" && typeof r.importedNotes.mime === "string" &&
      (r.importedNotes.text === undefined || typeof r.importedNotes.text === "string")) &&
    (!!p.audio || !!p.notes);
}
export async function restoreLibrary() {
  const picked = await getDocumentAsync({type:"*/*",copyToCacheDirectory:Platform.OS !== "android"});
  if (picked.canceled) return;
  const source = new File(picked.assets[0].uri);
  const file = new File(Paths.cache,"ClassNotes-restore-"+Date.now()+"-"+Math.random().toString(36).slice(2)+".classnotes");
  const created: File[] = [];
  let reader: FileHandle | undefined;
  try {
    await source.copy(file);
    const backupReader = file.open(FileMode.ReadOnly);
    reader = backupReader;
    const prefix = await backupReader.readBytes(4);
    if (prefix.length !== 4) throw new Error("Invalid backup file.");
    const length = new DataView(prefix.buffer,prefix.byteOffset,4).getUint32(0);
    if (!length || length > file.size-4) throw new Error("Select a Class Notes backup.");
    const manifest = JSON.parse(new TextDecoder().decode(await backupReader.readBytes(length)));
    const folders: SubjectFolder[] = manifest.folders;
    const items: Packed[] = manifest.packed;
    if (manifest.signature !== signature || !Array.isArray(folders) || !folders.every(validFolder) ||
        !Array.isArray(items) || !items.every(validItem) ||
        items.reduce((total,item)=>total+(item.audio?.size??0)+(item.notes?.size??0),length+4) !== file.size)
      throw new Error("Invalid or incomplete Class Notes backup.");
    await prepareRecordingDirectory();
    const known = new Set((await loadRecordings()).map(r=>r.id));
    const additions: ClassRecording[] = [];
    for (const {row,audio,notes} of items) {
      if (known.has(row.id)) {
        backupReader.offset = (backupReader.offset ?? 0) + (audio?.size ?? 0) + (notes?.size ?? 0);
        continue;
      }
      known.add(row.id);
      const base = createRecordingPath(Date.now()+"-"+Math.random().toString(36).slice(2)).slice(0,-4);
      async function extract(asset: Asset, suffix: string) {
        const target = new File(base+suffix+"."+asset.extension);
        target.create();
        created.push(target);
        const writer = target.open(FileMode.WriteOnly);
        try { await transfer(backupReader,writer,asset.size); } finally { writer.close(); }
        return target.uri;
      }
      additions.push({...row,uri:audio ? await extract(audio,"-audio") : "",
        importedNotes:notes && row.importedNotes ? {...row.importedNotes,uri:await extract(notes,"-notes")} : undefined,
        runningFile:undefined,processingJobId:undefined,retryAfter:undefined,syncFailures:undefined,lastError:undefined,
        status:row.materials || notes ? "SYNCED" : "PENDING_SYNC"});
    }
    await mergeSubjectFolders(folders);
    await changeRecordings(rows=>[...additions.filter(a=>!rows.some(r=>r.id===a.id)),...rows]);
    return additions.length;
  } catch(error) {
    for (const f of created) if (f.exists) f.delete();
    throw error;
  } finally {
    reader?.close();
    if (file.exists) file.delete();
  }
}
