# Aula Virtual Quiz Solver

Extensión de Chrome (Manifest V3) que resuelve cuestionarios de Moodle con la API de **Groq** o **Gemini** (eliges uno en los ajustes; solo se usa uno a la vez).

## Instalación

1. Descarga el repositorio (Code > Download ZIP) y descomprímelo.
2. `chrome://extensions` > activa el modo desarrollador > **Cargar descomprimida** > elige esta carpeta.
3. Abre los ajustes de la extensión, elige proveedor (Groq o Gemini) y pon su API key. Gemini: clave gratis en aistudio.google.com.

## Cómo funciona (v1.3.0)

Las respuestas se ponen **de una en una**: cada clic en el control rellena la siguiente pregunta de la página. La extensión **nunca cambia de página ni envía el intento por sí sola**: el botón «Siguiente» y «Terminar intento» los pulsas tú.

1. Entra en una página del cuestionario.
2. Primer clic: consulta a la IA por las preguntas de la página y responde la primera.
3. Siguientes clics: responde la siguiente pregunta (si la página tiene varias).
4. Pasa de página tú y repite.

## Tipos de pregunta soportados

Verdadero/falso, opción múltiple, respuesta corta, numérica, emparejar, huecos y **redacción (essay)**. Para las de redacción que se basan en un texto (p. ej. unos poemas), pega ese texto en «Material de apoyo» de los ajustes; si no, la IA responde de forma general.

## Modo discreto

Los controles son los iconos del pie de EducaMadrid (abajo a la derecha):

- **Certificado de conformidad** (`#emENS`) = Siguiente pregunta
- **Drogas** (`#buzonPRCD`) = Parar / reiniciar la página
- Alternativa en ajustes: solo el icono de Drogas (cada clic = siguiente pregunta).

Si hay un error de la extensión se ocultan el botón «?» de ayuda y el enlace «Ayuda» del pie; cuando el error desaparece (respuesta correcta o Parar) vuelven a aparecer.

El panel flotante está oculto por defecto; se puede mostrar desde los ajustes.
