export type RecordingStatus = "PENDING_SYNC" | "SYNCING" | "SYNCED";

export type StudyMaterials = {
  detailed_class_notes: {
    main_topics: string[];
    definitions: string[];
    teacher_explanations: string[];
    examples?: { topic: string; text: string; source: "lecture" | "added"; short_note: string }[];
    qa: { topic?: string; question: string; answer: string }[];
  };
  easy_notes: string[];
  revision_quiz: {
    mcqs: { question: string; options: string[]; answer: string }[];
    conceptual_questions: string[];
  };
};

export type SpeakerTurn = {
  speaker_id: string;
  speaker_name: string;
  overlapping_speakers?: string[];
  start: number;
  end: number;
  text: string;
};

export type RecordingSpeaker = {
  id: string;
  display_name: string;
  is_named: boolean;
};

export type SubjectFolder = {
  id: string;
  name: string;
  createdAt: string;
};

export type ClassRecording = {
  id: string;
  title: string;
  uri: string;
  createdAt: string;
  audioMime?: string;
  importedNotes?: {name: string; uri: string; mime: string; text?: string};
  durationSeconds: number;
  status: RecordingStatus;
  subjectId?: string;
  nextAudioSecond?: number;
  runningFile?: { uri: string; name: string; expires: number; entryId?: string };
  noteSections?: StudyMaterials[];
  transcriptionDone?: boolean;
  retryAfter?: number;
  syncFailures?: number;
  processingJobId?: string;
  syncProgress?: number;
  syncMessage?: string;
  attempt?: number;
  transcript?: string;
  dialogue?: SpeakerTurn[];
  speakers?: RecordingSpeaker[];
  materials?: StudyMaterials;
  lastError?: string;
};
