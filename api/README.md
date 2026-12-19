# api

Dummy in-memory API (lights, events, fake keyword classifier) plus the voice WebSocket.

## Environment

- `PORT` (default 3000)
- `RECORD_DIR` — save each voice stream as a .wav here
- `STT_URL` — OpenAI-compatible transcription endpoint; enables transcribe + execute after each stream
- `STT_MODEL` — model name sent to the STT server (default `whisper-1`)
