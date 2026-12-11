const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// Load the mobile services with native storage, audio upload, and HTTP replaced
// at their boundaries. A new queue module simulates an app restart.
function service(name, dependencies = {}) {
  const filename = path.join(__dirname, "../src/services", name + ".ts");
  const js = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const fileSystem = dependencies["expo-file-system/legacy"];
  if (fileSystem?.uploadAsync) {
    fileSystem.FileSystemSessionType = {FOREGROUND:0};
    fileSystem.createUploadTask = (...args) => ({uploadAsync:()=>fileSystem.uploadAsync(...args)});
  }
  const exports = {};
  new Function("exports", "require", js)(exports, id => {
    if (!(id in dependencies)) throw Error("Unexpected dependency " + id);
    return dependencies[id];
  });
  return exports;
}
function sampleMaterials(topic) {
  const qa = Array.from({length:15}, (_,i)=>({topic,question:"Question "+i,answer:"Answer "+i}));
  return { detailed_class_notes:{main_topics:[topic],definitions:[],teacher_explanations:[topic],
    examples:[{topic,text:"Example "+topic,source:"added",short_note:"Summary"}],qa},
    easy_notes:[topic+": Summary"], revision_quiz:{mcqs:[],conceptual_questions:Array.from({length:10},(_,i)=>"Quiz "+i)} };
}
test("a local transcript survives a disconnect and Claude rotates rejected keys on resume", async t => {
  let rows = [{ id:"r1", uri:"file:///lecture.m4a", status:"PENDING_SYNC", durationSeconds:80 }];
  let uploads = 0;
  const settings = service("modelSettings", { "expo-secure-store":{} });
  const config = [
    {...settings.newEntry("local"),base:"http://localhost/v1",transcription:"speech",notes:false},
    ...["first","second"].map(key=>({...settings.newEntry("claude"),key})),
  ];
  settings.settings = async () => config;
  const direct = service("directModels", { "./modelSettings":settings, "./apiTypes":service("apiTypes"),
    "expo-file-system/legacy":{ FileSystemUploadType:{MULTIPART:1}, uploadAsync:async url => {
      uploads++;
      assert.equal(url,"http://localhost/v1/audio/transcriptions");
      return {status:200,body:JSON.stringify({segments:[{speaker:"a",text:"Hello",start:0,end:1},
        {speaker:"b",text:"Good morning",start:2,end:4}]})};
    } }
  });
  const store = {loadRecordings:async () => rows,changeRecordings:async change => {rows = change(rows);}};
  const queue = () => service("syncService",{"./modelSettings":settings,"./directModels":direct,"./lectureMaterials":service("lectureMaterials",{"./directModels":direct}),"./recordingStore":store});
  let online = false;
  const attemptedKeys = [];
  const material = sampleMaterials("Greetings");
  t.mock.method(global,"fetch",async (url,options) => {
    if (url.includes("/models")) return Response.json({data:[{id:url.includes("localhost") ? "speech" : "claude-sonnet"}]});
    assert.equal(url,"https://api.anthropic.com/v1/messages");
    assert.match(options.body,/Person 2: Good morning/);
    if (!online) throw new TypeError("network unavailable");
    attemptedKeys.push(options.headers["x-api-key"]);
    if (attemptedKeys.length === 1) return new Response(null,{status:401});
    return Response.json({content:[{type:"text",text:JSON.stringify(material)}]});
  });
  await queue().syncPendingRecordings();
  assert.equal(rows[0].transcriptionDone,true);
  assert.equal(rows[0].syncProgress,75);
  assert.equal(rows[0].status,"PENDING_SYNC");
  online = true;
  await queue().syncPendingRecordings();
  assert.deepEqual(attemptedKeys,["first","second"]);
  assert.equal(uploads,1);
  assert.equal(rows[0].syncProgress,100);
  assert.deepEqual(rows[0].materials,material);
});


test("background sync backs off and pauses after repeated notes failures", async t => {
  let now = Date.now();
  t.mock.method(Date,"now",()=>now);
  let rows = [{id:"r1",status:"PENDING_SYNC",transcript:"Saved words",transcriptionDone:true,syncProgress:75}];
  const store = {loadRecordings:async()=>rows,changeRecordings:async change=>{ rows=change(rows); }};
  class EntriesExhausted extends Error { retryable = true; }
  let attempts = 0;
  const queue = service("syncService",{"./recordingStore":store,"./modelSettings":{settings:async()=>[]},
    "./directModels":{EntriesExhausted},"./lectureMaterials":{lectureMaterials:async()=>{
      attempts++;
      if (attempts <= 5) throw new EntriesExhausted("HTTP 503");
      return sampleMaterials("Recovered");
    }}});
  for (const delay of [30,60,120,240]) {
    await queue.syncPendingRecordings(false);
    assert.equal(rows[0].retryAfter,now+delay*1000);
    await queue.syncPendingRecordings(false);
    now += delay*1000;
  }
  await queue.syncPendingRecordings(false);
  await queue.syncPendingRecordings(false);
  assert.equal(attempts,5);
  assert.equal(rows[0].retryAfter,Number.MAX_SAFE_INTEGER);
  await queue.syncPendingRecordings(true);
  assert.equal(rows[0].status,"SYNCED");
  assert.equal(rows[0].transcript,"Saved words");
});

test("Gemini reuses the upload and continues at the first unfinished time window", async t => {
  const config = [{id:"gemini1",provider:"gemini",audio:true,model:"test",key:"key"}];
  const row = { id:"sample", uri:"file:///lecture.m4a", durationSeconds:300 };
  let uploads = 0;
  const direct = service("directModels", {
    "./modelSettings":service("modelSettings", {"expo-secure-store":{}}),
    "./apiTypes":service("apiTypes"),
    "expo-file-system/legacy":{
      getInfoAsync:async () => ({exists:true,size:456}),
      uploadAsync:async (url, uri) => {
        assert.equal(uri, row.uri);
        assert.equal(url, "https://example.com/upload");
        uploads++;
        return {status:200,body:JSON.stringify({file:{name:"files/abc",uri:"https://example.com/file",
          expirationTime:new Date(Date.now()+3600000).toISOString()}})};
      }
    }
  });
  let offline = true;
  const windows = [];
  t.mock.method(global,"fetch",async (url,options) => {
    if (url.includes("/models?")) return Response.json({models:[{name:"models/gemini-flash",supportedGenerationMethods:["generateContent"]}]});
    if (url.includes("/upload/")) return new Response(null,{headers:{"x-goog-upload-url":"https://example.com/upload"}});
    if (url.includes("/files/")) return Response.json({state:"ACTIVE"});
    const parts = JSON.parse(options.body).contents[0].parts;
    assert.deepEqual(parts[0].fileData, { mimeType:"audio/mp4", fileUri:"https://example.com/file" });
    const prompt = parts[1].text;
    if (prompt.startsWith("Listen again")) {
      assert.ok(prompt.includes("Invented reply"));
      return Response.json({candidates:[{finishReason:"STOP",content:{parts:[{text:"[0]"}]}}]});
    }
    const start = Number(/from second (\d+)/.exec(prompt)[1]);
    windows.push(start);
    if (offline && start === 180) throw TypeError("offline");
    const turns = [{speaker:"Person 1",text:"Test",start,end:start+1},
      {speaker:"Person 2",text:"Invented reply",start:start+1,end:start+2}];
    return Response.json({candidates:[{finishReason:"STOP",content:{parts:[{text:JSON.stringify(turns)}]}}]});
  });
  const save = async patch => { Object.assign(row,patch); };
  await assert.rejects(direct.transcribe(config,row,save),/Checked 1 of 1 entries/);
  assert.equal(row.nextAudioSecond,180);
  offline = false;
  const turns = await direct.transcribe(config,row,save);
  assert.deepEqual(windows,[0,180,180]);
  assert.equal(uploads,1);
  assert.deepEqual(turns.map(turn=>turn.start),[0,180]);
});

test("long lecture notes resume from the saved section and cover the whole lecture",async () => {
  let calls = 0;
  let disconnected = true;
  const {lectureMaterials} = service("lectureMaterials",{"./directModels":{study: async (_,text) => {
    calls++;
    if (calls === 2 && disconnected) throw new Error("offline");
    const topic = text.trim()[0];
    return { detailed_class_notes:{main_topics:[topic],definitions:[],teacher_explanations:[topic],examples:sampleMaterials(topic).detailed_class_notes.examples,qa:sampleMaterials(topic).detailed_class_notes.qa.map(q=>({...q,question:topic+q.question}))},
      easy_notes:[topic],revision_quiz:{mcqs:[],conceptual_questions:Array.from({length:27},(_,i)=> topic+i)} };
  }}});
  let saved = [];
  const checkpoint = async patch => { saved = patch.noteSections; };
  const transcript = "a".repeat(5999) + " " + "b".repeat(100);
  await assert.rejects(lectureMaterials({},transcript,saved,checkpoint),/offline/);
  assert.equal(saved.length,1);
  disconnected = false;
  const notes = await lectureMaterials({},transcript,saved,checkpoint);
  assert.equal(calls,3);
  assert.deepEqual(notes.easy_notes,["a","b"]);
  assert.equal(notes.detailed_class_notes.qa.length,30);
  assert.equal(notes.detailed_class_notes.examples.length,2);
  assert.equal(notes.revision_quiz.conceptual_questions.length,54);
});

test("Android prepares in the foreground in Expo Go and recovers from a missing recording service in native builds", async () => {
  for (const [expoGo, failure, expectedModes] of [
    [true, null, [false]],
    [false, null, [true]],
    [false, "Failed to start the recording service", [true, false]],
    [false, "Microphone in use", [true]],
  ]) {
    const modes = [];
    const { prepareLectureRecorder } = service("prepareLectureRecorder", {
      expo: { isRunningInExpoGo: () => expoGo },
      "react-native": { Platform: { OS: "android" } },
      "expo-audio": { setAudioModeAsync: async mode => modes.push(mode.allowsBackgroundRecording) },
    });
    let attempts = 0;
    const result = prepareLectureRecorder({ prepareToRecordAsync: async () => {
      if (++attempts === 1 && failure) throw new Error(failure);
    } });
    if (failure === "Microphone in use") await assert.rejects(result, /Microphone in use/);
    else assert.equal(await result, expectedModes.at(-1));
    assert.deepEqual(modes, expectedModes);
    assert.equal(attempts, expectedModes.length);
  }
});

test("study materials try each key and provider through quota, service and malformed response failures",async t=>{
  const models=service("modelSettings",{"expo-secure-store":{}});
  const direct=service("directModels",{"./modelSettings":models,"./apiTypes":service("apiTypes"),"expo-file-system/legacy":{}});
  const entries=["local","gemini","gemini","claude","openai"].map((provider,i)=>({...models.newEntry(provider),base:"http://localhost/v1",key:"test"+i}));
  const attempted=[];
  let available=true;
  const notes = sampleMaterials("A");
  t.mock.method(global,"fetch",async (url,{headers})=>{
    if (/\/models(?:\?|$)/.test(url)) return Response.json(url.includes("googleapis")
      ? {models:[{name:"models/gemini-test",supportedGenerationMethods:["generateContent"]}]}
      : {data:[{id:url.includes("openai") ? "gpt-4o-mini" : "text-model"}]});
    attempted.push(headers.Authorization || headers["x-goog-api-key"] || headers["x-api-key"]);
    if(url.includes("localhost"))throw new TypeError("offline");
    if(url.includes("googleapis"))return new Response(null,{status:429});
    if(url.includes("anthropic"))return Response.json({content:[{type:"text",text:"{}"}]});
    assert.equal(url,"https://api.openai.com/v1/chat/completions");
    return available ? Response.json({choices:[{message:{content:JSON.stringify(notes)}}]}) : new Response(null,{status:503});
  });
  assert.deepEqual(await direct.study(entries,"lecture"),notes);
  assert.deepEqual(attempted,["Bearer test0","test1","test2","test3","Bearer test4"]);
  available=false;
  await assert.rejects(direct.study(entries,"lecture"), e=>e.retryable && /Local #1.*Gemini #2.*Gemini #3.*Claude #4.*OpenAI #5/s.test(e.message));
});

test("notes discover eligible models and exhaust four on one key before using the next", async t=>{
  const models=service("modelSettings",{"expo-secure-store":{}});
  const direct=service("directModels",{"./modelSettings":models,"./apiTypes":service("apiTypes"),"expo-file-system/legacy":{}});
  const entries=["first","second"].map(key=>({...models.newEntry("openai"),key,model:""}));
  const attempts=[];
  t.mock.method(global,"fetch",async (url,options)=>{
    if(url.endsWith("/models")) return Response.json({data:["whisper-1","gpt-4o","gpt-4.1","gpt-4.1-mini","gpt-4o-mini","gpt-5"].map(id=>({id}))});
    const body=JSON.parse(options.body);
    assert.equal(body.max_completion_tokens,8192);
    attempts.push([options.headers.Authorization,body.model]);
    return options.headers.Authorization==="Bearer first" ? new Response(null,{status:503}) :
      Response.json({choices:[{message:{content:JSON.stringify(sampleMaterials("A"))}}]});
  });
  await direct.study(entries,"lecture");
  assert.deepEqual(attempts.map(a=>a[0]),["Bearer first","Bearer first","Bearer first","Bearer first","Bearer second"]);
  assert.equal(new Set(attempts.slice(0,4).map(a=>a[1])).size,4);
});

test("404 advances through models and keys and reports skipped entries separately",async t=>{
  const models=service("modelSettings",{"expo-secure-store":{}});
  const direct=service("directModels",{"./modelSettings":models,"./apiTypes":service("apiTypes"),"expo-file-system/legacy":{}});
  const entries=[
    {...models.newEntry("openai"),key:"first"},
    {...models.newEntry("gemini"),key:"disabled",notes:false},
    {...models.newEntry("openai"),key:"second"},
  ];
  const attempts=[];
  t.mock.method(global,"fetch",async (url,options)=>{
    const key=options.headers.Authorization;
    if(url.endsWith("/models")) return Response.json({data:[{id:"gpt-4o-mini"},{id:"gpt-4.1"}]});
    attempts.push([key,JSON.parse(options.body).model]);
    return new Response(null,{status:key==="Bearer first" ? 404 : 401});
  });
  await assert.rejects(direct.study(entries,"lecture"),error=>{
    assert.match(error.message,/Checked 2 of 3 entries/);
    assert.match(error.message,/OpenAI #1.*gpt-4o-mini: HTTP 404.*gpt-4.1: HTTP 404/);
    assert.match(error.message,/Gemini #2.*skipped.*study materials disabled/);
    assert.match(error.message,/OpenAI #3.*HTTP 401/);
    return true;
  });
  assert.deepEqual(attempts,[["Bearer first","gpt-4o-mini"],["Bearer first","gpt-4.1"],["Bearer second","gpt-4o-mini"]]);
});

test("audio skips text-only entries and falls back to OpenAI diarized audio",async t=>{
  t.mock.method(global,"fetch",async url=>Response.json({data:[{id:url.includes("localhost") ? "speech" : "gpt-4o-transcribe-diarize"}]}));
  const models=service("modelSettings",{"expo-secure-store":{}});
  let uploads=0;
  const direct=service("directModels",{"./modelSettings":models,"./apiTypes":service("apiTypes"),"expo-file-system/legacy":{
    FileSystemUploadType:{MULTIPART:1}, uploadAsync:async (url,uri,options)=>{
      uploads++;
      if(uploads===1)return {status:503};
      assert.equal(url,"https://api.openai.com/v1/audio/transcriptions");
      assert.equal(options.parameters.response_format,"diarized_json");
      assert.equal(options.headers.Authorization,"Bearer openai");
      return {status:200,body:JSON.stringify({segments:[{speaker:"A",text:"Hello",start:0,end:1}]})};
    }
  }});
  const entries=["local","claude","openai"].map(p=>({...models.newEntry(p),base:"http://localhost/v1",key:p,transcription:"speech"}));
  assert.equal((await direct.transcribe(entries,{uri:"file:///class",durationSeconds:2},async()=>{}))[0].speaker_name,"Person 1");
  assert.equal(uploads,2);
});

test("model manager migrates separate keys, preserves routing and persists additions and removals",async()=>{
  const data=new Map();
  const store={getItemAsync:async k=>data.get(k)??null,setItemAsync:async(k,v)=>data.set(k,v),deleteItemAsync:async k=>data.delete(k)};
  const manager=service("modelSettings",{"expo-secure-store":store});
  assert.deepEqual((await manager.settings()).map(e=>e.provider),["local"]);
  data.clear();
  data.set("lecture.models.v1",JSON.stringify({audio:"gemini",notes:"claude",geminiKeys:"one,two",claudeKeys:"three"}));
  const migrated=await manager.settings();
  assert.deepEqual(migrated.filter(e=>e.audio).map(e=>e.key),["one","two"]);
  assert.deepEqual(migrated.filter(e=>e.notes).map(e=>e.key),["three"]);
  const added=await manager.saveEntry(migrated,{...manager.newEntry("openai"),key:"four"});
  await manager.removeEntry(added,migrated[1].id);
  assert.deepEqual((await manager.settings()).map(e=>e.key),["","two","three","four"]);
});

test("share document includes separate study sections, worked examples, dialogue and escaped text",()=>{
  const {lectureDocument} = service("lectureDocument");
  const materials = sampleMaterials("Automata");
  materials.revision_quiz.mcqs.push({question:"Choose a state",options:["q0","q1"],answer:"q0"});
  const html = lectureDocument({title:"A < B",transcript:"Person 1: <script>",materials});
  for (const text of ["A &lt; B","Detailed Notes","Worked Examples","Added example","Automata: Summary",
    "Questions &amp; Answers","Answer 14","Revision Quiz","Choose a state","q1","Quiz 9","Person 1: &lt;script&gt;"])
    assert.ok(html.includes(text),text);
  assert.ok(!html.includes("<script>"));
  delete materials.detailed_class_notes.examples;
  assert.ok(lectureDocument({title:"Old",materials}).includes("Short Notes"));
});

test("note players resume at a spoken word, seek in both directions and keep independent bookmarks",async()=>{
  const data=new Map();
  const utterances=[];
  const storage={getItem:async key=>data.get(key)??null,setItem:async(key,value)=>data.set(key,value)};
  const speech={stop:async()=>{},speak:(text,events)=>utterances.push({text,events})};
  const {NoteNarration,narrationText}=service("noteNarration",{
    "@react-native-async-storage/async-storage":storage,"expo-speech":speech,
  });
  const materials=sampleMaterials("Automata");
  assert.match(narrationText(materials,"Detailed Notes"),/Example Automata/);
  assert.ok(!narrationText(materials,"Detailed Notes").includes("Question 0"));
  assert.equal(narrationText(materials,"Short Notes"),"Automata: Summary");
  const text="First passage. Second passage. Last one.";
  const make=tab=>new NoteNarration(text,"lecture1",tab,()=>{},()=>assert.fail("speech failed"));
  let detail=make("Detailed Notes");
  await detail.restore(); await detail.play();
  const first=utterances.at(-1);
  first.events.onBoundary({charIndex:6});
  await detail.pause();
  first.events.onDone();
  assert.equal(utterances.length,1);
  await detail.play();
  assert.equal(utterances.at(-1).text,"passage.");
  await detail.pause(); detail.skip(1); await detail.play();
  assert.equal(utterances.at(-1).text,"Second passage.");
  await detail.pause(); detail.skip(-1); await detail.play();
  assert.equal(utterances.at(-1).text,"First passage.");
  await detail.pause(); detail.seek(text.indexOf("Last")/text.length); detail.close();
  const short=make("Short Notes");
  await short.restore(); await short.play(); assert.equal(utterances.at(-1).text,"First passage."); short.close();
  detail=make("Detailed Notes"); await detail.restore(); await detail.play();
  assert.equal(utterances.at(-1).text,"Last one.");
  utterances.at(-1).events.onDone();
  await detail.play();
  assert.equal(utterances.at(-1).text,"First passage."); detail.close();
});

test("restore carries audio, notes and folder data across app storage and skips duplicates", async()=>{
  const bytes=new Map();
  let backupPath;
  class MemoryFile {
    constructor(uri){this.uri=uri;}
    get extension(){return "."+this.uri.split(".").pop();}
    get exists(){return bytes.has(this.uri);}
    get size(){return bytes.get(this.uri).length;}
    create(){bytes.set(this.uri,Buffer.alloc(0));}
    delete(){bytes.delete(this.uri);}
    async copy(to){bytes.set(to.uri,Buffer.from(bytes.get(this.uri)));}
    open(){
      const self=this;
      return {offset:0,close(){},async writeBytes(chunk){bytes.set(self.uri,Buffer.concat([bytes.get(self.uri),Buffer.from(chunk)]));this.offset+=chunk.length;},
        async readBytes(size){const data=bytes.get(self.uri).subarray(this.offset,this.offset+size);this.offset+=data.length;return Uint8Array.from(data);}};
    }
  }
  const folder={id:"math",name:"Math",createdAt:"2026-01-01"};
  let folders=[folder];
  let rows=[{id:"saved",subjectId:"math",createdAt:"2026-01-01",title:"Lecture",uri:"old.m4a",durationSeconds:37,status:"SYNCED",materials:sampleMaterials("Math")},
    {id:"document",subjectId:"math",createdAt:"2026-01-01",title:"Document",uri:"",durationSeconds:0,status:"SYNCED",importedNotes:{uri:"old.pdf",name:"Lecture.pdf",mime:"application/pdf"}}];
  bytes.set("old.m4a",Buffer.from("recording"));
  bytes.set("old.pdf",Buffer.from("pdf contents"));
  const backup=service("libraryBackup",{"expo-file-system":{File:MemoryFile,FileMode:{},Paths:{cache:"cache"},Directory:{pickDirectoryAsync:async()=>({createFile:name=>{
    backupPath=name;const f=new MemoryFile(name);f.create();return f;
  }})}},"expo-document-picker":{getDocumentAsync:async options=>{
    assert.equal(options.copyToCacheDirectory,false);return {assets:[{uri:backupPath}]};
  }},"react-native":{Platform:{OS:"android"}},"./apiTypes":service("apiTypes"),
  "./recordingStore":{loadRecordings:async()=>rows,loadSubjectFolders:async()=>folders,mergeSubjectFolders:async f=>{folders=f;},
    createRecordingPath:id=>"new/"+id+".m4a",prepareRecordingDirectory:async()=>{},changeRecordings:async fn=>{rows=fn(rows);}}});
  assert.equal(await backup.exportLibrary(),2);
  rows=[];folders=[];bytes.delete("old.m4a");bytes.delete("old.pdf");
  assert.equal(await backup.restoreLibrary(),2);
  assert.deepEqual(folders,[folder]);
  assert.deepEqual(rows[0].materials,sampleMaterials("Math"));
  assert.equal(bytes.get(rows[0].uri).toString(),"recording");
  assert.equal(bytes.get(rows[1].importedNotes.uri).toString(),"pdf contents");
  assert.equal(rows[1].uri,"");
  assert.equal(await backup.restoreLibrary(),0);
  assert.equal(rows.length,2);
});

test("import queues audio alone and preserves supplied notes with or without audio",async()=>{
  class LocalFile {
    constructor(uri){this.uri=uri;}
    async copy(){}
    async text(){return "Original notes";}
  }
  let players=0;
  let pickerOptions;
  const importer=service("lectureImport",{"expo-document-picker":{getDocumentAsync:async options=>{
    pickerOptions=options;return {canceled:false,assets:[{name:"Lecture.mp3",uri:"content://picked"}]};
  }},"expo-file-system":{File:LocalFile},"react-native":{Platform:{OS:"android"}},
    "expo-audio":{createAudioPlayer:()=>{players++;return {isLoaded:true,duration:36.5,remove(){}};}},
    "./recordingStore":{prepareRecordingDirectory:async()=>{},createRecordingPath:id=>"files/"+id+".m4a"}});
  assert.equal((await importer.pickLectureFile("audio")).uri,"content://picked");
  assert.equal(pickerOptions.copyToCacheDirectory,false);
  const audio={name:"Lecture.mp3",uri:"cache/lecture.mp3"};
  const notes={name:"Notes.md",uri:"cache/notes.md"};
  const text=await importer.storeImport("math",undefined,notes);
  assert.equal(text.status,"SYNCED");assert.equal(text.uri,"");assert.equal(players,0);
  assert.equal(text.importedNotes.text,undefined);
  assert.equal(text.transcript,undefined);assert.equal(text.transcriptionDone,false);
  const voice=await importer.storeImport("math",audio);
  assert.equal(voice.status,"PENDING_SYNC");assert.equal(voice.audioMime,"audio/mpeg");assert.equal(voice.durationSeconds,37);
  const both=await importer.storeImport("math",audio,notes);
  assert.equal(both.status,"SYNCED");assert.equal(both.syncProgress,100);
  assert.ok(both.uri.endsWith(".mp3"));assert.ok(both.importedNotes.uri.endsWith(".md"));
  const pdf=await importer.storeImport("math",undefined,{name:"Transcript.pdf",uri:"cache/transcript.pdf"});
  assert.equal(pdf.status,"SYNCED");assert.equal(pdf.transcript,undefined);
});

test("provided notes skip AI processing and clear stale queued imports",async()=>{
  let rows=[{id:"provided",subjectId:"math",uri:"audio.m4a",status:"SYNCING",
    importedNotes:{name:"Notes.pdf",uri:"notes.pdf",mime:"application/pdf"},
    syncProgress:40,syncMessage:"Transcribing",retryAfter:123,syncFailures:2,lastError:"old"}];
  const store={loadRecordings:async()=>rows,changeRecordings:async change=>{rows=change(rows);}};
  let transcriptions=0;
  const queue=service("syncService",{
    "./recordingStore":store,
    "./modelSettings":{settings:async()=>{throw new Error("Provided notes must not load AI settings.");}},
    "./directModels":{EntriesExhausted:class extends Error{},transcribe:async()=>{transcriptions++;}},
    "./lectureMaterials":{lectureMaterials:async()=>{throw new Error("Provided notes must not generate AI materials.");}},
  });
  await queue.syncPendingRecordings();
  assert.equal(rows[0].status,"SYNCED");
  assert.equal(rows[0].syncProgress,100);
  assert.equal(rows[0].syncMessage,undefined);
  assert.equal(rows[0].retryAfter,undefined);
  assert.equal(rows[0].syncFailures,undefined);
  assert.equal(rows[0].lastError,undefined);
  assert.equal(transcriptions,0);
});

test("deleting lectures and folders removes their records and local media",async()=>{
  const values=new Map();
  const files=new Map();
  const removed=[];
  const root="file:///app/class-recordings/";
  const folders=[
    {id:"math",name:"Math",createdAt:"2026-01-01"},
    {id:"science",name:"Science",createdAt:"2026-01-01"},
  ];
  const recordings=[
    {id:"one",subjectId:"math",uri:root+"one-audio.m4a",importedNotes:{uri:root+"one-notes.pdf"},durationSeconds:1,status:"SYNCED"},
    {id:"two",subjectId:"math",uri:root+"two-audio.m4a",durationSeconds:1,status:"SYNCED"},
    {id:"three",subjectId:"science",uri:root+"three-audio.m4a",durationSeconds:1,status:"SYNCED"},
  ];
  values.set("@class-notes/recordings-v1",JSON.stringify(recordings));
  values.set("@class-notes/subjects-v1",JSON.stringify(folders));
  const store=service("recordingStore",{
    "@react-native-async-storage/async-storage":{
      getItem:async key=>values.get(key)??null,
      setItem:async(key,value)=>values.set(key,value),
    },
    "expo-file-system/legacy":{
      documentDirectory:"file:///app/",
      getInfoAsync:async()=>({exists:true}),
      makeDirectoryAsync:async()=>{},
      writeAsStringAsync:async(uri,text)=>files.set(uri,text),
      readAsStringAsync:async uri=>files.get(uri),
      deleteAsync:async uri=>{removed.push(uri);files.delete(uri);},
    },
  });
  await store.deleteRecording("one");
  assert.ok(removed.includes(root+"one-audio.m4a"));
  assert.ok(removed.includes(root+"one-notes.pdf"));
  assert.deepEqual((await store.loadRecordings()).map(row=>row.id),["two","three"]);
  await store.deleteSubjectFolder("math");
  assert.ok(removed.includes(root+"two-audio.m4a"));
  assert.deepEqual((await store.loadRecordings()).map(row=>row.id),["three"]);
  assert.deepEqual((await store.loadSubjectFolders()).map(folder=>folder.id),["science"]);
});
