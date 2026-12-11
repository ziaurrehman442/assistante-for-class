import * as Picker from "expo-document-picker";
import { File } from "expo-file-system";
import { createAudioPlayer } from "expo-audio";
import { Platform } from "react-native";
import { ClassRecording } from "../types";
import { createRecordingPath, prepareRecordingDirectory } from "./recordingStore";

export type PickedFile = Picker.DocumentPickerAsset;
const audioTypes: Record<string,string> = {m4a:"audio/mp4",mp4:"audio/mp4",mp3:"audio/mpeg",wav:"audio/wav",ogg:"audio/ogg",opus:"audio/ogg",webm:"audio/webm",aac:"audio/aac",flac:"audio/flac"};
const noteTypes: Record<string,string> = {pdf:"application/pdf",txt:"text/plain",md:"text/markdown",docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",doc:"application/msword"};
export function fileExtension(name: string) {
  return name.split(".").pop()?.toLowerCase().match(/^[a-z0-9]{1,8}$/)?.[0] ?? "";
}
export async function pickLectureFile(kind: "audio" | "notes") {
  const types = kind === "audio" ? audioTypes : noteTypes;
  const result = await Picker.getDocumentAsync({type:kind === "audio" ? ["audio/*","video/mp4","video/webm"] : ["*/*"],copyToCacheDirectory:Platform.OS !== "android"});
  if (result.canceled) return;
  const asset = result.assets[0];
  if (!Object.hasOwn(types,fileExtension(asset.name))) throw new Error("Supported files: " + Object.keys(types).join(", "));
  return asset;
}
async function duration(uri: string) {
  const player = createAudioPlayer(uri);
  try {
    for (let i=0; i<150; i++) {
      if (player.isLoaded && Number.isFinite(player.duration) && player.duration > 0) return Math.ceil(player.duration);
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw new Error("Could not read the duration. Check that the audio plays on this phone.");
  } finally { player.remove(); }
}
export async function storeImport(subjectId: string, audio?: PickedFile, notes?: PickedFile): Promise<ClassRecording> {
  const source = notes ?? audio;
  if (!source) throw new Error("Choose an audio or notes file.");
  await prepareRecordingDirectory();
  const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  const base = createRecordingPath(id).slice(0,-4);
  const created: File[] = [];
  async function copy(asset: PickedFile, suffix: string) {
    const target = new File(base + suffix + "." + fileExtension(asset.name));
    created.push(target);
    await new File(asset.uri).copy(target);
    return target;
  }
  try {
    const voice = audio && await copy(audio,"-audio");
    const doc = notes && await copy(notes,"-notes");
    const ext = notes && fileExtension(notes.name);
    const shouldProcessAudio = !!voice && !doc;
    return {id,subjectId,title:source.name.replace(/\.[^.]+$/,""),createdAt:new Date().toISOString(),
      uri:voice?.uri ?? "",audioMime:audio && audioTypes[fileExtension(audio.name)],
      durationSeconds:voice ? await duration(voice.uri) : 0,status:shouldProcessAudio ? "PENDING_SYNC" : "SYNCED",
      syncProgress:shouldProcessAudio ? 0 : 100,transcriptionDone:false,
      importedNotes:notes && doc && ext ? {name:notes.name,uri:doc.uri,mime:noteTypes[ext]} : undefined};
  } catch(error) {
    for (const file of created) if (file.exists) file.delete();
    throw error;
  }
}
