import { ClassRecording } from "../types";

function escape(value: string) {
  return value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
function list(values: string[]) {
  return values.length ? "<ul>" + values.map(v=>"<li>" + escape(v) + "</li>").join("") + "</ul>" : "";
}
export function lectureDocument(recording: ClassRecording) {
  const materials = recording.materials;
  if (!materials) throw new Error("Study materials are still being prepared.");
  const notes = materials.detailed_class_notes;
  const examples = (notes.examples ?? []).map(e=>
    '<h3>' + escape(e.topic) + '</h3><p><strong>' + (e.source === "lecture" ? "Lecture example" : "Added example") +
    '</strong></p><p>' + escape(e.text) + '</p>').join("");
  const answers = notes.qa.map((q,i)=>'<h3>'+ (i+1) + '. ' + escape(q.question) + '</h3><p>' + escape(q.answer) + '</p>').join("");
  const quiz = materials.revision_quiz;
  const mcqs = quiz.mcqs.map((q,i)=>'<h3>'+(i+1)+'. '+escape(q.question)+'</h3>'+list(q.options)+'<p><strong>Answer</strong> '+escape(q.answer)+'</p>').join("");
  const transcript = recording.dialogue?.length ? recording.dialogue.map(t=>'<p><b>'+escape(t.speaker_name)+'</b> '+escape(t.text)+'</p>').join("")
    : '<p>'+escape(recording.transcript ?? "")+'</p>';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page{margin:16mm} body{font:12pt sans-serif;line-height:1.45;color:#242137}
    h1,h2,h3{break-after:avoid} h2{color:#483a80;border-bottom:1px solid #ccc;padding-bottom:4px}
    h3{font-size:12pt} p,li{white-space:pre-wrap;overflow-wrap:anywhere} p{margin:5px 0 12px}
    </style></head><body dir="auto"><h1>${escape(recording.title)}</h1>
    <h2>Detailed Notes</h2>${list(notes.main_topics)}<h3>Definitions</h3>${list(notes.definitions)}
    <h3>Explanations</h3>${list(notes.teacher_explanations)}${examples ? "<h2>Worked Examples</h2>"+examples : ""}
    <h2>Short Notes</h2>${list(materials.easy_notes)}<h2>Questions &amp; Answers</h2>${answers}
    <h2>Revision Quiz</h2>${mcqs}<h3>Conceptual questions</h3>${list(quiz.conceptual_questions)}
    <h2>Lecture Dialogue</h2>${transcript}</body></html>`;
}
