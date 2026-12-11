import { ClassRecording } from "../types";
import { changeRecordings, loadRecordings } from "./recordingStore";
import { settings } from "./modelSettings";
import { EntriesExhausted, transcribe } from "./directModels";

import { lectureMaterials } from "./lectureMaterials";

async function run(force: boolean) {

  for (const row of await loadRecordings()) {
    if (row.importedNotes) {
      if (row.status !== "SYNCED") {
        await changeRecordings(rows => rows.map(item => item.id === row.id ? {
          ...item,status:"SYNCED",syncProgress:100,syncMessage:undefined,
          retryAfter:undefined,syncFailures:undefined,lastError:undefined,
        } : item));
      }
      continue;
    }
    if (row.status === "SYNCED" || (!force && (row.retryAfter ?? 0) > Date.now())) continue;
    const save = async (patch: Partial<ClassRecording>) => {
      await changeRecordings(rows => rows.map(item => item.id === row.id ? { ...item, ...patch } : item));
    };
    try {
      const config = await settings();
      let transcript = row.transcript;
      await save({ status:"SYNCING", lastError:undefined, retryAfter:undefined,
        syncProgress:row.syncProgress ?? 5, syncMessage:row.transcriptionDone ? "Generating study materials" : "Transcribing with configured audio models" });
      if (!row.transcriptionDone || !transcript) {
        const dialogue = await transcribe(config,row,save);
        if (!dialogue.length) throw new Error("No speech detected. Play the recording to check its audio.");
        transcript = dialogue.map(t => t.speaker_name + ": " + t.text).join("\n");
        const speakers = [...new Map(dialogue.map(t => [t.speaker_id, {
          id:t.speaker_id, display_name:t.speaker_name, is_named:false
        }])).values()];
        await save({transcript, dialogue, speakers, transcriptionDone:true, runningFile:undefined,
          syncProgress:75, syncMessage:"Generating notes and revision questions"});
      }
      const materials = await lectureMaterials(config,transcript,row.noteSections ?? [],save);
      await save({materials,noteSections:undefined,syncFailures:undefined,status:"SYNCED",syncProgress:100,syncMessage:"Study materials ready"});
    } catch (error) {
      const transient = error instanceof EntriesExhausted ? error.retryable :
        error instanceof TypeError || (error instanceof Error && /network|offline|timed? ?out|abort|connection|internet/i.test(error.message));
      const failures = (force ? 0 : row.syncFailures ?? 0) + 1;
      const retry = transient && failures <= 4;
      const delaySeconds = retry ? 30 * 2 ** (failures - 1) : 0;
      await save({status:"PENDING_SYNC", lastError:error instanceof Error ? error.message : "Processing interrupted.",
        syncFailures:failures,
        syncMessage:retry ? `Retrying in ${delaySeconds}s` : "Check AI models, then tap Sync now",
        retryAfter:retry ? Date.now() + delaySeconds * 1000 : Number.MAX_SAFE_INTEGER});
    }
  }
}

let active: Promise<void> | undefined;
let again = false;
let forceNext = false;
export function syncPendingRecordings(force = true): Promise<void> {
  again = true;
  forceNext ||= force;
  if (!active) active = (async () => {
    try {
      while (again) {
        again = false;
        const forced = forceNext;
        forceNext = false;
        await run(forced);
      }
    } finally { active = undefined; }
  })();
  return active;
}
