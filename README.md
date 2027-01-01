# Bingo en familia

Bingo español de 90 bolas. El bombo se ve en la tele y cada persona tiene su cartón en el móvil, al que entra escaneando un QR.

## Cómo se juega

1. En el dispositivo que compartes con la tele, abre la web y pulsa **Abrir el bombo en la tele**. Pulsa **Probar sonido**.
2. Cada persona escanea el QR, escribe su nombre y elige con cuántos cartones juega (de 1 a 4).
3. Pulsa **Empezar partida**. Las bolas salen solas del bombo y una voz las canta.
4. Cada uno toca sus números y pulsa **¡Línea!** o **¡Bingo!**. El juego comprueba que los números han salido y están marcados.
5. Tras el bingo, a los 25 segundos se reparten cartones nuevos al azar.

Los controles de la tele (pausar, ajustes, pantalla completa, terminar) aparecen al mover el ratón o tocar la pantalla.

**Ajustes:** ritmo (10, 7 o 5 segundos), máximo de cartones por persona, premios, apodos de los números, aviso de "le falta 1", voz y efectos de sonido.

**En el móvil:** color del rotulador, reacciones que salen en la tele y un aviso opcional de números olvidados.

Reglas que conviene saber:

- Un número se marca a la vez en todos tus cartones, pero la línea o el bingo tienen que estar en uno solo.
- Hay una línea por partida. Si otro la canta antes de que salga la bola siguiente, la comparten.
- En el bingo también se admiten empates, mientras está en pantalla el cartel del ganador.
- Quien entra con la partida empezada puede jugar: en su móvil ve todos los números que han salido.
- El número de cartones se cambia entre partidas. Si lo cambias a mitad, cuenta para la siguiente.

## Probarlo en un ordenador

Necesitas Node.js 22 o posterior.

```
npm ci
npm start      # http://localhost:3000
npm test
```

Para que los móviles de tu wifi puedan entrar, abre la tele con la IP del ordenador (`http://192.168.x.x:3000/tele`), no con `localhost`: el QR usa la dirección con la que se abre la tele.

## Publicarlo en Render (gratis)

1. Sube esta carpeta a un repositorio de GitHub.
2. En [Render](https://render.com), crea un **Blueprint** y elige el repositorio. `render.yaml` ya trae la configuración.
3. Abre la dirección `https://….onrender.com` que te da Render.

El plan gratuito se duerme tras 15 minutos sin uso y tarda alrededor de un minuto en despertar: abre la web un poco antes de jugar.

## Por qué está hecho así

- **El servidor decide** qué bolas salen y quién gana. Los móviles no reciben el orden de las bolas que faltan, así que nadie puede mirarlo.
- **No hay base de datos.** Las salas viven en memoria. Como Render puede reiniciar el plan gratuito, el navegador de la tele guarda una copia de la partida y la devuelve al reconectar. Por eso conviene no cerrar la tele a media partida.
- **El bombo se para si se cae la tele**, porque nadie oiría las bolas. Sigue solo cuando vuelve.
- **El bombo 3D solo dibuja.** Si el dispositivo no puede con él, sale la bola en 2D y se juega igual. El móvil espera lo mismo que tarda la animación (`REVEAL_MS`) para no chafar la sorpresa.
- **Los sonidos se generan en el navegador**, sin archivos ni derechos de autor.
- **Debe haber un solo servidor**: con varias copias, cada una tendría salas distintas.

| Archivo | Contenido |
|---|---|
| `game.js` | Cartones y comprobación de línea y bingo |
| `room.js` | Jugadores, bombo, fases de la partida y copia de seguridad |
| `server.js` | Web, QR y WebSocket |
| `public/tele.js`, `public/jugar.js` | Pantallas de la tele y del móvil |
| `public/comun.js` | Cartón, bolas y conexión, compartidos por las dos pantallas |
| `public/bombo.js` | Bombo 3D (three.js) y su física |
| `public/voz.js`, `public/apodos.js` | Voz que canta los números y sus apodos |
| `public/sonido.js`, `public/confeti.js` | Efectos |
