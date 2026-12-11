import { isRunningInExpoGo } from "expo";
import { setAudioModeAsync, type AudioRecorder } from "expo-audio";
import { Platform } from "react-native";

export async function prepareLectureRecorder(recorder: Pick<AudioRecorder, "prepareToRecordAsync">) {
  const android = Platform.OS === "android";
  const background = !(android && isRunningInExpoGo());
  const mode = { allowsRecording: true, playsInSilentMode: true, allowsBackgroundRecording: background };
  await setAudioModeAsync(mode);
  try {
    await recorder.prepareToRecordAsync();
    return background;
  } catch (error) {
    if (!android || !background || !/recording service|enableBackgroundRecording/i.test(String(error))) {
      throw error;
    }
    await setAudioModeAsync({ ...mode, allowsBackgroundRecording: false });
    await recorder.prepareToRecordAsync();
    return false;
  }
}
