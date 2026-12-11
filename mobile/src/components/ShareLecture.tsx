import React, { useState } from "react";
import { Alert, Button, Platform, View } from "react-native";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import * as FS from "expo-file-system/legacy";
import { ClassRecording } from "../types";
import { lectureDocument } from "../services/lectureDocument";

export function ShareLecture({ recording }: { recording: ClassRecording }) {
  const [busy, setBusy] = useState(false);
  async function share(pdf: boolean) {
    setBusy(true);
    try {
      if (!await Sharing.isAvailableAsync()) throw new Error("Sharing is unavailable on this device.");
      if (pdf) {
        const android = Platform.OS === "android";
        const pdfFile = await Print.printToFileAsync({ html: lectureDocument(recording), base64: android });
        let shareUri = pdfFile.uri;
        if (android) {
          // Expo Go's Print folder can be outside this project's readable directories.
          if (!FS.cacheDirectory || !pdfFile.base64) throw new Error("Could not prepare the PDF for sharing.");
          shareUri = FS.cacheDirectory + "Lecture-notes-" + Date.now() + ".pdf";
          await FS.writeAsStringAsync(shareUri, pdfFile.base64, { encoding: FS.EncodingType.Base64 });
        }
        await Sharing.shareAsync(shareUri, {
          mimeType: "application/pdf",
          UTI: "com.adobe.pdf",
          dialogTitle: "Share lecture notes",
        });
      } else {
        if (!(await FS.getInfoAsync(recording.uri)).exists) throw new Error("The audio file is missing from this device.");
        await Sharing.shareAsync(recording.uri,{mimeType:recording.audioMime ?? "audio/mp4",dialogTitle:"Share lecture audio"});
      }
    } catch (error) {
      Alert.alert("Could not share lecture",error instanceof Error ? error.message : "Try again.");
    } finally { setBusy(false); }
  }
  return <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
    {!!recording.uri && <Button title="Share audio" disabled={busy} onPress={()=>void share(false)} />}
    {recording.materials && <Button title="Share notes PDF" disabled={busy} onPress={()=>void share(true)} />}
  </View>;
}
