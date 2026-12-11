# firmware

ESP32 code. Arduino IDE sketches, one folder per sketch.

## mic_stream

ESP32-WROVER + INMP441 I2S microphone. Hold the BOOT button to stream
16 kHz / 16-bit / mono audio to the API over a WebSocket (`/v1/voice/stream`).

| INMP441 | ESP32 |
|---|---|
| VDD | 3V3 |
| GND | GND |
| L/R | GND |
| SCK | GPIO26 |
| WS | GPIO25 |
| SD | GPIO33 |

Setup:
1. Install the ESP32 board package and the **WebSockets** library (Markus Sattler).
2. Copy `mic_stream/config.example.h` to `mic_stream/config.h` and fill it in.
3. Select board **ESP32 Wrover Module** and upload.
