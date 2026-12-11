import React, { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Entry, names, newEntry, Provider, removeEntry, saveEntry, Settings, settings } from "../services/modelSettings";

export function ModelSettings({ onSaved }: { onSaved: () => void }) {
  const [open, show] = useState(false);
  const [entries, setEntries] = useState<Settings>([]);
  const [draft, edit] = useState<Entry | null>(null);
  const [busy, setBusy] = useState(true);
  useEffect(() => { settings().then(setEntries).catch(() => Alert.alert("Could not read model settings"))
    .finally(()=>setBusy(false)); }, []);
  async function commit(action: () => Promise<Settings>) {
    setBusy(true);
    try { setEntries(await action()); edit(null); onSaved(); }
    catch (error) { Alert.alert("Model settings", error instanceof Error ? error.message : "Could not update model settings."); }
    finally { setBusy(false); }
  }
  function button(label:string, action:()=>void, selected=false) {
    return <Pressable key={label} accessibilityRole="button" disabled={busy} onPress={action}
      style={[styles.button,selected && styles.selected]}><Text style={[styles.action,selected && styles.white]}>{label}</Text></Pressable>;
  }
  function field(key:"key"|"base"|"model"|"transcription",label:string) {
    if (!draft) return null;
    return <View><Text>{label}</Text><TextInput accessibilityLabel={label} style={styles.input}
      value={draft[key]} secureTextEntry={key==="key"} autoCorrect={false} autoCapitalize="none"
      onChangeText={value=>edit({...draft,[key]:value})} /></View>;
  }
  return <View style={styles.panel}>
    {button(open ? "Close model manager" : "Manage AI models",()=>{show(!open); edit(null);})}
    {open && <>
      <Text>The app finds available models and tries up to four per entry before using the next entry. Adding a provider allows it to receive lecture audio or text for the steps you enable.</Text>
      {entries.map((entry,i)=><View key={entry.id} style={styles.item}>
        <Text style={styles.title}>{i+1}. {names[entry.provider]}{entry.key.length > 4 ? "  ****" + entry.key.slice(-4) : ""}</Text>
        <Text>{entry.provider==="local" && !entry.base ? "Set up local endpoint" : "Automatic model selection"}</Text>
        <Text>{[entry.audio && entry.provider !== "claude" && "Transcription", entry.notes && "Study materials"].filter(Boolean).join(" · ") || "No tasks enabled"}</Text>
        <View style={styles.row}>{button("Edit",()=>edit({...entry}))}{button("Remove",()=>Alert.alert("Remove this entry?",names[entry.provider],[
          {text:"Cancel"},{text:"Remove",style:"destructive",onPress:()=>void commit(()=>removeEntry(entries,entry.id))}]))}</View>
      </View>)}
      {!draft ? button("Add key or local setup",()=>edit(newEntry("local")),true) : <View style={styles.form}>
        <Text style={styles.title}>{entries.some(e=>e.id===draft.id) ? "Edit entry" : "Add entry"}</Text>
        {!entries.some(e=>e.id===draft.id) && <View style={styles.row}>{(Object.keys(names) as Provider[]).map(p=>
          button(names[p],()=>edit(newEntry(p,draft.id)),draft.provider===p))}</View>}
        {draft.provider==="local" && field("base","Local API base URL (including /v1)")}
        {field("key",draft.provider==="local" ? "API key (optional)" : "API key")}
        <View style={styles.row}>
          {draft.provider!=="claude" && button("Transcription",()=>edit({...draft,audio:!draft.audio}),draft.audio)}
          {button("Study materials",()=>edit({...draft,notes:!draft.notes}),draft.notes)}
        </View>
        <View style={styles.row}>{button("Save entry",()=>void commit(()=>saveEntry(entries,{...draft,key:draft.key.trim(),base:draft.base.trim()})),true)}
          {button("Cancel",()=>edit(null))}</View>
      </View>}
    </>}
  </View>;
}
const styles=StyleSheet.create({
 panel:{padding:14,gap:12,backgroundColor:"white",borderRadius:16,marginBottom:12},
 item:{paddingVertical:8,borderBottomWidth:1,borderColor:"#eeeaf5",gap:4}, title:{fontWeight:"700",color:"#302844"},
 form:{gap:10}, row:{flexDirection:"row",flexWrap:"wrap",gap:6}, button:{backgroundColor:"#f0ecf9",borderRadius:8,padding:9},
 selected:{backgroundColor:"#5841a8"},action:{fontWeight:"600",color:"#513c94"},white:{color:"white"},
 input:{padding:8,borderBottomWidth:1,borderColor:"#aaa5b8"}
});
