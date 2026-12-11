import React, { useState } from "react";
import { Alert, Button, Text, View } from "react-native";
import { pickLectureFile, PickedFile, storeImport } from "../services/lectureImport";
import { exportLibrary, restoreLibrary } from "../services/libraryBackup";
import { changeRecordings } from "../services/recordingStore";

export function LibraryFiles({subjectId, onChanged}: {subjectId?:string; onChanged:(id?:string)=>void}) {
  const [audio,setAudio] = useState<PickedFile>();
  const [notes,setNotes] = useState<PickedFile>();
  const [busy,setBusy] = useState(false);
  const [open,setOpen] = useState(false);
  async function run(action:()=>Promise<void>) {
    setBusy(true);
    try { await action(); }
    catch(error) {
      if (!/cancel/i.test(String(error))) Alert.alert("Lecture files",error instanceof Error ? error.message : "File operation failed.");
    } finally { setBusy(false); }
  }
  async function save() {
    if (!subjectId) return;
    const row = await storeImport(subjectId,audio,notes);
    await changeRecordings(rows=>[row,...rows]);
    setAudio(undefined); setNotes(undefined); setOpen(false);
    onChanged(row.id);
  }
  return <View style={{gap:8,marginVertical:8}}>
    <Button title={open ? "Close lecture files" : "Import or back up lectures"} disabled={busy} onPress={()=>setOpen(!open)} />
    {open && <>
      {subjectId && <>
        <Button title={audio ? "Change audio" : "Choose audio"} disabled={busy} onPress={()=>void run(async()=>{const a=await pickLectureFile("audio"); if(a)setAudio(a);})} />
        {audio && <Text onPress={()=>!busy && setAudio(undefined)}>{audio.name} · Remove</Text>}
        <Button title={notes ? "Change notes" : "Choose notes"} disabled={busy} onPress={()=>void run(async()=>{const n=await pickLectureFile("notes"); if(n)setNotes(n);})} />
        {notes && <Text onPress={()=>!busy && setNotes(undefined)}>{notes.name} · Remove</Text>}
        <Button title="Save to selected folder" disabled={busy || !(audio || notes)} onPress={()=>void run(save)} />
      </>}
      <Button title="Back up library to phone" disabled={busy} onPress={()=>void run(async()=>{
        const count=await exportLibrary(); Alert.alert("Backup saved",count+" lectures saved to the folder you chose.");
      })} />
      <Button title="Restore library from phone" disabled={busy} onPress={()=>void run(async()=>{
        const count=await restoreLibrary();
        if(count!==undefined){onChanged(); Alert.alert("Library restored",count+" lectures added.");}
      })} />
    </>}
  </View>;
}
