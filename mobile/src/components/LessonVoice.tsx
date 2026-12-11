import React, { useEffect, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { narrationText, NoteNarration, NoteTab } from "../services/noteNarration";
import { StudyMaterials } from "../types";

type Props = { lecture:string; materials:StudyMaterials; tab:NoteTab; beforePlay:()=>void; disabled:boolean };

export function LessonVoice({lecture,materials,tab,beforePlay,disabled}:Props) {
  const text = narrationText(materials,tab);
  const session = useRef<NoteNarration | null>(null);
  const width = useRef(0);
  const [state,update] = useState({offset:0,playing:false,ready:false});
  useEffect(()=>{
    update({offset:0,playing:false,ready:false});
    const voice = new NoteNarration(text,lecture,tab,(offset,playing)=>update({offset,playing,ready:true}),
      ()=>Alert.alert("Voice playback unavailable","Check the device speech settings."));
    session.current = voice;
    void voice.restore();
    return ()=>{ voice.close(); session.current = null; };
  },[text,lecture,tab]);
  const locked = disabled || !state.ready || !text.length;
  const progress = text.length ? Math.min(100,Math.round(state.offset*100/text.length)) : 0;
  function toggle() {
    if (state.playing) void session.current?.pause();
    else { beforePlay(); void session.current?.play(); }
  }
  return <View style={styles.card}>
    <Text style={styles.title}>{tab} voice note</Text>
    <View style={styles.row}>
      <Pressable disabled={locked} accessibilityRole="button" accessibilityLabel={state.playing ? "Pause narration" : "Play narration"}
        onPress={toggle} style={styles.play}><Text style={styles.playText}>{state.playing ? "Pause" : state.offset===text.length ? "Replay" : state.offset ? "Resume" : "Play"}</Text></Pressable>
      <Pressable disabled={locked} accessible accessibilityRole="adjustable" accessibilityLabel="Narration position"
        accessibilityValue={{min:0,max:100,now:progress}} accessibilityActions={[{name:"increment"},{name:"decrement"}]}
        onAccessibilityAction={e=>session.current?.skip(e.nativeEvent.actionName==="increment" ? 1 : -1)}
        onLayout={e=>{width.current=e.nativeEvent.layout.width;}}
        onPress={e=>{if (width.current) session.current?.seek(e.nativeEvent.locationX/width.current);}}
        style={styles.seek}>
        <View pointerEvents="none" style={styles.track}><View style={[styles.fill,{width:`${progress}%`}]}/></View>
      </Pressable>
      <Text style={styles.percent}>{progress}%</Text>
    </View>
    <View style={styles.row}>{([-1,1] as const).map(direction=><Pressable key={direction} accessibilityRole="button"
      disabled={locked} onPress={()=>session.current?.skip(direction)} style={styles.skip}><Text style={styles.action}>
        {direction<0 ? "Rewind" : "Forward"} one passage
      </Text></Pressable>)}</View>
  </View>;
}
const styles=StyleSheet.create({
  card:{padding:12,marginVertical:8,backgroundColor:"#f1eefb",borderRadius:14,gap:4},
  row:{flexDirection:"row",alignItems:"center",gap:10},title:{fontWeight:"700",color:"#382f55"},
  play:{backgroundColor:"#5945a8",paddingHorizontal:12,paddingVertical:10,borderRadius:18},playText:{color:"white",fontWeight:"700"},
  seek:{flex:1,justifyContent:"center",height:44},track:{height:6,borderRadius:3,backgroundColor:"#d5cfea"},
  fill:{height:6,borderRadius:3,backgroundColor:"#6850b5"},percent:{color:"#483e61",fontVariant:["tabular-nums"]},
  skip:{paddingVertical:8},action:{color:"#513c94",fontWeight:"600"}
});
