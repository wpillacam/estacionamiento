#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <esp_system.h>
#include <time.h>
#include "config.h"

// Dos carriles unidireccionales. Salida NPN activa en nivel bajo mediante interfaz a 3,3 V.
constexpr uint8_t ENTRY_PIN = 26, EXIT_PIN = 27;
constexpr uint32_t DEBOUNCE_MS = 2000, STABLE_MS = 45, HEARTBEAT_MS = 60000;
constexpr uint16_t QUEUE_SIZE = 192;
struct Event {
  char id[37];
  uint8_t direction;
};
struct Journal {
  uint16_t head;
  uint16_t length;
  bool degraded;
  Event events[QUEUE_SIZE];
};
Preferences storage;
Journal journal{};
SemaphoreHandle_t queueMutex;
struct Beam {
  uint8_t pin, direction;
  bool raw, stable;
  uint32_t changed, last;
};
Beam entry{ENTRY_PIN,1,false,false,0,0}, exitBeam{EXIT_PIN,2,false,false,0,0};
void sample(Beam &beam,uint32_t now);
int sendEvent(const Event &event,bool synchronized);

void newId(char (&id)[37]) {
  uint8_t bytes[16];
  esp_fill_random(bytes,sizeof(bytes));
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  snprintf(id,sizeof(id),"%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
    bytes[0],bytes[1],bytes[2],bytes[3],bytes[4],bytes[5],bytes[6],bytes[7],bytes[8],bytes[9],bytes[10],bytes[11],bytes[12],bytes[13],bytes[14],bytes[15]);
}

bool persist() {
  if(storage.putBytes("journal",&journal,sizeof(journal))==sizeof(journal)) return true;
  journal.degraded=true;
  Serial.println("Error NVS: revisar y reconciliar conteo");
  return false;
}

void enqueue(uint8_t direction) {
  xSemaphoreTake(queueMutex,portMAX_DELAY);
  if(journal.length<QUEUE_SIZE) {
    Event &e=journal.events[(journal.head+journal.length)%QUEUE_SIZE];
    newId(e.id);
    e.direction=direction;
    journal.length++;
    persist();
  } else if(!journal.degraded) {
    journal.degraded=true;
    persist();
    Serial.println("Cola llena: detener ingreso o registrar manualmente");
  }
  xSemaphoreGive(queueMutex);
}

void sample(Beam &beam,uint32_t now) {
  const bool raw=digitalRead(beam.pin)==LOW;
  if(raw!=beam.raw){beam.raw=raw;beam.changed=now;}
  if(raw==beam.stable||now-beam.changed<STABLE_MS)return;
  beam.stable=raw;
  if(raw&&now-beam.last>=DEBOUNCE_MS){beam.last=now;enqueue(beam.direction);}
}

int sendEvent(const Event &event,bool synchronized) {
  WiFiClientSecure client;
  client.setCACert(ROOT_CA);
  client.setHandshakeTimeout(4);
  HTTPClient http;
  if(!http.begin(client,EVENT_URL))return -1;
  http.setConnectTimeout(3500);
  http.setTimeout(3500);
  http.addHeader("Content-Type","application/json");
  http.addHeader("X-Api-Key",API_KEY);
  const char *kind=event.direction==1?"ENTRY":event.direction==2?"EXIT":"HEARTBEAT";
  char json[160];
  snprintf(json,sizeof(json),"{\"eventId\":\"%s\",\"direction\":\"%s\",\"synchronized\":%s}",event.id,kind,synchronized?"true":"false");
  const int status=http.POST(reinterpret_cast<uint8_t *>(json),strlen(json));
  http.end();
  return status;
}

void network(void *) {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID,WIFI_PASSWORD);
  configTime(0,0,"pool.ntp.org","time.google.com");
  uint32_t retry=1000,lastBeat=millis()-HEARTBEAT_MS;
  for(;;){
    if(WiFi.status()!=WL_CONNECTED||time(nullptr)<1700000000) {
      vTaskDelay(pdMS_TO_TICKS(1000));
      continue;
    }
    Event next{};
    xSemaphoreTake(queueMutex,portMAX_DELAY);
    const bool queued=journal.length>0;
    const bool synchronized=!journal.degraded&&journal.length<=(queued?1:0);
    if(queued) next=journal.events[journal.head];
    xSemaphoreGive(queueMutex);
    if(!queued&&millis()-lastBeat<HEARTBEAT_MS){
      vTaskDelay(pdMS_TO_TICKS(200));continue;
    }
    if(!queued)newId(next.id);
    const int status=sendEvent(next,synchronized);
    if(status>=200&&status<300){
      if(queued){
        xSemaphoreTake(queueMutex,portMAX_DELAY);
        const uint16_t previous=journal.head;
        journal.head=(journal.head+1)%QUEUE_SIZE;
        journal.length--;
        if(!persist()){journal.head=previous;journal.length++;}
        xSemaphoreGive(queueMutex);
      }
      lastBeat=millis();
      retry=1000;
    }else{
      Serial.printf("HTTP %d. Reintento en %lu ms\n",status,(unsigned long)retry);
      vTaskDelay(pdMS_TO_TICKS(retry));
      retry=retry<15000?retry*2:30000;
    }
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(ENTRY_PIN,INPUT_PULLUP);pinMode(EXIT_PIN,INPUT_PULLUP);
  if(!storage.begin("parking",false)){Serial.println("NVS no disponible");while(true)delay(1000);}
  if(storage.getBytesLength("journal")==sizeof(journal))storage.getBytes("journal",&journal,sizeof(journal));
  if(journal.head>=QUEUE_SIZE||journal.length>QUEUE_SIZE){journal={};journal.degraded=true;persist();}
  queueMutex=xSemaphoreCreateMutex();
  entry.last=exitBeam.last=millis()-DEBOUNCE_MS;
  xTaskCreate(network,"wifi-post",8192,nullptr,1,nullptr);
}

void loop() {
  const uint32_t now=millis();
  sample(entry,now);sample(exitBeam,now);
  // El operador envía R por serie tras cruzar el conteo físico y vaciar la cola.
  if(Serial.available()&&Serial.read()=='R'){
    xSemaphoreTake(queueMutex,portMAX_DELAY);
    if(journal.length==0){journal.degraded=false;persist();}
    else Serial.println("Espera a que la cola se vacíe");
    xSemaphoreGive(queueMutex);
  }
  delay(5);
}
