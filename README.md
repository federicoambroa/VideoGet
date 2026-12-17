# VideoGet

App de escritorio para descargar videos públicos de TikTok, Instagram, YouTube y X/Twitter y guardar un recorte con audio en MP4.

## Descargas

[**VideoGet-0.1.1-Windows-x64.exe**](https://github.com/federicoambroa/VideoGet/releases/download/v0.1.1/VideoGet-0.1.1-Windows-x64.exe) · Windows x64 · 274 MiB

Es portable. Abrí el archivo directamente, sin instalar Node ni dependencias.

[Todas las versiones en GitHub Releases](https://github.com/federicoambroa/VideoGet/releases)

## Uso en Windows

Abrí el ejecutable portable, pegá el enlace directo del video y elegí **Descargar**. Hacé clic sobre el video para reproducirlo y volvé a hacer clic para pausarlo. Mové el inicio con el control de la línea de tiempo o escribilo en segundos. Las flechas de **Mover recorte** desplazan la selección hacia atrás o adelante en pasos de 1, 0,5 y 0,1 segundos; al pasar el mouse indican cuánto se mueve. Podés bajar o subir el volumen entre 0 % y 4000 % y activar **Saturar audio** para agregar distorsión suave. **Reproducir recorte** te deja revisar solo la selección con el audio ajustado. **Exportar MP4** abre el diálogo para guardar el archivo.

La selección dura cinco segundos. Cuando el original dura menos, se guarda entero. El MP4 lleva video H.264 y audio AAC. Los enlaces privados, los que requieren iniciar sesión y los videos sin audio pueden dar error. VideoGet guarda la vista previa en su carpeta de trabajo y limpia los archivos temporales al volver a iniciar. Usá enlaces de contenido que tengas permiso para descargar.

## Compilar

En Windows x64, con Node.js 24 y npm instalados para desarrollo:

```powershell
npm ci
npm run build:win
```

El resultado queda en `dist/VideoGet-<versión>-Windows-x64.exe`. Es un ejecutable portable y sin firma que incorpora Electron, yt-dlp, FFmpeg, FFprobe y Deno. Quien lo usa solo necesita el archivo y conexión a internet para las descargas. Windows puede mostrar una advertencia de SmartScreen por la falta de firma.

Para abrir la app en desarrollo en Windows:

```powershell
npm run fetch:win
npm start
```

`npm run fetch:win -- --refresh` baja herramientas nuevas y verifica sus hashes publicados por GitHub. El build vuelve a incluir las herramientas descargadas. El paquete incluye sus avisos de terceros en `resources/bin/third-party.txt`.

`npm test` comprueba la validación de enlaces y el cálculo de tiempos. Cuando FFmpeg y FFprobe están disponibles en el PATH o en `VIDEOGET_TEST_BIN_DIR` también comprueba un recorte real, su duración y sus pistas.

El flujo de descarga y empaquetado toma como referencia [SoundGet de Tincho](https://github.com/tincho15/SoundGet). VideoGet es un proyecto separado.

## Licencia

El código de VideoGet se distribuye bajo la [licencia MIT](LICENSE). Los componentes de terceros conservan sus licencias. El paquete incluye la licencia de VideoGet en `resources/LICENSE.txt` y los avisos de las herramientas de video en `resources/bin/third-party.txt`.
