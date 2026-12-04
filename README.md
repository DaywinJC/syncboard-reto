# SyncBoard

**Integrante:** Daywin Salvatierra

SyncBoard es un tablero de lluvia de ideas. Una persona crea la sala y comparte su código. Las demás ingresan con su nombre y pueden agregar, mover o eliminar notas. En el lateral aparecen los participantes y la actividad reciente. Las notas se pueden mover arrastrándolas o usando las flechas del teclado cuando tienen el foco.

## Ejecutar

Requiere Node.js 22 o posterior y npm.

```bash
git clone https://github.com/Daniel-TL03/syncboard-reto.git
cd syncboard-reto
npm ci
npm test
npm start
```

Abre [http://localhost:3000](http://localhost:3000). Crea una sala desde la pantalla inicial y comparte el código. El botón con el código lo copia. Usa datos ficticios para las demostraciones.

## Arquitectura

- **Interfaz:** HTML, CSS y JavaScript. Trabaja con coordenadas lógicas de 1000 × 650, así que las notas y los cursores conservan su posición relativa al cambiar el tamaño de la ventana.
- **Periferia imperativa (`src/server.js`):** sirve archivos, abre WebSocket en `/ws`, administra salas y conexiones, proporciona el reloj y comunica cambios. Cada sala conserva en memoria su tablero y hasta 200 operaciones recientes. Al reiniciar el servidor se pierden las salas.
- **Flujo RxJS:** un `Subject` recibe eventos de edición. `filter` separa las ediciones, `map` llama al núcleo y `share` reparte un mismo resultado entre dos consumidores. Uno actualiza el tablero y emite el cambio o el error. El otro usa `scan` para acumular operaciones aceptadas y rechazadas. Cada conexión usa otro flujo para validar y limitar el cursor con `throttleTime(40)`. Las ediciones pasan por su propio flujo y se procesan completas.
- **Núcleo funcional (`src/board.js`):** `applyOperation` recibe tablero, operación, autor y fecha. Valida y devuelve un estado nuevo con su cambio, o un error. `byType` es una función de orden superior que construye el filtro usado en la composición de RxJS.

La lectura de archivos, la llegada de mensajes y la espera de confirmación del navegador son asíncronas. La validación, la aplicación de una edición y el incremento de su versión suceden de forma síncrona dentro del procesamiento de cada mensaje. El navegador espera hasta cinco segundos por el cambio o el error correlacionado con su solicitud. Si expira, se reconecta y descarga el tablero vigente. Cuando se corta la conexión, reintenta con una pausa creciente de 0,5 a 5 segundos. El servidor usa ping/pong para detectar conexiones caídas y libera la suscripción del cursor al cerrarlas.

## Protocolo de eventos

Todos los mensajes son JSON. Cada conexión pertenece a una sala y el servidor valida el nombre, el código y los datos de edición antes de aplicar un cambio.

| Dirección | Tipo | Datos principales |
| --- | --- | --- |
| Cliente → servidor | `create` / `join` | `name` y, para ingresar, `code` |
| Cliente → servidor | `edit` | `request` y `op` con `kind` e `id`. Crear requiere `text`, `color`, `x` e `y`. Mover requiere `x` e `y`. |
| Ambos | `cursor` | `x`, `y`; el servidor agrega el `id` del participante |
| Servidor → cliente | `snapshot` | Código, usuario asignado y tablero con versión e historial |
| Servidor → sala | `change` | `request`, entrada de historial y nota resultante, o `null` al borrar |
| Servidor → sala | `presence` | Lista de usuarios conectados |
| Servidor → cliente | `error` | Mensaje y, en una edición rechazada, su `request` |

### Qué pasa si dos personas mueven la misma nota

Prevalece la última posición aceptada por el servidor. Si una persona mueve la nota a la izquierda y otra a la derecha, ambas reciben las dos versiones en el orden asignado por el servidor y terminan viendo la posición de la versión más alta. El historial conserva los dos movimientos. Si se aplica primero un borrado, un movimiento posterior sobre esa nota se rechaza y no incrementa la versión.

## Prueba por internet

Con el servidor encendido, ejecuta el siguiente comando en otra terminal. El enlace público HTTPS que imprime Cloudflare también sirve el WebSocket seguro, porque ambos usan el mismo origen.

```bash
cloudflared tunnel --url http://127.0.0.1:3000
```

[Documentación de Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

1. Abre el enlace en dos dispositivos e ingresa en la misma sala con nombres distintos. Crea una segunda sala para comprobar el aislamiento.
2. Agrega una nota, mueve el cursor y comprueba qué aparece en el otro dispositivo. Muevan la misma nota casi al mismo tiempo y comparen su posición y el orden del historial.
3. Desconecta un dispositivo y crea una nota desde el otro. Al volver a conectarse, el primero debe recuperar la nota y la versión vigentes.
4. Guarda la evidencia y cierra el túnel con Ctrl+C.

### Resultados del 4 de diciembre de 2026

| Prueba | Resultado |
| --- | --- |
| Pruebas unitarias del núcleo | 3 aprobadas. Creación, movimiento, borrado, validación, inmutabilidad y conflicto. |
| Integración local | Aprobada. Aislamiento, cursor remoto, orden de versiones, rechazo de un movimiento tras el borrado y recuperación de cambios al reconectar. |
| Integración automatizada por Cloudflare Quick Tunnel | Aprobada. La misma prueba accedió por HTTPS y WSS con conexiones independientes desde una sola máquina. |
| Navegador local | Sala creada y nota agregada, movida con el teclado y eliminada. El historial mostró las tres versiones. |
| Demostración manual desde dispositivos distintos | Pendiente. |

Para repetir la comprobación automatizada por el túnel, ejecuta lo siguiente en PowerShell con tu propia URL temporal.

```powershell
$env:SYNCBOARD_TEST_URL = 'https://TU-ENLACE.trycloudflare.com'
node --test test/collaboration.test.js
Remove-Item Env:SYNCBOARD_TEST_URL
```

## Video

Pendiente de grabación. El video de 3 a 5 minutos debe mostrar la edición desde dispositivos distintos, el conflicto sobre una nota, la reconexión y una explicación breve del núcleo y el flujo RxJS.

## Uso de IA

Usé asistencia de IA para estructurar la aplicación, escribir código y preparar las pruebas. La comprobación incluyó pruebas automatizadas del núcleo y de varios clientes WebSocket, ejecutadas tanto en local como por el túnel.
