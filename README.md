# ParkAyacucho V3.0

Marketplace de estacionamiento en Ayacucho, Perú. React, Vite, TypeScript, Tailwind, Leaflet y Zustand en el cliente. NestJS, Prisma y PostgreSQL en el servidor. Socket.IO avisa al cliente cuándo actualizar disponibilidad. La instalación de demostración usa cocheras ficticias y pagos simulados.

## Ejecutar con Docker Compose

```powershell
docker compose up --build
```

Abre [ParkAyacucho](http://localhost:3001). La API comparte origen con el frontend. Si necesitas otro puerto local, configura `APP_PORT`. El servicio aplica las migraciones de Prisma y carga los datos de ejemplo. Para una instalación anterior creada con `db push`, registra primero la migración base y después aplica la migración aditiva. PostgreSQL persiste en un volumen. `docker compose down` conserva los datos. Para operar por LAN, configura `APP_BIND=0.0.0.0` y expón el servicio al ESP32 mediante un proxy HTTPS confiable. Los valores de Compose son para desarrollo local.

| Acceso de demostración | Clave |
|---|---|
| Dueños | `demo-owner-local` |
| Ciudad | `demo-city-local` |
| Sensor de Cochera Alameda | `demo-iot-local` |

Las otras cocheras de ejemplo usan el sufijo del ID, por ejemplo `demo-iot-local-02`. El servidor almacena el SHA-256 de la clave de cada equipo. En un piloto, usa claves aleatorias diferentes, TLS y control de acceso operativo. Desactiva `DEMO_HISTORY` antes de inicializar una base de piloto para evitar cargar historial sintético. Compose arranca con un solo dueño configurable.

## Recorrido de extremo a extremo

1. Busca **Plaza de Armas**, elige fecha, duración y filtros. Los minutos a pie se aproximan con distancia geográfica, factor vial 1,25 y 75 m/min. El enlace de navegación abre una ruta peatonal en Google Maps. También puedes buscar por coordenadas locales.
2. Abre una cochera y revisa la tarifa, la comisión de 12% y el total. El servidor prorratea cada tramo. Orden de prioridad: tarifa de evento, oferta u hora muerta, hora pico y tarifa base. El descuento automático usa una lectura reciente por debajo del 30% para el tramo próximo. Los horarios se interpretan en Ayacucho.
3. Reserva como invitado con celular y placa. El servidor retiene el cupo cinco minutos por defecto y genera un QR de pago simulado para Yape, Plin o tarjeta. En **Dueños → Retención de reserva**, el operador puede elegir entre 1 y 30 minutos por cochera para las nuevas reservas. Pulsa **Simular pago** para recibir el pase QR. El navegador guarda el acceso a la última reserva en ese dispositivo. Una vez confirmado el pago, puedes crear tu cuenta y asociar la reserva con celular y contraseña.
4. En **Dueños**, el operador ingresa la clave y consulta las últimas 20 reservas de cada cochera, incluidas las pendientes de pago. Puede usar **Actualizar reservas** para comprobar una nueva de inmediato y **Validar pase** para registrar el ingreso en la cochera correspondiente. El sensor registra físicamente el vehículo en paralelo. Con el ingreso registrado, el navegador guarda las coordenadas de la cochera. Abre **Mi carro** para añadir una foto local o navegar caminando.

**Dueños → Tablero de aforo** muestra el horario de cada plaza numerada y las reservas web o manuales. Verde indica una plaza libre, amarillo una reserva o retención vigente y rojo un ingreso registrado durante su intervalo u ocupación manual. El conteo físico del sensor corresponde al local completo. Para registrar una visita por teléfono o en el mostrador, usa **Nueva reserva manual**. El sistema comprueba el cupo y el horario con las mismas reglas que la reserva web. El operador gestiona el cobro en el local.
5. En **Mi reserva**, extiende una hora por S/ 4.00 total (S/ 3.57 cochera + S/ 0.43 comisión) si hay cupo. El aviso de vencimiento aparece dentro de la aplicación durante los últimos 15 minutos. Puedes cancelar gratis hasta 10 minutos antes del inicio.
6. Si el operador marca falta de espacio al validar el pase, se reembolsan los pagos simulados y se emite un cupón de S/ 5 válido 90 días para ese celular. El sistema busca automáticamente la alternativa disponible más cercana. El conductor puede abrirla y aplicar el cupón. La alternativa se verifica nuevamente al reservar.
7. En **Dueños**, ajusta el conteo, cambia las franjas pico, crea una tarifa de evento o publica una oferta de 30% para un intervalo. Los conductores que activen **Ver ofertas cerca de mí** reciben las ofertas dentro de la aplicación. La búsqueda usa un radio peatonal estimado de 15 minutos. La disponibilidad física se mantiene independiente de las reservas. **Ciudad** muestra promedios de ocupación agregados por cochera y hora y exporta el reporte municipal en CSV.
8. En una cochera con plan mensual se puede registrar un abono simulado de S/ 180 por 30 días. La plaza numerada proviene de un inventario dedicado. Presenta el QR mensual desde **Mi reserva**. El sistema valida el ingreso de lunes a viernes, de 08:00 a 18:00.

El modelo `ParkingLot` tiene dueño `User`, tipo `kind` y estado `published`. Una futura cochera de vecino puede almacenarse con `kind = RESIDENTIAL` y usar los mismos flujos por ID. El alta pública de cocheras queda fuera del flujo actual.

## ESP32 y dos E18-D80NK

1. Instala el core **Arduino ESP32**, abre `hardware/ParkAyacucho/ParkAyacucho.ino` y copia `config.example.h` a `config.h`. Completa Wi-Fi, URL HTTPS, clave de la cochera y CA raíz válida.
2. Asigna una barrera a un carril de entrada y otra a un carril de salida. Verifica el pinout y la tensión de alimentación con la ficha de tu unidad E18-D80NK. Usa una interfaz compatible con 3,3 V para GPIO26 y GPIO27. Comprueba que el GPIO jamás recibe la tensión de alimentación del sensor. Con una salida confirmada NPN de colector abierto, usa pull-up a 3,3 V y tierra común. Para variantes con salida no compatible usa aislamiento o adaptación de nivel.
3. Alimenta ESP32 y sensores desde una fuente de respaldo con salida regulada y conmutación sin corte. Incluye el router en el respaldo si necesitas señal en vivo durante cortes. Verifica la autonomía bajo la carga real.
4. Carga el sketch. El muestreo usa 45 ms de estabilidad y 2 s entre disparos por carril. La tarea Wi-Fi envía en orden una cola NVS de 192 eventos y reintenta con espera progresiva. Cada evento conserva su ID entre reintentos. El heartbeat se envía cada minuto cuando la cola está vacía.
5. Si el servidor deja de recibir señales por más de 15 minutos, el dueño recibe una alerta en su panel. Si el equipo pierde eventos por cola llena, la disponibilidad se marca degradada. Una vez vacía la cola, compara el conteo físico, corrígelo en el panel y envía `R` por puerto serie. El siguiente heartbeat informa que el equipo vuelve a estar sincronizado.
6. En campo, prueba motos, vehículos seguidos, sol directo, lluvia, cortes y pérdida de Wi-Fi. La disponibilidad usa lecturas directas del carril. El objetivo de 98% debe medirse contra conteos físicos en el piloto antes de publicarlo como cifra.

Prueba del contrato IoT con HTTP local desde el equipo de desarrollo:

```powershell
$evento = @{ eventId = [guid]::NewGuid().ToString(); direction = 'ENTRY'; synchronized = $true } | ConvertTo-Json
Invoke-RestMethod http://localhost:3001/api/iot/event -Method Post -Headers @{ 'X-Api-Key' = 'demo-iot-local' } -ContentType 'application/json' -Body $evento
```

Al repetir la petición con el mismo ID se espera `accepted: false` y ningún incremento. Para probar salida crea otro ID con `direction = 'EXIT'`.

## Referencia de API

| Método y ruta bajo `/api` | Uso |
|---|---|
| GET `/health`, GET `/lots` | Salud, inventario, predicción histórica y búsqueda por coordenadas |
| GET `/pricing/:id` | Cotiza con `start` y `end` ISO 8601 |
| POST `/iot/event` | Evento autenticado por `X-Api-Key` |
| POST `/reservations/guest` | Retiene el cupo. Incluye `lotId`, `phone`, `plate`, `method`, `start`, `end` y `requestKey` aleatoria |
| GET `/reservations/:id` | Lee la reserva con `X-Reservation-Token` |
| POST `/reservations/:id/pay`, `/extend`, `/cancel` | Pagos confirmados de forma simulada, extensión idempotente y cancelación |
| POST `/monthly/:id` | Registra plan mensual y asigna plaza |
| GET `/ops/owner`, POST `/ops/owner/:id/:action` | Gestión con `X-Ops-Key` |
| GET `/ops/city`, GET `/ops/city.csv` | Mapa y reporte con clave municipal |

Prisma toma un bloqueo por fila de cochera durante la asignación y las mutaciones de inventario. El servidor calcula la ocupación física como entradas − salidas + ajuste manual y limita el valor mostrado a la capacidad física. El historial registra lecturas sincronizadas en intervalos de 15 minutos. La predicción es el promedio por cochera, día de semana y hora de Ayacucho en los últimos 30 días, con un mínimo de cuatro muestras. El frontend carga Leaflet y el generador QR bajo demanda. Las teselas requieren conexión a OpenStreetMap. El listado sigue disponible cuando el mapa no pueda cargar sus teselas.

Para compilar fuera de Docker usa `npm ci` y `npm run build`. Inicializa PostgreSQL con `node build/migrate.js` y ejecuta `npm run seed` antes de `npm start`. Define `DATABASE_URL`, `OWNER_KEY` y `ADMIN_KEY` en el entorno. `npm run dev` usa el proxy local de Vite para una API en el puerto 3000.

## Precios por espacio

En **Dueños → Mis precios**, abre la cochera y agrega sus espacios, aplica una plantilla o crea reglas. Define un precio individual para saltar las reglas del espacio. El evento y el mínimo por hora todavía se aplican. El conductor selecciona un espacio en el detalle y ve el desglose, la comisión y el total antes de pagar.

La tarifa de todo el intervalo se determina en la hora de inicio de Ayacucho. La regla fija de mayor prioridad define la tarifa, luego se aplican los extras y los porcentajes en orden de prioridad dentro de cada grupo. El multiplicador del evento activo más reciente se aplica al final. Para el ejemplo de Semana Santa, (S/ 5 + S/ 1) × 1,20 × 1,50 = S/ 10,80 por hora. En dos horas, el subtotal es S/ 21,60, la comisión S/ 2,59 y el total S/ 24,19. Una cotización cambiada se debe revisar antes de generar el QR. Una reserva retenida conserva la cotización que aceptó.

Las cocheras existentes empiezan con su tarifa anterior y pueden añadir plazas gradualmente. La disponibilidad combina el límite de la cochera con el estado manual y el calendario de cada espacio. Los sensores existentes cuentan el flujo a nivel cochera. El precio de día completo y el mensual de Mis precios son valores de referencia. La extensión mantiene la tarifa existente de S/ 4 y comprueba que el mismo espacio esté libre para el tramo adicional.

La migración agrega ParkingSpace, PricingRule y PriceHistory. Amplía EventPricing con un multiplicador opcional para conservar las tarifas fijas anteriores. Las reservas previas conservan sus referencias originales y sus montos.

## Lanzamiento comercial en Ayacucho

La propuesta inicial está dirigida a playas de estacionamiento cercanas a la Plaza de Armas y al centro histórico de Huamanga. La oferta permite que el dueño pruebe la gestión de plazas y reservas en una parte de su cochera antes de ampliar el uso.

| Concepto | Propuesta de lanzamiento |
|---|---|
| Alquiler piloto | **S/ 59 al mes por local**, durante los primeros tres meses, para las primeras cinco cocheras. |
| Alquiler regular | **S/ 79 al mes por local**, desde el cuarto mes, sin permanencia. El precio se comunica desde el inicio. |
| Configuración y capacitación | Incluidas para los primeros cinco locales. Cubren el registro de plazas, horarios y tarifas, y una práctica con el encargado. |
| Sensores | Equipo, instalación y calibración se cotizan aparte tras revisar los carriles, la conexión y la alimentación del local. |

El alquiler cubre la gestión de plazas, las tarifas por espacio y horario, el simulador, las reservas, el pase QR y el historial. Los pagos de la demo son simulados. El 12 % que aparece en el checkout ilustra el flujo de pago. La propuesta de lanzamiento cobra el alquiler mensual y deja cualquier comisión comercial para cuando estén habilitados los cobros reales, la liquidación y las devoluciones.

### Demostración y seguimiento

1. Pregunta al dueño cuántas plazas tiene, cuánto cobra y en qué horarios le cuesta llenar la cochera. Usa una de sus tarifas para mostrar el simulador de precios.
2. Haz una reserva de prueba, muestra el QR y valida el pase desde el panel del dueño. Acuerda qué plazas, horarios y responsables participarán en el piloto.
3. Revisa al cierre del primer mes las reservas atendidas, el uso de plazas en horas tranquilas y el tiempo que dedica el encargado. Como referencia, con una tarifa de S/ 5 por hora, la cuota regular equivale a unas 16 horas adicionales vendidas al mes en ingresos brutos. Usa los importes y costos reales de cada cochera para evaluar el resultado.

Para preparar una visita, consulta el [manual comercial con capturas](Manual%20comercial%20de%20ParkAyacucho%20con%20capturas.pdf).

## Despliegue en Vercel con Supabase

Vercel sirve el frontend de Vite y enruta las solicitudes de /api a una función NestJS. En Production configura `WARIPARK_DATABASE_URL` con el Session pooler de Supabase en el puerto 5432, SSL y el parámetro `schema=waripark`. La compilación usa esa conexión para las migraciones. En ejecución, la función usa el Transaction pooler del mismo host en el puerto 6543 con `pgbouncer=true` y una conexión por instancia de Prisma de forma predeterminada. Guarda la URL solo en el entorno del servidor.

Cada compilación de producción con ese secreto aplica las migraciones de Prisma pendientes. La base se inicializa con sus tablas y sin datos de demostración. Si se necesita inventario ficticio para probar, cárgalo explícitamente en un entorno de demo. Configura OWNER_KEY y ADMIN_KEY como secretos independientes para habilitar los paneles correspondientes.

En Vercel, la interfaz consulta la API cada 30 segundos. Docker mantiene Socket.IO y el programador en segundo plano. Las alertas automáticas y el mantenimiento periódico todavía necesitan un programador en el despliegue de Vercel.

## Administración de WariPark

La sección **Administración** requiere la clave de servidor `PLATFORM_ADMIN_KEY`. Define un valor aleatorio como secreto en Production en Vercel y vuelve a desplegar para aplicar la migración. En Docker local, añade el valor al archivo ignorado `.env` y recrea el servicio `app`.

1. Ingresa a **Administración**, crea el cliente y guarda su clave individual por un canal seguro.
2. En **Cocheras**, registra ubicación, capacidad, tarifa y horario. Guarda como borrador mientras verificas los datos. Activa **Visible en el catálogo** para publicar.
3. En **Suscripción comercial**, registra el plan, el estado, la cuota en soles y la renovación. Este registro es manual. Los planes mensuales de conductores siguen en su flujo habitual.
4. El cliente ingresa por **Dueños** con su clave individual. Desde su perfil puedes suspender el acceso o renovar la clave. La renovación invalida la clave anterior.

Los accesos mediante `OWNER_KEY` funcionan para el propietario configurado con `OWNER_ID` mientras ese dueño no se incorpore como cliente en Administración. Al incorporarlo, usa la clave individual. El indicador de cuotas pactadas resume planes marcados activos y los pagos de reservas siguen siendo simulados.
