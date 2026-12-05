<div align="center">

# 🎵 MelodyFlow Studio

**Genera música en tu propio equipo: local, gratuita e ilimitada.**

Aplicación de escritorio que funciona **nada más descargarla**. Incluye un motor
de música propio que no necesita instalar nada; si tienes [ACE-Step](https://github.com/ace-step)
en marcha, lo detecta y lo usa automáticamente para generar con IA.

![Estado](https://img.shields.io/badge/estado-activo-brightgreen)
![Licencia](https://img.shields.io/badge/Licencia-MIT-green)
![Plataformas](https://img.shields.io/badge/Windows%20%7C%20Linux%20%7C%20macOS-lightgrey)
![Build](https://github.com/josemanueb/melodyflow-studio/actions/workflows/build.yml/badge.svg)

</div>

---

## ✨ Dos modos, misma app

| Modo | Qué necesita | Qué obtienes |
|------|--------------|--------------|
| 🎛️ **Local** | **Nada**. Viene incluido. | Canciones instrumentales por síntesis, listas en segundos. Sin instalar, sin internet. |
| 🤖 **ACE-Step (IA)** | ACE-Step corriendo en `127.0.0.1:7861` (opcional). | Música generada por IA, con voces y mayor calidad. |

La app elige sola: si al arrancar detecta ACE-Step, usa IA; si no, usa el motor
local. **Nunca te obliga a instalar nada adicional.**

> El modo local **no es IA**: es un generador procedural (acordes, bajo, arpegio,
> melodía y batería sintetizados). Suena como un loop instrumental y no canta.
> Sirve para que la app funcione al instante y para probarla sin montar el modelo.

## ✨ Características

- 🎵 **Generación desde texto** — describe tu canción (o pega una letra).
- 🎧 **Remix / Cover** — sube un audio de referencia y genera una versión nueva.
- 🎨 **Herramientas de estilo** — género (13), mood (10), instrumentos (12) y voces (6).
- ✨ **Efectos visuales en tiempo real** — barras 3D, waveform, pulsos, aurora y vinilo.
- 📊 **Visualizador de espectro + "Melody Player"**.
- 🔊 **Notificación de sonido** al terminar la generación.
- 📂 **Historial persistente** — las canciones reaparecen aunque cierres la app.
- 🗑 **Eliminar canciones** — borra el archivo y el registro.
- 🏷 **Logo de marca** — coloca `logo.png` junto a `index.html` y aparecerá en la esquina.

## 🖼 Vista previa

```
┌──────────────────────────────────────────────┐
│ (JMB)  MelodyFlow Studio            ● servidor│
│         Generación de música local            │
│                                              │
│  [modo: crear desde cero | remix]            │
│  Prompt: ________________________________    │
│  Letra (opcional): ______________________    │
│  Duración [30s]  Pasos [16 · rápido ▼]  ...  │
│                                              │
│  [🎵 Generar música]   ▓▓▓▓▓▓░░░░ 45%        │
│                                              │
│  Estilo: [Rock][Balada][Alegre][Épico]...    │
│                                              │
│  ┌────────────────────────────────────────┐  │
│  │ 🎵 Canción 1              [🗑 Eliminar] │  │
│  │ ▶ ────────────────────────────        │  │
│  │ ✨ Visualizador   🎧 Melody Player      │  │
│  └────────────────────────────────────────┘  │
└──────────────────────────────────────────────┘
```

---

## 🚀 Descargar y usar

1. Entra en **[Releases](https://github.com/josemanueb/melodyflow-studio/releases)**.
2. Descarga el archivo de tu sistema:
   - **Windows**: `MelodyFlow Studio Setup *.exe` (instalador) o `*.exe` portable.
   - **Linux**: `*.AppImage` (dale permisos con `chmod +x` y ejecútalo) o `.deb`.
   - **macOS**: `*.dmg`.
3. Ábrelo. Ya está: no hay que instalar Python, ni modelos, ni ACE-Step.

La primera vez tarda unos segundos en arrancar su servidor interno. Verás el
estado **“Modo local (sin IA)”** abajo; la generación tarda unos segundos.

### Usar ACE-Step (opcional)

Si ya tienes ACE-Step instalado, arráncalo en el puerto **7861** y abre
MelodyFlow después. El estado cambiará a **“ACE-Step (IA) conectado”** y la app
le pasará las peticiones. Si ACE-Step no está, la app sigue funcionando en local.

También puedes apuntar a otro host/puerto:

```bash
MELODYFLOW_ACE_STEP_URL=http://127.0.0.1:9000 melodyflow-studio
```

o forzar un modo concreto:

```bash
MELODYFLOW_MODE=local melodyflow-studio
MELODYFLOW_MODE=acestep melodyflow-studio
```

### Modo navegador (avanzado, legado)

Los scripts `start_melodyflow.sh` / `.bat` siguen existiendo para servir la
interfaz en el navegador junto a ACE-Step (requieren Python y `uv`). La app de
escritorio **no los necesita**.

---

## 🛠️ Compilar desde el código

Requisitos: **Node.js 18+** (probado con Node 20).

```bash
git clone https://github.com/josemanueb/melodyflow-studio.git
cd melodyflow-studio
npm ci
npm start            # abre la app en modo local o ACE-Step si lo detecta
```

Para generar los instaladores:

```bash
npm run dist:linux   # AppImage + .deb
npm run dist:win     # portable + instalador NSIS
npm run dist:mac     # .dmg
```

Los archivos aparecen en `release/`. El CI (`.github/workflows/build.yml`) los
compila automáticamente para Windows, Linux y macOS; al subir un tag `v*` se
publican en Releases.

## ✅ Pruebas

```bash
npm run test:local
```

Arranca el servidor en modo local y comprueba de extremo a extremo: salud,
interfaz, creación de tarea, generación de un WAV válido, metadatos, historial,
subida de referencia y borrado. **13 comprobaciones, sin ACE-Step ni Electron.**

---

## 🔌 API local (compatible con ACE-Step)

La app expone en `127.0.0.1:7862` la misma API que usa la interfaz:

| Endpoint | Método | Uso |
|---|---|---|
| `/health` | GET | Estado y modo (`local` o `acestep`) |
| `/upload_reference` | POST | Sube el audio de referencia para remix |
| `/release_task` | POST | Lanza la generación (devuelve `task_id`) |
| `/query_result` | POST | Consulta el estado/resultado de una tarea |
| `/get_history` | GET | Lista los resultados guardados |
| `/delete_result` | POST | Elimina una canción (archivo + registro) |
| `/v1/audio?path=…` | GET | Descarga el audio generado (soporta Range) |

La generación es **asíncrona**: la interfaz hace polling a `/query_result`
(cada 800 ms en modo local, 20 s con ACE-Step) y persiste el `task_id` en
`localStorage` para recuperarlo aunque recargues.

> Si sirves la interfaz por tu cuenta, define `window.MELODYFLOW_API_BASE` antes
> de cargar el script o guarda la URL en `localStorage` con la clave
> `melodyflow_api_base`.

---

## ⚙️ Rendimiento

| Modo | Tiempo típico (30 s de música) |
|---|---|
| **Local** | 2–5 s en cualquier CPU moderna (sin GPU) |
| **ACE-Step + GPU** | ~1–3 min |
| **ACE-Step + CPU** | 15–45 min |

En modo local la duración se respeta, pero el resultado es un loop instrumental
sencillo. Para calidad de producción, usa ACE-Step.

---

## 🔒 Privacidad

- ✅ Todo se procesa **en local** — ninguna pista sale de tu equipo.
- ✅ **Ilimitado** — genera tantas canciones como quieras.
- ✅ Sin cuentas, sin anuncios, sin suscripciones.

---

## 📁 Estructura

```
melodyflow-studio/
├── electron/
│   ├── main.js            # Ventana y arranque de la app
│   ├── server.js          # Servidor local + API compatible con ACE-Step
│   ├── generator.js       # Motor de síntesis (sin dependencias)
│   ├── acestep.js         # Detección y proxy hacia ACE-Step
│   └── test-local.js      # Pruebas de extremo a extremo del modo local
├── index.html             # Interfaz completa (CSS + JS + HTML)
├── icon.png / icon.ico    # Iconos de la app
├── package.json           # Scripts y configuración de empaquetado
├── .github/workflows/     # CI que compila y publica instaladores
├── start_melodyflow.sh    # Lanzador legado de navegador + ACE-Step
└── start_melodyflow.bat   # Lanzador legado de navegador + ACE-Step
```

---

## 🤝 Contribuir

¿Ideas, bugs o mejoras? Abre un [issue](https://github.com/josemanueb/melodyflow-studio/issues)
o propón un *pull request*.

## 📜 Licencia

Este proyecto se distribuye bajo la licencia **MIT** (ver [LICENSE](LICENSE)).

ACE-Step se distribuye por separado y mantiene su propia licencia:
[ACE-Step](https://github.com/ace-step).
