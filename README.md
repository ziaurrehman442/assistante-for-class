# Class Notes

The mobile app records a lecture on the phone and connects directly to the models you select. The Flask API in this repository is optional.

## Run the mobile app

```powershell
cd mobile
npm ci
npx expo start --lan
```

Open the project on a device running an Expo SDK 58-compatible build. Open **Manage AI models** to configure the default local entry. Choose **Add key or local setup** for each additional credential and select its provider. The list shows the order used for each lecture step. Audio and study materials can use different entries. If a compatible entry fails, the phone tries the next one, including keys from another provider. Saved credentials are kept in device secure storage.

- **Gemini** accepts audio and generates study materials.
- **OpenAI** accepts audio for speaker-labelled transcription and generates study materials.
- **Claude** generates materials from the transcript.
- **Local** connects to an OpenAI-compatible model API on this phone or another reachable device. For another device use its LAN address and port, such as `http://192.168.1.20:8080/v1`. Chat uses `/chat/completions`. Audio requires `/audio/transcriptions` accepting multipart M4A and verbose JSON. Pair a chat-only runtime with Gemini audio. Local speaker identification requires speaker labels in the transcription segments.

Create a subject, record a lecture, and open its card for progress, dialogue, detailed notes with worked examples, short notes covering every topic, a dedicated answered question bank and a separate 10- or 20-question quiz. Open a lecture and choose **Share audio** for its original recording or **Share notes PDF** for the complete study document and dialogue. Earlier lectures with saved transcripts can use **Update notes with examples and Q&A**. Rename speakers per lecture. The voice player at the top of **Detailed Notes** and **Short Notes** reads that tab aloud. Pause and resume, skip a passage in either direction, or tap the progress bar to seek. The phone saves each tab?s listening position separately.

The app saves completed three-minute Gemini transcript sections, the uploaded file reference while valid, and the transcript before requesting notes. Local transcription is saved once its response arrives. Returning to the app or reconnecting resumes pending work. A lost provider response can require repeating the unfinished request and may incur another provider charge. Progress reaches 100% when validated materials are saved.

## Project layout

```text
app/
  routes/       HTTP endpoints and request validation
  services/     Transcription and study-material generation
  config.py     Environment-based runtime configuration
run.py          Local development entry point
mobile/         Expo React Native offline-first recorder app
tests/          API tests using Python's standard unittest framework
uploads/        Temporary audio uploads (removed after each request)
```

## Optional standalone Flask API

- Python 3.10+
- FFmpeg available on `PATH` for audio formats supported by Faster-Whisper.
- A Hugging Face account and access token for local speaker diarization.
- Ollama running locally, with the `qwen2.5:3b` model available:

  ```powershell
  ollama pull qwen2.5:3b
  ```

Accept the user conditions for
[`pyannote/speaker-diarization-community-1`](https://huggingface.co/pyannote/speaker-diarization-community-1)
while signed in to Hugging Face, create a read token, and place it in a local
`.env` file (never commit this file):

```powershell
# In a .env file at the repository root, add the following line:
HF_TOKEN=your-hugging-face-read-token
```

Install dependencies and start the server:

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python run.py
```

The first transcription request downloads the Faster-Whisper `small` model and
the Pyannote diarization model. Both run locally on CPU; the Hugging Face token
is used to access/download the gated Pyannote model and is not sent with audio.
Transcription automatically detects the language and is prompted to preserve
switches between English, Urdu and Hindi. Transcripts use English and
conversational Roman Urdu or Roman Hindi, for example “ma a raha hu”.
Generated notes use clear English and retain important Urdu or Hindi terms
in Latin letters with short meanings when useful.
Uploads are cleaned with FFmpeg before transcription: the band speech occupies
is trimmed, loudness is normalised to EBU R128, and the result is resampled to
16 kHz mono. Configure this with the `AUDIO_CLEANING_*` values, including
`AUDIO_CLEANING_ENABLED=false` to transcribe the upload untouched.
Transcription accuracy for quiet or distant speech is tuned with
`WHISPER_BEAM_SIZE` (higher resolves more soft words, more CPU time) and
`WHISPER_MIN_SILENCE_MS` (lower keeps a hesitant speaker's short pauses).
By default the API listens on port 5000 on all network interfaces so a phone
on the same trusted LAN can reach it.
Set `SERVER_HOST=127.0.0.1` to restrict it to this computer, or configure
`SERVER_HOST` and `SERVER_PORT` for a different local setup. Configure local
Ollama with `OLLAMA_URL`, `OLLAMA_MODEL`, and `OLLAMA_TIMEOUT_SECONDS`.
`UPLOAD_FOLDER` can override the default project-local `uploads` directory.

## Endpoints

- `GET /api/health` returns `{"status":"ok","audio_processing":"async-jobs"}`.
- `POST /api/process-audio` accepts multipart form data with an audio file in
  the `file` field. Accepted extensions: `.m4a`, `.mp3`, and `.wav`. The maximum
  request size is 100 MB. It quickly returns `202` with a `job_id` and a
  `Location` header instead of keeping the upload request open during inference.
- `GET /api/process-audio/jobs/<job_id>` returns `202` while processing and
  `200` with the completed result. Failed jobs return a JSON `status: "failed"`
  and an error message. API clients can poll this endpoint using the returned job ID.

On job completion, the job status endpoint returns a speaker-labeled `transcript`,
timestamped `dialogue` turns, and a `speakers` list, as well as
`detailed_class_notes` (topics, definitions, teacher explanations, and Q&A),
`easy_notes`, and `revision_quiz` (five MCQs with answers and three conceptual
questions). When transcription finds no speech, the job still completes
successfully and displays “No speech was detected in this recording” in the
transcript and notes; no quiz questions are generated for silent audio. Uploads
are deleted after processing, including when processing fails. Job state and results are held in memory for up to two hours; restarting
the backend clears that state. Its speaker profiles live in `data/speaker_profiles.json`.

CORS is enabled for HTTP and HTTPS origins on `localhost` and `127.0.0.1` with
any port. The audio endpoint also rejects requests carrying a non-local
`Origin` header and limits each client to 10 audio requests per 60 seconds
(configurable with `PROCESS_AUDIO_RATE_LIMIT` and
`PROCESS_AUDIO_RATE_WINDOW_SECONDS`); credentials are not enabled. The in-memory
rate limiter applies to this server process only. This server is intended for
local development and should not be exposed directly to untrusted networks.

## Tests

```powershell
python -m unittest discover -s tests
```
