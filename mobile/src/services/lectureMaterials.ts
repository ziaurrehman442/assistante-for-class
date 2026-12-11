import { ClassRecording, StudyMaterials } from "../types";
import { study } from "./directModels";
import { Settings } from "./modelSettings";

export async function lectureMaterials(
  config: Settings, transcript: string, saved: StudyMaterials[],
  checkpoint: (patch: Partial<ClassRecording>) => Promise<void>,
): Promise<StudyMaterials> {
  // Use a stable section size so a provider change can resume at the same boundary.
  const sections = transcript.match(/[\s\S]{1,6000}(?:\s|$)|[\s\S]{1,6000}/g) ?? [];
  if (sections.length <= 1) return study(config,transcript);
  const parts = saved.every(p=>p.detailed_class_notes.examples?.length) ? [...saved] : [];
  for (let i = parts.length; i < sections.length; i++) {
    parts.push(await study(config,sections[i]));
    await checkpoint({ noteSections:[...parts], syncProgress:75 + Math.floor(24 * parts.length / sections.length),
      syncMessage:`Prepared study materials for section ${parts.length} of ${sections.length}` });
  }
  const quiz = parts.flatMap(p => [
    ...p.revision_quiz.mcqs.map(mcq => ({ mcq, question:mcq.question })),
    ...p.revision_quiz.conceptual_questions.map(question => ({ mcq:undefined, question })),
  ]);
  const unique = [...new Map(quiz.map(q => [q.question.trim().toLowerCase(),q])).values()];
  const distinct = (values: string[]) => [...new Set(values)];
  return {
    detailed_class_notes:{
      main_topics:distinct(parts.flatMap(p=>p.detailed_class_notes.main_topics)),
      definitions:distinct(parts.flatMap(p=>p.detailed_class_notes.definitions)),
      teacher_explanations:parts.flatMap(p=>p.detailed_class_notes.teacher_explanations),
      examples:parts.flatMap(p=>p.detailed_class_notes.examples ?? []),
      qa:[...new Map(parts.flatMap(p=>p.detailed_class_notes.qa).map(q=>[q.question.trim().toLowerCase(),q])).values()],
    },
    easy_notes:distinct(parts.flatMap(p=>p.easy_notes)),
    revision_quiz:{mcqs:unique.flatMap(q=>q.mcq ? [q.mcq] : []),
      conceptual_questions:unique.filter(q=>!q.mcq).map(q=>q.question)},
  };
}

