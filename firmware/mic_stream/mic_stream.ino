// ESP32-WROVER + INMP441 I2S microphone -> WebSocket audio stream.
// Hold the BOOT button (GPIO0) to talk. Audio is 16 kHz, 16-bit, mono PCM.
//
// Wiring (INMP441 -> ESP32):
//   VDD -> 3V3     GND -> GND     L/R -> GND (left channel)
//   SCK -> GPIO26  WS  -> GPIO25  SD  -> GPIO33
//
// Libraries (Arduino IDE -> Library Manager):
//   "WebSockets" by Markus Sattler
// Board: "ESP32 Wrover Module" (esp32 by Espressif Systems)

#include <WiFi.h>
#include <WebSocketsClient.h>
#include <driver/i2s.h>
#include "config.h"  // copy config.example.h to config.h and fill it in

#define I2S_PORT     I2S_NUM_0
#define PIN_BCLK     26
#define PIN_WS       25
#define PIN_SD       33
#define PIN_BUTTON   0   // BOOT button, active LOW

const int SAMPLE_RATE   = 16000;
const int FRAME_SAMPLES = 512;  // 32 ms per frame

WebSocketsClient ws;
bool wsConnected = false;
bool streaming = false;

int32_t rawSamples[FRAME_SAMPLES];
int16_t pcmSamples[FRAME_SAMPLES];

void onWsEvent(WStype_t type, uint8_t *payload, size_t length) {
  switch (type) {
    case WStype_CONNECTED:
      wsConnected = true;
      Serial.println("WebSocket connected");
      break;
    case WStype_DISCONNECTED:
      wsConnected = false;
      streaming = false;
      Serial.println("WebSocket disconnected");
      break;
    case WStype_TEXT:
      Serial.printf("Server: %s\n", (char *)payload);
      break;
    default:
      break;
  }
}

void setupI2S() {
  i2s_config_t cfg;
  memset(&cfg, 0, sizeof(cfg));
  cfg.mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_RX);
  cfg.sample_rate = SAMPLE_RATE;
  cfg.bits_per_sample = I2S_BITS_PER_SAMPLE_32BIT;  // INMP441 sends 24 bits in a 32-bit slot
  cfg.channel_format = I2S_CHANNEL_FMT_ONLY_LEFT;   // L/R pin tied to GND
  cfg.communication_format = I2S_COMM_FORMAT_STAND_I2S;
  cfg.intr_alloc_flags = ESP_INTR_FLAG_LEVEL1;
  cfg.dma_buf_count = 8;
  cfg.dma_buf_len = 256;

  i2s_pin_config_t pins;
  memset(&pins, 0, sizeof(pins));
  pins.mck_io_num = I2S_PIN_NO_CHANGE;
  pins.bck_io_num = PIN_BCLK;
  pins.ws_io_num = PIN_WS;
  pins.data_out_num = I2S_PIN_NO_CHANGE;
  pins.data_in_num = PIN_SD;

  i2s_driver_install(I2S_PORT, &cfg, 0, NULL);
  i2s_set_pin(I2S_PORT, &pins);
}

void startStreaming() {
  i2s_zero_dma_buffer(I2S_PORT);
  String header = String("{\"device\":\"") + DEVICE_ID +
                  "\",\"sampleRate\":16000,\"bits\":16,\"channels\":1}";
  ws.sendTXT(header);
  streaming = true;
  Serial.println("Streaming...");
}

void stopStreaming() {
  ws.sendTXT("{\"event\":\"end\"}");
  streaming = false;
  Serial.println("Stopped.");
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_BUTTON, INPUT_PULLUP);

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.printf("\nConnected, IP %s\n", WiFi.localIP().toString().c_str());

  setupI2S();

  ws.begin(SERVER_HOST, SERVER_PORT, "/v1/voice/stream");
  ws.onEvent(onWsEvent);
  ws.setReconnectInterval(3000);
}

void loop() {
  ws.loop();

  bool pressed = digitalRead(PIN_BUTTON) == LOW;

  if (pressed && !streaming && wsConnected) startStreaming();
  if (!pressed && streaming) stopStreaming();

  if (streaming) {
    size_t bytesRead = 0;
    i2s_read(I2S_PORT, rawSamples, sizeof(rawSamples), &bytesRead, portMAX_DELAY);
    int n = bytesRead / sizeof(int32_t);
    for (int i = 0; i < n; i++) {
      // 24-bit sample sits in the top of a 32-bit word. >>14 keeps a usable level
      // (the mic is quiet); clamp to avoid wrap-around on loud input.
      int32_t s = rawSamples[i] >> 14;
      if (s > 32767) s = 32767;
      if (s < -32768) s = -32768;
      pcmSamples[i] = (int16_t)s;
    }
    ws.sendBIN((uint8_t *)pcmSamples, n * sizeof(int16_t));
  }
}
