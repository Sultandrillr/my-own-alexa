# Docs

Documentation is written as work is done. Add a note here for each piece built.

## Log

- 2026-10-29: Repo created, starter structure added.
- 2026-12-11: Voice path so far: ESP32 + INMP441 streams PCM over WebSocket (`/v1/voice/stream`) to the API, which can save it as .wav (`RECORD_DIR`). Added `config.example.h` for the firmware. Next: speech-to-text on the received audio, then feed the transcript to `/v1/voice/command`.
- 2026-12-11: Speech-to-text hook. When `STT_URL` is set (any OpenAI-compatible `/v1/audio/transcriptions` server, e.g. whisper.cpp or faster-whisper), a finished voice stream is sent as WAV for transcription, run through the same classifier as `/v1/voice/command`, and the result comes back on the WebSocket as `{"event":"command",...}`. Optional `STT_MODEL`. Next: run an actual whisper server in `docker/docker-compose.yml` and test end-to-end with the ESP32.
