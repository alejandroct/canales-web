# Canales Web

Aplicación web de cálculos de hidráulica de canales (unidades SI, g = 9.81 m/s²). Sigue los
métodos clásicos de diseño de canales del programa HCanales (Máximo Villón).

## Módulos

| Módulo | Qué resuelve |
|---|---|
| Tirante normal | Manning en secciones rectangular, trapezoidal y triangular (con taludes iguales o distintos z1/z2), circular, parabólica (x² = 2ky), herradura, baúl e irregular por puntos (cauces naturales) |
| Tirante crítico | Q²/g = A³/T, energía mínima, pendiente crítica |
| Resalto hidráulico | Conjugados por fuerza específica, pérdida de energía, tipo y longitud según la forma: rectangular (Smetana, Safranez, Woycicki, Chertousov, Silvester), trapezoidal (Sieñchin, Hsing), triangular y parabólica (Silvester) |
| Curva de remanso | Clasificación del perfil (M, S, C, H, A); métodos directo por tramos, tramos fijos (paso estándar), integración gráfica e integración directa Bakhmeteff – Ven Te Chow |
| Rugosidad compuesta | Solera y taludes con distinto n (Horton–Einstein, Pavlovskii) |
| Sección compuesta | Cauce principal + bermas, reparto de caudal, α y β, Froude compuesto (Blalock–Sturm) y tirantes críticos |
| Sección por coordenadas | Tabla tipo Excel (pegable) en coordenadas absolutas o diferenciales Δx/Δy, en m o cm, dibujo cartesiano en vivo, n por tramo, divisiones en subsecciones; tirante normal, caudal por cota, α, β, Froude compuesto, cotas críticas y tabla de descarga |
| Otros parámetros | Despeja Q, S, n, b, z, D o k conocido el tirante |
| Máxima eficiencia | Máxima eficiencia hidráulica, mínima infiltración e intermedia |
| Vertederos y orificios | Francis, rectangular general, triangular, Cipolletti, cresta ancha/Creager, orificios; Q↔H |

## Informe en PDF

Cada módulo tiene el botón **Informe PDF**: arma una memoria de cálculo genérica (sin logos ni
marca) con los datos de entrada y los resultados que se ven en pantalla: carátula con proyecto,
progresiva, elemento, fecha y revisión; objeto; metodología; datos de entrada; figuras y tablas
numeradas; observaciones y firmas de quien elabora y revisa (con "Ing." y número de CIP).
Los datos del proyecto se recuerdan para los siguientes informes. Se imprime con
**Imprimir / Guardar como PDF** (A4); para que salga "Página X de Y", desactive los encabezados
y pies de página del navegador.

## Importar secciones (Excel, Civil 3D)

En **Sección por coordenadas → Importar Excel o Civil 3D…**:

- **Excel (.xlsx)** — se elige la hoja y las columnas X (offset) e Y (cota). Las detecta por el
  encabezado (X, Y, offset, cota…) y salta una columna de numeración de puntos. Los archivos
  .xls antiguos hay que guardarlos antes como .xlsx.

- **Texto del comando LIST** — lo más rápido: seleccione la polilínea en Civil 3D/AutoCAD,
  escriba `LIST`, copie el texto de la ventana de comandos (F2) y péguelo. Funciona en inglés
  y en español, con punto o coma decimal.
- **Polilínea cerrada** (el área mojada dibujada como contorno): se usa el borde inferior,
  aunque sea irregular, como fondo y taludes, y el borde superior como nivel de agua; el
  módulo pasa a calcular el caudal para esa cota.

- **LandXML (.xml)** — recomendado. En Civil 3D: *Salida → Exportar a LandXML*, incluyendo las
  secciones transversales del alineamiento (líneas de muestreo). Se elige alineamiento, estación y
  superficie (terreno natural o corredor), con offset y cota reales.
- **DXF (.dxf, ASCII)** — la vista de sección convertida a objetos de AutoCAD (*Exportar a AutoCAD*
  o *Descomponer*). Se elige la polilínea, se indica la exageración vertical de la vista y,
  opcionalmente, la cota real del punto más bajo (si no se indica, se conserva la Y del dibujo).
- **Texto o CSV** — dos columnas: offset y cota (por ejemplo, un reporte de Civil 3D).

Se puede recortar entre dos offsets y asignar una rugosidad por defecto a todos los tramos.
El archivo `.dwg` no se puede leer directamente en el navegador.

## Datos guardados

Todo lo que se ingresa (valores, opciones, secciones y la tabla de coordenadas) se guarda
automáticamente en el navegador (`localStorage`) y se recupera al volver a abrir la página,
incluido el último módulo usado. Cada módulo tiene un botón **Restablecer valores**, y al pie
de la página está **Borrar todos los datos guardados**. Los datos quedan solo en ese navegador:
no se envían a ningún servidor.

## Uso

```bash
npm install
npm run dev      # servidor de desarrollo
npm test         # tests del motor (vitest)
npm run build    # genera dist/ (sitio estático)
```

El motor de cálculo está en `src/engine/` (sin dependencias del DOM) y la interfaz en `src/ui/`.

## Despliegue en Vercel

Importe el repositorio en Vercel: se detecta como proyecto Vite (`vercel.json` fija
`npm run build` y la carpeta `dist`). La navegación usa rutas con `#`, así que no
necesita reglas de reescritura.
