# Abeiro

Lluvia, soportales y rutas a pie para mojarse lo menos posible en A Coruña.

**La app:** https://abeiro-coruna.github.io/Abeiro/

## Ponerla en el móvil

La app es una web estática. Para que funcionen el GPS, la previsión en directo y
el modo sin cobertura tiene que estar en una dirección HTTPS. Con GitHub Pages
(gratis si el repositorio es público):

1. Sube este repositorio a GitHub, en la rama `main`.
2. **Settings → Pages → Source → GitHub Actions**.
3. En **Actions**, lanza «Publicar la app» (o haz cualquier cambio en `app/`).
4. Abre en el iPhone, con **Safari**, la dirección que aparece: botón compartir →
   **Añadir a pantalla de inicio**. La primera vez pedirá permiso de ubicación.

La tarea «Mediciones de MeteoGalicia» corre cada cuarto de hora y deja en la rama
`observaciones` lo que están midiendo las estaciones de la Torre de Hércules y del
dique, para avisar de que llueve aunque el modelo no lo vea. Si no la quieres,
borra `.github/workflows/observaciones.yml`.

## Qué hace

- El cielo y la lluvia de ahora, las próximas dos horas, 24 horas y varios días.
- Rutas «corta», «media» y «seca», con los tramos pintados según lo que te tapa,
  y aviso de si conviene esperar un rato antes de salir.
- Guiado a pie con tu posición, voz opcional y ruta nueva si te sales.
- «Llévame bajo techo»: el soportal más cercano.
- Edificios del mapa marcados según tapen (soportal, voladizo o nada) y la franja
  resguardada según de dónde sople el viento.
- Casa, trabajo y sitios guardados; enlaces para compartir una ruta.
- Corregir soportales que falten o sobren (se guarda en tu móvil).

## Avisos de soportales que faltan

El botón «Enviar aviso» aparece al marcar un tramo y abre un formulario de Tally
que recibe los tramos en un campo oculto, `tramo`, y tiene un comentario opcional.
No pide nombre ni correo. El enlace está en `app/index.html`, en
`<meta name="report-form">`, con `PRUEBA` donde va el aviso. También sirve el
«enlace previamente rellenado» de un formulario de Google.

## Para tocarla

```bash
python3 -m http.server --directory app 8000     # probar en local (http://localhost:8000)
node --test tests/*.test.js                     # pruebas de rutas, tiempo, buscador y guiado
python3 -m unittest discover -s tests           # pruebas de los datos y las mediciones
python3 tools/stamp.py                          # nueva versión para el modo sin cobertura
```

`tools/stamp.py` lo ejecuta la tarea que publica. `tests/test_build.py` necesita
las librerías de abajo.

## Rehacer los datos

```bash
pip install pyarrow shapely numpy pillow scikit-image
python pipeline/fetch_overture.py raw          # descarga de Overture Maps
python pipeline/build_data.py raw app/data
```

### Con los soportales oficiales del Catastro

La cartografía catastral rotula cada soportal como `SOP` (y los pasajes como `PJE`).
Se descarga en la Sede Electrónica del Catastro (pide identificarse, p. ej. con Cl@ve):
cartografía vectorial en shapefile, municipio de A Coruña, urbana. Del zip hace
falta la capa `CONSTRU` (`.shp`, `.shx`, `.dbf`).

```bash
pip install pyshp pyproj
python pipeline/build_data.py raw app/data --catastro CONSTRU.shp
```

## Cómo se calcula

| Dato | De dónde sale | Fiabilidad |
|---|---|---|
| Soportales | Volúmenes de edificio que empiezan en planta 1+ sin nada debajo, de 1,7 m de fondo o más | Buena donde alguien lo ha cartografiado; faltan zonas enteras |
| Galerías y voladizos | Los mismos volúmenes, más estrechos | Cuentan como media protección |
| Sombra de lluvia | Edificios a barlovento según dirección y fuerza del viento | Estimación geométrica, sin medir en la calle |
| Previsión | Open-Meteo: modelo de Météo-France, completado con el combinado | Modelo; no mide en tu calle |
| Lluvia medida | MeteoGalicia, estaciones Coruña-Torre de Hércules y Coruña-Dique | Medición, con hasta 40 minutos de antigüedad |
| Calles y portales | OpenStreetMap (ODbL) vía Overture Maps; CartoCiudad (IGN) | Buena |

El modelo se eligió comparando 72 horas (27-30 de diciembre de 2026) con las dos
estaciones: Météo-France erró la temperatura 0,7° y 1,2° de media, y el combinado
por defecto 1,2° y 1,3°. En la dirección del viento salió algo peor (21° de error
frente a 16°). Fueron días casi secos, así que la comparación no dice cuál acierta
más con la lluvia.
