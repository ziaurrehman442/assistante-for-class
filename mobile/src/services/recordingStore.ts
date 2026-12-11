import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";

import { ClassRecording, SubjectFolder } from "../types";

const RECORDINGS_KEY = "@class-notes/recordings-v1";
const SUBJECTS_KEY = "@class-notes/subjects-v1";
const RECORDINGS_DIRECTORY = `${FileSystem.documentDirectory}class-recordings/`;

export async function prepareRecordingDirectory(): Promise<void> {
  if (!FileSystem.documentDirectory) {
    throw new Error("Device document storage is unavailable.");
  }
  const directory = await FileSystem.getInfoAsync(RECORDINGS_DIRECTORY);
  if (!directory.exists) {
    await FileSystem.makeDirectoryAsync(RECORDINGS_DIRECTORY, {
      intermediates: true,
    });
  }
}

export function createRecordingPath(id: string): string {
  return `${RECORDINGS_DIRECTORY}${id}.m4a`;
}

export async function moveRecordingToLocalStorage(
  sourceUri: string,
  destinationUri: string,
): Promise<void> {
  await prepareRecordingDirectory();
  await FileSystem.moveAsync({ from: sourceUri, to: destinationUri });
}

async function readRecordings(): Promise<ClassRecording[]> {
  const stored = await AsyncStorage.getItem(RECORDINGS_KEY);
  if (!stored) {
    return [];
  }

  // Earlier versions stored the array inline. Large lectures live in a file
  // so the Android AsyncStorage row limit does not cap transcript length.
  const value = JSON.parse(stored);
  if (typeof value === "string") {
    return JSON.parse(await FileSystem.readAsStringAsync(value));
  }
  return value as ClassRecording[];
}

let writes: Promise<unknown> = Promise.resolve();
export function loadRecordings(): Promise<ClassRecording[]> {
  const read = writes.then(readRecordings);
  writes = read.catch(() => {});
  return read;
}
const listeners = new Set<() => void>();
export function onRecordingsChanged(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function changeRecordings(change: (rows: ClassRecording[]) => ClassRecording[]) {
  const write = writes.then(async () => {
    const previous = await AsyncStorage.getItem(RECORDINGS_KEY);
    const rows = change(await readRecordings());
    await prepareRecordingDirectory();
    const path = RECORDINGS_DIRECTORY + "index-" + Date.now() + "-" + Math.random().toString(36).slice(2) + ".json";
    await FileSystem.writeAsStringAsync(path, JSON.stringify(rows));
    await AsyncStorage.setItem(RECORDINGS_KEY, JSON.stringify(path));
    const old = previous && JSON.parse(previous);
    if (typeof old === "string" && old.startsWith(RECORDINGS_DIRECTORY + "index-")) {
      await FileSystem.deleteAsync(old, { idempotent: true }).catch(() => {});
    }
    for (const listener of listeners) listener();
    return rows;
  });
  writes = write.catch(() => {});
  return write;
}

export async function loadSubjectFolders(): Promise<SubjectFolder[]> {
  const stored = await AsyncStorage.getItem(SUBJECTS_KEY);
  const subjects: SubjectFolder[] = stored ? JSON.parse(stored) as SubjectFolder[] : [];
  const recordings = await loadRecordings();
  const legacyRecordings = recordings.filter((recording) => !recording.subjectId);
  if (legacyRecordings.length === 0) {
    return subjects;
  }

  const defaultSubject: SubjectFolder = subjects.find((subject) => subject.id === "general") ?? {
    id: "general",
    name: "General",
    createdAt: new Date().toISOString(),
  };
  const updatedSubjects = subjects.some((subject) => subject.id === defaultSubject.id)
    ? subjects
    : [defaultSubject, ...subjects];
  await AsyncStorage.setItem(SUBJECTS_KEY, JSON.stringify(updatedSubjects));
  await changeRecordings(rows => rows.map(row => row.subjectId ? row : { ...row, subjectId: defaultSubject.id }));
  return updatedSubjects;
}

export async function createSubjectFolder(name: string): Promise<SubjectFolder> {
  const normalizedName = name.trim();
  if (!normalizedName || normalizedName.length > 50) {
    throw new Error("Subject name must contain 1 to 50 characters.");
  }

  const subjects = await loadSubjectFolders();
  if (subjects.some((subject) => subject.name.toLocaleLowerCase() === normalizedName.toLocaleLowerCase())) {
    throw new Error("A folder with that subject name already exists.");
  }

  const subject: SubjectFolder = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: normalizedName,
    createdAt: new Date().toISOString(),
  };
  await AsyncStorage.setItem(SUBJECTS_KEY, JSON.stringify([...subjects, subject]));
  return subject;
}

async function deleteRecordingFiles(recordings: ClassRecording[]) {
  const paths = new Set(recordings.flatMap(recording => [recording.uri,recording.importedNotes?.uri])
    .filter((uri): uri is string => !!uri && uri.startsWith(RECORDINGS_DIRECTORY)));
  const failures: unknown[] = [];
  for (const path of paths) {
    try {
      await FileSystem.deleteAsync(path,{idempotent:true});
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) {
    const details = failures.map(error => error instanceof Error ? error.message : String(error)).join("; ");
    throw new Error(`Some lecture files could not be removed from device storage: ${details}`);
  }
}

export async function deleteRecording(id: string) {
  const recording = (await loadRecordings()).find(row => row.id === id);
  if (!recording) throw new Error("This lecture no longer exists.");
  await changeRecordings(rows => rows.filter(row => row.id !== id));
  await deleteRecordingFiles([recording]);
}

export async function deleteSubjectFolder(id: string) {
  const subjects = await loadSubjectFolders();
  if (!subjects.some(subject => subject.id === id)) {
    throw new Error("This subject folder no longer exists.");
  }
  const recordings = await loadRecordings();
  const removed = recordings.filter(recording => recording.subjectId === id);
  await changeRecordings(rows => rows.filter(recording => recording.subjectId !== id));
  await AsyncStorage.setItem(SUBJECTS_KEY, JSON.stringify(subjects.filter(subject => subject.id !== id)));
  await deleteRecordingFiles(removed);
}

export async function mergeSubjectFolders(imported: SubjectFolder[]) {
  const current = await loadSubjectFolders();
  const ids = new Set(current.map(s=>s.id));
  await AsyncStorage.setItem(SUBJECTS_KEY, JSON.stringify([...current,...imported.filter(s=>!ids.has(s.id))]));
}
