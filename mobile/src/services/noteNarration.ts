import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Speech from "expo-speech";
import { StudyMaterials } from "../types";

export type NoteTab = "Detailed Notes" | "Short Notes";

export function narrationText(materials: StudyMaterials, tab: NoteTab) {
  const notes = materials.detailed_class_notes;
  const lines = tab === "Short Notes" ? materials.easy_notes : [
    ...notes.main_topics, ...notes.definitions, ...notes.teacher_explanations,
    ...(notes.examples ?? []).map(e => e.topic + ". " + e.text),
  ];
  return lines.map(line => line.trim()).filter(Boolean).join("\n");
}

let stopPending: Promise<void> = Promise.resolve();
let active: NoteNarration | undefined;
let writes: Promise<void> = Promise.resolve();

export function pauseNoteVoice() {
  return active ? active.pause() : stopPending;
}

export class NoteNarration {
  private offset = 0;
  private token = 0;
  private playing = false;
  private ready = false;
  private closed = false;
  private lastSave = 0;
  private readonly key: string;
  private readonly spans: {start:number; end:number}[] = [];

  constructor(private text: string, lecture: string, tab: NoteTab,
    private changed: (offset:number, playing:boolean) => void,
    private failed: () => void) {
    let hash = 2166136261;
    for (let i=0;i<text.length;i++) hash = Math.imul(hash ^ text.charCodeAt(i),16777619);
    this.key = `@class-notes/voice/${lecture}/${tab}/${hash >>> 0}`;
    // Keep utterances short even on engines that only report utterance completion.
    for (const match of text.matchAll(/[^\n.!?。！？۔؟]{1,220}(?:[.!?。！？۔؟]+|\s|$)|[^\n]{1,220}/gu)) {
      const start = match.index + match[0].length - match[0].trimStart().length;
      const end = match.index + match[0].trimEnd().length;
      if (end > start) this.spans.push({start,end});
    }
  }

  async restore() {
    await writes;
    const saved = Number(await AsyncStorage.getItem(this.key).catch(()=>null));
    if (this.closed) return;
    this.offset = Number.isFinite(saved) ? Math.max(0,Math.min(this.text.length,saved)) : 0;
    this.ready = true;
    this.changed(this.offset,false);
  }

  private bookmark() {
    const position = String(this.offset);
    writes = writes.then(()=>AsyncStorage.setItem(this.key,position)).catch(()=>{});
    this.lastSave = Date.now();
  }

  pause() {
    this.token++;
    if (active === this) {
      active = undefined;
      stopPending = stopPending.then(()=>Speech.stop()).catch(()=>{});
    }
    this.playing = false;
    if (this.ready) this.bookmark();
    if (!this.closed) this.changed(this.offset,false);
    return stopPending;
  }

  close() {
    this.closed = true;
    void this.pause();
  }

  async play() {
    if (this.closed || !this.ready || !this.spans.length || this.playing) return;
    if (active) void active.pause();
    if (this.offset >= this.text.length) this.offset = 0;
    active = this;
    this.playing = true;
    const token = ++this.token;
    this.changed(this.offset,true);
    await stopPending;
    if (token === this.token) this.speak(token);
  }

  private speak(token:number) {
    if (token !== this.token || this.closed) return;
    const span = this.spans.find(s => s.end > this.offset);
    if (!span) {
      this.offset = this.text.length;
      void this.pause();
      return;
    }
    const start = Math.max(span.start,this.offset);
    this.offset = start;
    const fail = () => { if (token === this.token) { void this.pause(); this.failed(); } };
    try {
      Speech.speak(this.text.slice(start,span.end),{
        onBoundary: (event: {charIndex:number}) => {
          if (token !== this.token || !Number.isFinite(event.charIndex)) return;
          this.offset = Math.min(span.end,start+event.charIndex);
          this.changed(this.offset,true);
          if (Date.now()-this.lastSave > 5000) this.bookmark();
        },
        onDone: () => {
          if (token !== this.token) return;
          this.offset = span.end;
          this.changed(this.offset,true);
          if (Date.now()-this.lastSave > 5000) this.bookmark();
          this.speak(token);
        },
        onStopped: () => { if (token === this.token) void this.pause(); },
        onError: fail,
      });
    } catch { fail(); }
  }

  seek(fraction:number) {
    if (!this.ready || this.closed) return;
    let offset = Math.round(Math.max(0,Math.min(1,fraction))*this.text.length);
    while (offset > 0 && offset < this.text.length && !/\s/.test(this.text[offset-1]) && !/\s/.test(this.text[offset])) offset--;
    this.move(offset);
  }

  skip(direction:-1|1) {
    if (!this.ready || this.closed) return;
    const current = this.spans.findIndex(span=>span.end > this.offset);
    const index = current < 0 ? this.spans.length : current;
    this.move(this.spans[Math.max(0,index+direction)]?.start ?? this.text.length);
  }

  private move(offset:number) {
    const resume = this.playing;
    if (resume) void this.pause();
    this.offset = offset;
    this.bookmark();
    this.changed(offset,false);
    if (resume && offset < this.text.length) void this.play();
  }
}
