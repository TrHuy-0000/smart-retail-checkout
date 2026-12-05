#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ILI9341.h>
#include <ArduinoJson.h>
#include <esp_system.h>
#if __has_include(<esp_random.h>)
#include <esp_random.h>
#endif

const char* WIFI_SSID = "Wokwi-GUEST";
const char* WIFI_PASS = "";
const char* MQTT_HOST = "broker.hivemq.com";
const int   MQTT_PORT = 1883;
const char* MQTT_USER = "";
const char* MQTT_PASS = "";
const char* DEVICE_ID = "esp32-checkout-01";
#define USE_TLS 0

char TOPIC_TELEMETRY[80];
char TOPIC_EVENT[80];
char TOPIC_STATUS[80];
char TOPIC_COMMAND[80];
char TOPIC_ACK[80];
char TOPIC_LOOKUP[80];

#if USE_TLS
WiFiClientSecure netClient;
#else
WiFiClient netClient;
#endif
PubSubClient mqtt(netClient);

unsigned long lastReconnectAttempt = 0;
unsigned long lastWifiAttempt      = 0;
bool lastMqttShown                 = false;

#define RFID_SS   5
#define RFID_RST  4
#define TFT_CS    15
#define TFT_DC    2

#define LED_GREEN_PIN  25
#define LED_RED_PIN    26
#define BUZZER_PIN     27
#define PIR_PIN        32
#define BUTTON_PIN     33

MFRC522 rfid(RFID_SS, RFID_RST);
Adafruit_ILI9341 tft(TFT_CS, TFT_DC);

bool presenceActive          = false;
unsigned long lastPirHigh    = 0;

bool btnRaw                  = HIGH;
bool btnStable               = HIGH;
unsigned long btnLastChange  = 0;
unsigned long btnPressStart  = 0;
bool btnLongFired            = false;

const unsigned long PIR_HOLD_MS   = 5000;
const unsigned long DEBOUNCE_MS   = 50;
const unsigned long LONG_PRESS_MS = 1500;

String lastScannedUID = "";
unsigned long lastScanTime = 0;
const unsigned long SCAN_COOLDOWN_MS = 1200;

struct CartItem {
  char uid[24];
  char sku[40];
  char name[40];
  long price;
};

const int MAX_CART_ITEMS = 20;
CartItem cart[MAX_CART_ITEMS];
int  cartCount      = 0;
long subtotalAmount = 0;
long discountAmount = 0;
long totalAmount    = 0;

String voucherUid     = "";
long   voucherFixed   = 0;
int    voucherPercent = 0;

String lookupUid          = "";
bool   lookupPending      = false;
unsigned long lookupSentAt = 0;
const unsigned long LOOKUP_TIMEOUT_MS = 6000;   // qua gateway Node-RED: đo được 1,8–3,5s (broker public ở EU)

String pendingCheckoutId = "";
bool   checkoutPending   = false;
unsigned long checkoutSentAt = 0;
const unsigned long ACK_TIMEOUT_MS = 12000;     // thanh toán: thêm thời gian ghi DB

bool lockedState           = false;
unsigned long lockedUntil  = 0;
unsigned long lastLockDraw = 0;

int alertBlinkLeft         = 0;
unsigned long alertNextToggle = 0;

const int HEADER_HEIGHT = 42;
const int FOOTER_HEIGHT = 52;
const int LIST_TOP      = HEADER_HEIGHT + 4;
const int LIST_BOTTOM   = 320 - FOOTER_HEIGHT;
const int ITEM_HEIGHT   = 42;
const int ITEMS_PER_PAGE = (LIST_BOTTOM - LIST_TOP) / ITEM_HEIGHT;

int cartPage = 0;
unsigned long lastPageFlip = 0;
unsigned long notificationUntil = 0;
const unsigned long NOTIFICATION_TIME = 1200;

#define COLOR_BG        ILI9341_BLACK
#define COLOR_HEADER    ILI9341_NAVY
#define COLOR_TEXT      ILI9341_WHITE
#define COLOR_PRICE     ILI9341_YELLOW
#define COLOR_TOTAL     ILI9341_GREEN
#define COLOR_LINE      ILI9341_DARKGREY
#define COLOR_ERROR     ILI9341_RED
#define COLOR_SUCCESS   ILI9341_GREEN
#define COLOR_INFO      ILI9341_CYAN

void drawHeader();
void drawFooter();
void drawCart();
void showNotification(String message, uint16_t color);
void printCartSerial();
void publishTelemetry();
void clearCart(bool notify = true);
void doCheckout();
void lockCounter(int seconds);
void unlockCounter(const char* by);

String formatMoney(long amount) {
  String raw = String(amount);
  String result = "";
  int len = raw.length();
  for (int i = 0; i < len; i++) {
    if (i > 0 && (len - i) % 3 == 0) result += ".";
    result += raw[i];
  }
  return result;
}

String getUID() {
  String uid = "";
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) uid += "0";
    uid += String(rfid.uid.uidByte[i], HEX);
    if (i < rfid.uid.size - 1) uid += ":";
  }
  uid.toUpperCase();
  return uid;
}

int findCartByUid(const String& uid) {
  for (int i = 0; i < cartCount; i++) {
    if (uid.equalsIgnoreCase(cart[i].uid)) return i;
  }
  return -1;
}

int countSKU(const char* sku) {
  int n = 0;
  for (int i = 0; i < cartCount; i++) {
    if (strcmp(cart[i].sku, sku) == 0) n++;
  }
  return n;
}

String newCheckoutId() {
  char buf[24];
  snprintf(buf, sizeof(buf), "%08X%08X", (unsigned int)esp_random(), (unsigned int)millis());
  return String(DEVICE_ID) + "-" + String(buf);
}

void recalcTotal() {
  pendingCheckoutId = "";

  subtotalAmount = 0;
  for (int i = 0; i < cartCount; i++) subtotalAmount += cart[i].price;

  discountAmount = 0;
  if (voucherUid.length() > 0 && cartCount > 0) {
    discountAmount = voucherFixed + (subtotalAmount * voucherPercent) / 100;
    if (discountAmount > subtotalAmount) discountAmount = subtotalAmount;
  }
  totalAmount = subtotalAmount - discountAmount;
}

void resetVoucher() {
  voucherUid = "";
  voucherFixed = 0;
  voucherPercent = 0;
}

unsigned long ledOffAt = 0;
const unsigned long LED_ON_MS = 700;

void ledsOff() {
  digitalWrite(LED_GREEN_PIN, LOW);
  digitalWrite(LED_RED_PIN,   LOW);
}

void ledSuccess() {
  digitalWrite(LED_GREEN_PIN, HIGH);
  digitalWrite(LED_RED_PIN,   LOW);
  ledOffAt = millis() + LED_ON_MS;
}

void ledError() {
  digitalWrite(LED_GREEN_PIN, LOW);
  digitalWrite(LED_RED_PIN,   HIGH);
  ledOffAt = millis() + LED_ON_MS;
}

struct Note { uint16_t freq; uint16_t ms; };

const Note SEQ_SUCCESS[]  = {{2500, 80}};
const Note SEQ_REMOVE[]   = {{1200, 80}, {0, 20}, {800, 80}};
const Note SEQ_ERROR[]    = {{400, 300}};
const Note SEQ_CHECKOUT[] = {{1000, 80}, {0, 20}, {1500, 80}, {0, 20}, {2200, 180}};
const Note SEQ_WAKE[]     = {{1800, 50}, {0, 20}, {1800, 50}};
const Note SEQ_ALARM[]    = {{900, 150}, {0, 60}, {600, 150}, {0, 60}, {900, 150}, {0, 60}, {600, 250}};

const Note* beepSeq = nullptr;
uint8_t beepLen = 0;
uint8_t beepIdx = 0;
unsigned long beepNoteEnd = 0;

void beepStartNote() {
  if (beepIdx >= beepLen) {
    noTone(BUZZER_PIN);
    beepSeq = nullptr;
    return;
  }
  Note n = beepSeq[beepIdx];
  if (n.freq > 0) tone(BUZZER_PIN, n.freq);
  else            noTone(BUZZER_PIN);
  beepNoteEnd = millis() + n.ms;
}

void beepPlay(const Note* seq, uint8_t len) {
  beepSeq = seq;
  beepLen = len;
  beepIdx = 0;
  beepStartNote();
}

#define BEEP(seq) beepPlay(seq, sizeof(seq) / sizeof(seq[0]))

void serviceActuators() {
  unsigned long now = millis();
  if (beepSeq && now >= beepNoteEnd) {
    beepIdx++;
    beepStartNote();
  }
  if (ledOffAt != 0 && now >= ledOffAt) {
    ledOffAt = 0;
    ledsOff();
  }
  if (alertBlinkLeft > 0 && now >= alertNextToggle) {
    alertBlinkLeft--;
    digitalWrite(LED_RED_PIN, alertBlinkLeft % 2 ? HIGH : LOW);
    alertNextToggle = now + 200;
  }
}

void startAlertBlink(int times) {
  alertBlinkLeft  = times * 2;
  alertNextToggle = 0;
  ledOffAt = 0;
}

bool busyCheckout() {
  if (!checkoutPending) return false;
  showNotification("DANG THANH TOAN...", COLOR_INFO);
  return true;
}

bool busyLocked() {
  if (!lockedState) return false;
  showNotification("QUAY TAM KHOA - GOI NHAN VIEN", COLOR_ERROR);
  BEEP(SEQ_ERROR);
  return true;
}

void connectWiFi() {
  Serial.print("[WiFi] Connecting to ");
  Serial.println(WIFI_SSID);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 10000) {
    delay(200);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("[WiFi] Connected, IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("[WiFi] Connection failed!");
  }
}

bool publishJson(const char* topic, const JsonDocument& doc, bool retained = false) {
  if (!mqtt.connected()) return false;
  String out;
  out.reserve(256);
  serializeJson(doc, out);
  return mqtt.publish(topic, out.c_str(), retained);
}

void publishTelemetry() {
  JsonDocument doc;
  doc["deviceId"]  = DEVICE_ID;
  doc["cartCount"] = cartCount;
  doc["subtotal"]  = subtotalAmount;
  doc["discount"]  = discountAmount;
  doc["total"]     = totalAmount;
  if (voucherUid.length() > 0) doc["voucherUid"] = voucherUid;

  JsonArray items = doc["items"].to<JsonArray>();
  for (int i = 0; i < cartCount; i++) {
    bool seen = false;
    for (int j = 0; j < i; j++) {
      if (strcmp(cart[j].sku, cart[i].sku) == 0) { seen = true; break; }
    }
    if (seen) continue;

    JsonObject it = items.add<JsonObject>();
    it["sku"]   = cart[i].sku;
    it["name"]  = cart[i].name;
    it["price"] = cart[i].price;
    JsonArray uids = it["uids"].to<JsonArray>();
    for (int k = i; k < cartCount; k++) {
      if (strcmp(cart[k].sku, cart[i].sku) == 0) uids.add(cart[k].uid);
    }
    it["qty"] = (int)uids.size();
  }

  bool ok = publishJson(TOPIC_TELEMETRY, doc, true);
  Serial.print("[MQTT TX] Telemetry ");
  Serial.println(ok ? "OK" : "FAILED");
}

void publishScanEvent(const char* action, const CartItem& it) {
  JsonDocument doc;
  doc["event"]     = "scan";
  doc["action"]    = action;
  doc["uid"]       = it.uid;
  doc["sku"]       = it.sku;
  doc["name"]      = it.name;
  doc["price"]     = it.price;
  doc["qty"]       = countSKU(it.sku);
  doc["cartCount"] = cartCount;
  doc["total"]     = totalAmount;
  publishJson(TOPIC_EVENT, doc);
}

void publishPresenceEvent(bool present) {
  JsonDocument doc;
  doc["event"]   = "presence";
  doc["present"] = present;
  doc["ts"]      = millis();
  publishJson(TOPIC_EVENT, doc);
}

void publishButtonEvent(const char* action) {
  JsonDocument doc;
  doc["event"]  = "button";
  doc["action"] = action;
  publishJson(TOPIC_EVENT, doc);
}

void publishLockEvent(bool locked, const char* by, int seconds = 0) {
  JsonDocument doc;
  doc["event"]  = "lock";
  doc["locked"] = locked;
  if (locked) doc["seconds"] = seconds;
  else        doc["by"]      = by;
  publishJson(TOPIC_EVENT, doc);
}

void publishCmdResult(const String& cmd, bool ok) {
  JsonDocument doc;
  doc["event"] = "cmd_result";
  doc["cmd"]   = cmd;
  doc["ok"]    = ok;
  publishJson(TOPIC_EVENT, doc);
}

bool publishCheckout() {
  JsonDocument doc;
  doc["event"]      = "checkout";
  doc["checkoutId"] = pendingCheckoutId;
  if (voucherUid.length() > 0) doc["voucherUid"] = voucherUid;
  doc["items"] = cartCount;
  doc["total"] = totalAmount;
  JsonArray u = doc["uids"].to<JsonArray>();
  for (int i = 0; i < cartCount; i++) u.add(cart[i].uid);

  bool ok = publishJson(TOPIC_EVENT, doc);
  Serial.println(ok ? "[MQTT TX] Checkout request published"
                    : "[MQTT TX] Checkout publish FAILED");
  return ok;
}

void clearCart(bool notify) {
  cartCount = 0;
  cartPage = 0;
  resetVoucher();
  recalcTotal();

  drawCart();
  publishTelemetry();
  if (notify) showNotification("DA XOA GIO HANG", COLOR_INFO);
  ledsOff();
  Serial.println("[CART] Cart cleared.");
}

bool addToCart(const char* uid, const char* sku, const char* name, long price) {
  if (cartCount >= MAX_CART_ITEMS) return false;
  CartItem& c = cart[cartCount];
  strlcpy(c.uid,  uid,  sizeof(c.uid));
  strlcpy(c.sku,  sku,  sizeof(c.sku));
  strlcpy(c.name, name, sizeof(c.name));
  c.price = price;
  cartCount++;

  recalcTotal();
  cartPage = (cartCount - 1) / ITEMS_PER_PAGE;
  return true;
}

void removeCartAt(int i) {
  CartItem removed = cart[i];
  for (int j = i; j < cartCount - 1; j++) cart[j] = cart[j + 1];
  cartCount--;

  if (cartCount == 0) {
    resetVoucher();
    cartPage = 0;
  }
  recalcTotal();

  drawCart();
  publishTelemetry();
  BEEP(SEQ_REMOVE);
  showNotification("- " + String(removed.name), COLOR_INFO);
  publishScanEvent("remove", removed);
  Serial.print("[CART] Removed UID: "); Serial.println(removed.uid);
}

void removeByUID(const String& uid) {
  int i = findCartByUid(uid);
  if (i >= 0) { removeCartAt(i); return; }
  showNotification("UID KHONG CO TRONG GIO", COLOR_ERROR);
  ledError();
  BEEP(SEQ_ERROR);
}

void removeBySKU(const String& sku) {
  for (int i = cartCount - 1; i >= 0; i--) {
    if (sku.equalsIgnoreCase(cart[i].sku)) { removeCartAt(i); return; }
  }
  showNotification("SKU KHONG CO TRONG GIO", COLOR_ERROR);
  ledError();
  BEEP(SEQ_ERROR);
}

void doCheckout() {
  if (cartCount == 0) {
    showNotification("GIO HANG TRONG", COLOR_ERROR);
    ledError();
    BEEP(SEQ_ERROR);
    return;
  }
  if (busyCheckout()) return;
  if (busyLocked()) return;

  if (!mqtt.connected()) {
    showNotification("MAT KET NOI - THU LAI", COLOR_ERROR);
    ledError();
    BEEP(SEQ_ERROR);
    return;
  }

  if (pendingCheckoutId.length() == 0) pendingCheckoutId = newCheckoutId();

  printCartSerial();
  if (!publishCheckout()) {
    showNotification("GUI DON THAT BAI", COLOR_ERROR);
    ledError();
    BEEP(SEQ_ERROR);
    return;
  }

  checkoutPending = true;
  checkoutSentAt  = millis();
  showNotification("DANG THANH TOAN...", COLOR_INFO);
}

void handleAck(JsonDocument& doc) {
  const char* id = doc["checkoutId"] | "";
  if (id[0] == '\0' || pendingCheckoutId != id) return;

  checkoutPending = false;

  if (doc["ok"] | false) {
    String code     = String((const char*)(doc["orderCode"] | ""));
    long serverTotal = doc["total"] | totalAmount;

    Serial.print("[ACK] Don hang: "); Serial.println(code);
    if (serverTotal != totalAmount) {
      Serial.print("[ACK] CANH BAO: server tinh ");
      Serial.print(serverTotal);
      Serial.print(" khac man hinh ");
      Serial.println(totalAmount);
    }

    clearCart(false);
    BEEP(SEQ_CHECKOUT);
    ledSuccess();
    ledOffAt = millis() + 1200;
    showNotification(code, COLOR_SUCCESS);
    return;
  }

  String err = String((const char*)(doc["error"] | ""));
  Serial.print("[ACK] Thanh toan that bai: "); Serial.println(err);

  String text = "THANH TOAN THAT BAI";
  if (err == "UNKNOWN_UID")          text = "THE KHONG CO TREN HE THONG";
  else if (err == "NOT_IN_STOCK")    text = "SAN PHAM DA BAN/KHONG KHA DUNG";
  else if (err == "VOUCHER_INVALID") text = "VOUCHER HET HAN / HET LUOT";
  else if (err == "DB_ERROR")        text = "LOI SERVER - THU LAI";

  showNotification(text, COLOR_ERROR);
  ledError();
  BEEP(SEQ_ERROR);
}

String lookupErrorText(const String& err) {
  if (err == "UNKNOWN_UID")      return "THE CHUA DANG KY";
  if (err == "NOT_IN_STOCK")     return "SAN PHAM DA BAN/KHONG BAN";
  if (err == "VOUCHER_INVALID")  return "VOUCHER HET HAN / HET LUOT";
  if (err == "CARD_INACTIVE")    return "THE DA BI KHOA";
  if (err == "DB_ERROR")         return "LOI SERVER - THU LAI";
  return "KHONG TRA CUU DUOC THE";
}

void handleLookupReply(JsonDocument& doc) {
  const char* uid = doc["uid"] | "";
  if (!lookupPending || !lookupUid.equalsIgnoreCase(uid)) return;
  lookupPending = false;

  if (!(doc["ok"] | false)) {
    showNotification(lookupErrorText(String((const char*)(doc["error"] | ""))), COLOR_ERROR);
    ledError();
    BEEP(SEQ_ERROR);
    return;
  }

  String kind = String((const char*)(doc["kind"] | ""));

  if (lockedState) {
    if (kind == "ADMIN") unlockCounter("admin_card");
    else                 busyLocked();
    return;
  }

  if (kind == "ADMIN") {
    Serial.println("[ADMIN] Master card -> Clearing cart");
    clearCart(false);
    showNotification("ADMIN: DA XOA GIO HANG", COLOR_INFO);
    BEEP(SEQ_CHECKOUT);
    return;
  }

  if (kind == "VOUCHER") {
    if (cartCount == 0) {
      showNotification("GIO HANG TRONG", COLOR_ERROR);
      BEEP(SEQ_ERROR);
      return;
    }
    if (voucherUid.length() > 0) {
      showNotification("DA AP DUNG VOUCHER", COLOR_ERROR);
      BEEP(SEQ_ERROR);
      return;
    }
    voucherUid     = lookupUid;
    voucherFixed   = doc["fixed"]   | 0L;
    voucherPercent = doc["percent"] | 0;
    recalcTotal();
    drawCart();
    showNotification("AP DUNG VOUCHER -" + formatMoney(discountAmount), COLOR_SUCCESS);
    ledSuccess();
    BEEP(SEQ_SUCCESS);
    publishTelemetry();
    return;
  }

  if (kind == "PRODUCT") {
    if (findCartByUid(lookupUid) >= 0) return;

    const char* sku  = doc["sku"]  | "";
    const char* name = doc["name"] | "";
    long price       = doc["price"] | 0L;

    if (!addToCart(lookupUid.c_str(), sku, name, price)) {
      showNotification("GIO HANG DA DAY", COLOR_ERROR);
      ledError();
      BEEP(SEQ_ERROR);
      return;
    }
    ledSuccess();
    BEEP(SEQ_SUCCESS);
    drawCart();
    showNotification("+ " + String(name), COLOR_SUCCESS);
    publishScanEvent("add", cart[cartCount - 1]);
    publishTelemetry();
    printCartSerial();
    return;
  }

  showNotification("LOAI THE KHONG HO TRO", COLOR_ERROR);
  BEEP(SEQ_ERROR);
}

void lockCounter(int seconds) {
  if (seconds < 5)    seconds = 5;
  if (seconds > 3600) seconds = 3600;
  lockedState  = true;
  lockedUntil  = millis() + (unsigned long)seconds * 1000UL;
  lookupPending = false;
  startAlertBlink(6);
  BEEP(SEQ_ALARM);
  drawCart();
  showNotification("QUAY TAM KHOA - GOI NHAN VIEN", COLOR_ERROR);
  publishLockEvent(true, "", seconds);
  Serial.print("[LOCK] Khoa quay "); Serial.print(seconds); Serial.println("s");
}

void unlockCounter(const char* by) {
  if (!lockedState) return;
  lockedState = false;
  lockedUntil = 0;
  alertBlinkLeft = 0;
  ledsOff();
  drawCart();
  showNotification("DA MO KHOA QUAY", COLOR_SUCCESS);
  BEEP(SEQ_SUCCESS);
  publishLockEvent(false, by);
  Serial.print("[LOCK] Mo khoa boi "); Serial.println(by);
}

bool executeCommand(JsonDocument& doc, const String& cmd) {
  if (cmd == "sync") {
    mqtt.publish(TOPIC_STATUS, "online", true);
    publishTelemetry();
    return true;
  }

  if (cmd == "checkout") { doCheckout(); return true; }

  if (cmd == "alert") {
    String level = String((const char*)(doc["level"] | "warning"));
    String text  = String((const char*)(doc["text"]  | "CANH BAO"));
    showNotification(text, level == "info" ? COLOR_INFO : COLOR_ERROR);
    startAlertBlink(level == "critical" ? 6 : 3);
    BEEP(SEQ_ALARM);
    return true;
  }
  if (cmd == "lock")   { lockCounter(doc["seconds"] | 30); return true; }
  if (cmd == "unlock") { unlockCounter("remote"); return true; }

  if (cmd == "clear" || cmd == "remove" || cmd == "remove_sku") {
    if (busyCheckout()) return false;
  }

  if (cmd == "clear") {
    String reason = String((const char*)(doc["reason"] | ""));
    if (reason == "auto_idle") {
      clearCart(false);
      showNotification("TU DONG XOA GIO (KHONG CO KHACH)", COLOR_INFO);
    } else {
      clearCart();
    }
    return true;
  }

  if (cmd == "remove") {
    String uid = String((const char*)(doc["uid"] | ""));
    if (uid.length() > 0) { removeByUID(uid); return true; }
  } else if (cmd == "remove_sku") {
    String sku = String((const char*)(doc["sku"] | ""));
    if (sku.length() > 0) { removeBySKU(sku); return true; }
  }
  return false;
}

void handleCommand(JsonDocument& doc) {
  String cmd = String((const char*)(doc["cmd"] | ""));
  Serial.print("[CMD] "); Serial.println(cmd);

  bool ok = executeCommand(doc, cmd);
  if (!ok && !checkoutPending) {
    showNotification("LENH KHONG HOP LE", COLOR_ERROR);
    ledError();
    BEEP(SEQ_ERROR);
  }
  publishCmdResult(cmd, ok);
}

void mqttCallback(char* topic, byte* payload, unsigned int length) {
  JsonDocument doc;
  DeserializationError e = deserializeJson(doc, payload, length);
  if (e) {
    Serial.print("[MQTT RX] JSON loi: "); Serial.println(e.c_str());
    return;
  }
  Serial.print("[MQTT RX] "); Serial.println(topic);

  if      (strcmp(topic, TOPIC_ACK)    == 0) handleAck(doc);
  else if (strcmp(topic, TOPIC_LOOKUP) == 0) handleLookupReply(doc);
  else if (strcmp(topic, TOPIC_COMMAND) == 0) handleCommand(doc);
}

void mqttReconnect() {
  if (mqtt.connected()) return;

  unsigned long now = millis();
  if (now - lastReconnectAttempt < 3000) return;
  lastReconnectAttempt = now;

  Serial.print("[MQTT] Connecting... ");
  String cid = String(DEVICE_ID) + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  bool hasAuth = MQTT_USER[0] != '\0';

  if (mqtt.connect(cid.c_str(), hasAuth ? MQTT_USER : nullptr, hasAuth ? MQTT_PASS : nullptr,
                   TOPIC_STATUS, 1, true, "offline")) {
    Serial.println("OK");
    mqtt.publish(TOPIC_STATUS, "online", true);
    mqtt.subscribe(TOPIC_COMMAND);
    mqtt.subscribe(TOPIC_ACK);
    mqtt.subscribe(TOPIC_LOOKUP);
    publishTelemetry();
  } else {
    Serial.print("FAILED rc="); Serial.println(mqtt.state());
  }
}

void maintainNetwork() {
  unsigned long now = millis();

  if (WiFi.status() != WL_CONNECTED) {
    if (now - lastWifiAttempt >= 5000) {
      lastWifiAttempt = now;
      Serial.println("[WiFi] Reconnecting...");
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASS);
    }
    return;
  }

  if (!mqtt.connected()) mqttReconnect();
  mqtt.loop();
}

void drawHeader() {
  tft.fillRect(0, 0, 240, HEADER_HEIGHT, COLOR_HEADER);
  tft.setTextColor(ILI9341_WHITE);
  tft.setTextSize(2);
  tft.setCursor(24, 8);
  tft.print("SMART CHECKOUT");

  tft.setTextSize(1);
  tft.setCursor(45, 29);
  tft.print("MULTI-SCAN | TIER-2");
}

void drawFooter() {
  int y = 320 - FOOTER_HEIGHT;
  tft.fillRect(0, y, 240, FOOTER_HEIGHT, ILI9341_BLACK);
  tft.drawFastHLine(0, y, 240, COLOR_LINE);

  tft.setTextSize(1);
  tft.setTextColor(ILI9341_LIGHTGREY);
  tft.setCursor(8, y + 8);
  tft.print("Items:");

  tft.setTextColor(ILI9341_WHITE);
  tft.setCursor(50, y + 8);
  tft.print(cartCount);

  if (discountAmount > 0) {
    tft.setTextColor(ILI9341_ORANGE);
    tft.setCursor(75, y + 8);
    tft.print("-" + formatMoney(discountAmount));
  }

  tft.setTextColor(mqtt.connected() ? ILI9341_GREEN : ILI9341_RED);
  tft.setCursor(170, y + 8);
  tft.print(mqtt.connected() ? "MQTT:ON" : "MQTT:OFF");

  tft.setTextSize(2);
  tft.setTextColor(COLOR_TOTAL);
  tft.setCursor(8, y + 25);
  tft.print("TOTAL");

  String totalText = formatMoney(totalAmount) + " VND";
  int16_t x1, y1;
  uint16_t w, h;
  tft.getTextBounds(totalText, 0, 0, &x1, &y1, &w, &h);
  tft.setCursor(232 - w, y + 25);
  tft.print(totalText);
}

void drawCartItem(int displayPosition, int cartIndex) {
  int y = LIST_TOP + displayPosition * ITEM_HEIGHT;
  const CartItem& it = cart[cartIndex];

  tft.drawFastHLine(5, y + ITEM_HEIGHT - 1, 230, COLOR_LINE);

  tft.setTextSize(2);
  tft.setTextColor(ILI9341_CYAN);
  tft.setCursor(7, y + 5);
  tft.print(cartIndex + 1);
  tft.print(".");

  String shortName = String(it.name);
  if (shortName.length() > 12) {
    shortName = shortName.substring(0, 10) + "..";
  }
  String label = shortName + " (x" + String(countSKU(it.sku)) + ")";
  tft.setTextColor(COLOR_TEXT);
  tft.setCursor(35, y + 5);
  tft.print(label);

  tft.setTextSize(1);
  tft.setTextColor(COLOR_PRICE);
  tft.setCursor(35, y + 28);
  tft.print(formatMoney(it.price) + " VND");

  tft.setTextColor(ILI9341_DARKGREY);
  tft.setCursor(130, y + 28);
  tft.print(it.uid);
}

void drawLockScreen() {
  tft.fillRect(0, LIST_TOP, 240, LIST_BOTTOM - LIST_TOP, COLOR_BG);
  tft.drawRect(20, 90, 200, 110, COLOR_ERROR);
  tft.setTextSize(2);
  tft.setTextColor(COLOR_ERROR);
  tft.setCursor(48, 105);
  tft.print("QUAY TAM KHOA");

  long left = lockedUntil > millis() ? (long)((lockedUntil - millis()) / 1000) + 1 : 0;
  tft.setTextSize(1);
  tft.setTextColor(ILI9341_WHITE);
  tft.setCursor(34, 135);
  tft.print("Quet loi nhieu lan lien tiep");
  tft.setCursor(34, 150);
  tft.print("Quet the ADMIN de mo khoa");
  tft.setTextColor(ILI9341_YELLOW);
  tft.setCursor(34, 170);
  tft.print("Tu mo sau: " + String(left) + "s   ");
  drawFooter();
}

void drawCart() {
  if (lockedState) { drawLockScreen(); return; }
  tft.fillRect(0, LIST_TOP, 240, LIST_BOTTOM - LIST_TOP, COLOR_BG);

  if (cartCount == 0) {
    tft.setTextSize(2);
    tft.setTextColor(ILI9341_LIGHTGREY);
    tft.setCursor(48, 120);
    tft.print("GIO HANG TRONG");

    tft.setTextSize(1);
    tft.setCursor(38, 155);
    tft.print("Quet RFID / De 2-3 the");

    drawFooter();
    return;
  }

  int pageCount = (cartCount + ITEMS_PER_PAGE - 1) / ITEMS_PER_PAGE;
  if (cartPage >= pageCount) cartPage = pageCount - 1;

  int startIndex = cartPage * ITEMS_PER_PAGE;
  for (int i = 0; i < ITEMS_PER_PAGE; i++) {
    int idx = startIndex + i;
    if (idx >= cartCount) break;
    drawCartItem(i, idx);
  }

  if (pageCount > 1) {
    tft.setTextSize(1);
    tft.setTextColor(ILI9341_LIGHTGREY);
    tft.setCursor(188, HEADER_HEIGHT + 1);
    tft.print(String(cartPage + 1) + "/" + String(pageCount));
  }

  drawFooter();
}

void showNotification(String message, uint16_t color) {
  int y = HEADER_HEIGHT;
  tft.fillRect(0, y, 240, 28, color);

  if (message.length() > 38) {
    message = message.substring(0, 35) + "...";
  }

  tft.setTextColor(ILI9341_WHITE);
  tft.setTextSize(1);

  int16_t x1, y1;
  uint16_t w, h;
  tft.getTextBounds(message, 0, 0, &x1, &y1, &w, &h);

  tft.setCursor(w >= 240 ? 0 : (240 - w) / 2, y + 10);
  tft.print(message);

  notificationUntil = millis() + NOTIFICATION_TIME;
}

void printCartSerial() {
  Serial.println("\n======================================");
  Serial.println("          SHOPPING CART");
  Serial.println("======================================");
  for (int i = 0; i < cartCount; i++) {
    Serial.print(i + 1); Serial.print(". ");
    Serial.print(cart[i].name);
    Serial.print(" | UID=");   Serial.print(cart[i].uid);
    Serial.print(" | SKU=");   Serial.print(cart[i].sku);
    Serial.print(" | Price="); Serial.println(cart[i].price);
  }
  Serial.println("--------------------------------------");
  Serial.print("Items:    "); Serial.println(cartCount);
  Serial.print("Subtotal: "); Serial.println(subtotalAmount);
  Serial.print("Discount: "); Serial.println(discountAmount);
  Serial.print("TOTAL:    "); Serial.println(totalAmount);
  Serial.println("======================================\n");
}

void handleRFID(const String& uid) {
  if (busyCheckout()) return;

  unsigned long now = millis();
  if (uid == lastScannedUID && (now - lastScanTime < SCAN_COOLDOWN_MS)) return;
  lastScannedUID = uid;
  lastScanTime = now;

  Serial.println("--------------------------------------");
  Serial.print("RFID UID: "); Serial.println(uid);

  if (voucherUid.length() > 0 && uid.equalsIgnoreCase(voucherUid)) {
    if (busyLocked()) return;
    resetVoucher();
    recalcTotal();
    drawCart();
    publishTelemetry();
    BEEP(SEQ_REMOVE);
    showNotification("DA GO VOUCHER", COLOR_INFO);
    return;
  }

  int idx = findCartByUid(uid);
  if (idx >= 0) {
    if (busyLocked()) return;
    removeCartAt(idx);
    return;
  }

  if (lookupPending) {
    showNotification("DANG TRA CUU...", COLOR_INFO);
    return;
  }
  if (!mqtt.connected()) {
    showNotification("MAT KET NOI SERVER", COLOR_ERROR);
    ledError();
    BEEP(SEQ_ERROR);
    return;
  }

  JsonDocument doc;
  doc["event"] = "lookup";
  doc["uid"]   = uid;
  if (!publishJson(TOPIC_EVENT, doc)) {
    showNotification("GUI TRA CUU THAT BAI", COLOR_ERROR);
    ledError();
    BEEP(SEQ_ERROR);
    return;
  }

  lookupUid     = uid;
  lookupPending = true;
  lookupSentAt  = now;
  showNotification("DANG TRA CUU...", COLOR_INFO);
}

void pollPIR() {
  unsigned long now = millis();

  if (digitalRead(PIR_PIN) == HIGH) {
    lastPirHigh = now;
    if (!presenceActive) {
      presenceActive = true;
      BEEP(SEQ_WAKE);
      showNotification("KHACH DA TOI QUAY", COLOR_INFO);
      publishPresenceEvent(true);
    }
  } else if (presenceActive && (now - lastPirHigh > PIR_HOLD_MS)) {
    presenceActive = false;
    publishPresenceEvent(false);
  }
}

void pollButton() {
  bool raw = digitalRead(BUTTON_PIN);
  unsigned long now = millis();

  if (raw != btnRaw) {
    btnRaw = raw;
    btnLastChange = now;
  }

  if (now - btnLastChange >= DEBOUNCE_MS && btnStable != btnRaw) {
    btnStable = btnRaw;

    if (btnStable == LOW) {
      btnPressStart = now;
      btnLongFired = false;
    } else if (!btnLongFired) {
      if (busyLocked()) return;
      Serial.println("[BTN] Short press -> Checkout");
      publishButtonEvent("checkout");
      doCheckout();
    }
  }

  if (btnStable == LOW && !btnLongFired && (now - btnPressStart >= LONG_PRESS_MS)) {
    btnLongFired = true;
    if (busyCheckout()) return;
    if (busyLocked()) return;
    Serial.println("[BTN] Long press -> Reset Cart");
    publishButtonEvent("clear");
    clearCart();
  }
}

void setup() {
  Serial.begin(115200);

  pinMode(LED_GREEN_PIN, OUTPUT);
  pinMode(LED_RED_PIN,   OUTPUT);
  pinMode(BUZZER_PIN,    OUTPUT);
  pinMode(PIR_PIN,       INPUT);
  pinMode(BUTTON_PIN,    INPUT_PULLUP);
  ledsOff();

  SPI.begin(18, 19, 23);

  tft.begin();
  tft.setRotation(0);
  tft.setTextWrap(false);
  tft.fillScreen(COLOR_BG);
  drawHeader();

  tft.setTextColor(ILI9341_WHITE);
  tft.setTextSize(2);
  tft.setCursor(45, 130);
  tft.print("Initializing...");

  snprintf(TOPIC_TELEMETRY, sizeof(TOPIC_TELEMETRY), "smartcheckout/%s/telemetry", DEVICE_ID);
  snprintf(TOPIC_EVENT,     sizeof(TOPIC_EVENT),     "smartcheckout/%s/event",     DEVICE_ID);
  snprintf(TOPIC_STATUS,    sizeof(TOPIC_STATUS),    "smartcheckout/%s/status",    DEVICE_ID);
  snprintf(TOPIC_COMMAND,   sizeof(TOPIC_COMMAND),   "smartcheckout/%s/command",   DEVICE_ID);
  snprintf(TOPIC_ACK,       sizeof(TOPIC_ACK),       "smartcheckout/%s/ack",       DEVICE_ID);
  snprintf(TOPIC_LOOKUP,    sizeof(TOPIC_LOOKUP),    "smartcheckout/%s/lookup",    DEVICE_ID);

#if USE_TLS
  netClient.setInsecure();
#endif

  connectWiFi();
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(mqttCallback);
  mqtt.setKeepAlive(15);
  mqtt.setBufferSize(4096);
  mqtt.setSocketTimeout(3);
  mqttReconnect();

  rfid.PCD_Init();
  delay(100);

  tft.fillScreen(COLOR_BG);
  drawHeader();
  drawCart();

  Serial.println("\n======================================");
  Serial.println("  SMART CHECKOUT v2 - READY");
  Serial.println("======================================\n");
}

void loop() {
  maintainNetwork();
  serviceActuators();

  if (checkoutPending && millis() - checkoutSentAt > ACK_TIMEOUT_MS) {
    checkoutPending = false;
    Serial.println("[CHECKOUT] Timeout ack -> giu gio hang, bam lai de thu lai");
    showNotification("KHONG NHAN DUOC XAC NHAN", COLOR_ERROR);
    ledError();
    BEEP(SEQ_ERROR);
  }

  if (lookupPending && millis() - lookupSentAt > LOOKUP_TIMEOUT_MS) {
    lookupPending = false;
    showNotification("SERVER KHONG PHAN HOI", COLOR_ERROR);
    ledError();
    BEEP(SEQ_ERROR);
  }

  if (lockedState) {
    if ((long)(millis() - lockedUntil) >= 0) {
      unlockCounter("timeout");
    } else if (notificationUntil == 0 && millis() - lastLockDraw >= 1000) {
      lastLockDraw = millis();
      drawLockScreen();
    }
  }

  pollPIR();
  pollButton();

  bool m = mqtt.connected();
  if (m != lastMqttShown) {
    lastMqttShown = m;
    drawFooter();
  }

  if (notificationUntil != 0 && millis() >= notificationUntil) {
    notificationUntil = 0;
    drawCart();
  }

  if (cartCount > ITEMS_PER_PAGE && notificationUntil == 0 && millis() - lastPageFlip > 3000) {
    lastPageFlip = millis();
    int pages = (cartCount + ITEMS_PER_PAGE - 1) / ITEMS_PER_PAGE;
    cartPage = (cartPage + 1) % pages;
    drawCart();
  }

  if (!rfid.PICC_IsNewCardPresent()) return;
  if (!rfid.PICC_ReadCardSerial())   return;

  String uid = getUID();
  handleRFID(uid);

  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}