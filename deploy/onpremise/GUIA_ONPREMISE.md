# Guía de despliegue on-premise · LIMS IDIC

**Instituto de Investigaciones y Control del Ejército de Chile**
Documento técnico de instalación, operación y contingencia

**AIUKEN** · Versión 1.0 · Julio 2026

---

## Índice

1. [Alcance y arquitectura](#1-alcance-y-arquitectura)
2. [Requisitos de hardware, sistema operativo y red](#2-requisitos)
3. [Preparación del servidor](#3-preparación-del-servidor)
4. [Certificados TLS](#4-certificados-tls)
5. [Instalación](#5-instalación)
6. [Verificación de la puesta en marcha](#6-verificación)
7. [Copias de seguridad y restauración](#7-copias-de-seguridad-y-restauración)
8. [Monitorización](#8-monitorización)
9. [Diagnóstico de averías](#9-diagnóstico-de-averías)
10. [Actualización de versión](#10-actualización-de-versión)
11. [Vuelta atrás (rollback)](#11-vuelta-atrás-rollback)
12. [Anexos](#12-anexos)

---

## 1. Alcance y arquitectura

### 1.1 Qué cubre este documento

La instalación del LIMS IDIC en un servidor **propio del Ejército**, **aislado de Internet**, con datos reales del laboratorio. No cubre el entorno de preproducción en la nube, que se documenta aparte (`guia_despliegue_preprod.html`).

Las dos instalaciones son deliberadamente distintas. Conviene tener presente en qué:

| Aspecto | Preproducción (nube) | **Producción on-premise (este documento)** |
|---|---|---|
| Imágenes Docker | Se construyen en el servidor (`--build`) | **Llegan construidas en `.tar` y se cargan con `docker load`** |
| Certificado TLS | Let's Encrypt automático (ACME) | **Certificado de la CA del Ejército, sin ACME** |
| Salida a Internet | Sí | **No. Ninguna** |
| Datos | Sintéticos (seeds de demostración) | **Reales del IDIC. Sin datos demo** |
| Reinicio | `unless-stopped` | **`always`** (recuperación sola tras corte de luz) |
| Almacenamiento | Volúmenes Docker con nombre | **Rutas de host** (respaldo trivial) |
| Monitorización | Ninguna | **Local: chequeo + alertas por correo interno** |

### 1.2 Componentes

Siete contenedores sobre una única red Docker (`lims-idic`):

```
                    Red del cuartel
                          │
                    :443 (HTTPS)
                          │
                   ┌──────▼──────┐
                   │    Caddy    │  TLS con certificado del Ejército
                   │  (proxy)    │  Único componente con puertos publicados
                   └──┬───────┬──┘
             /api/*   │       │   resto
                   ┌──▼──┐ ┌──▼──┐
                   │ API │ │ Web │       API: NestJS · Web: Next.js
                   └──┬──┘ └─────┘
                      │
                 ┌────▼────┐            ┌──────────┐
                 │Postgres │◄───────────│ Metabase │
                 │  (BD)   │ solo lect. │   (BI)   │
                 └─────────┘            └──────────┘
        ── Sin puertos publicados: solo accesibles por la red interna ──
```

> **Nota de seguridad.** Solo Caddy publica puertos (80 y 443). PostgreSQL y Metabase **no son accesibles directamente desde la red del cuartel**: solo desde dentro de la red Docker (Metabase, únicamente a través de Caddy en `https://bi.<dominio>` cuando el BI está activado, §5.7). Esto es intencionado y no debe modificarse sin una evaluación de seguridad.

> **El sistema no usa almacenamiento de objetos ni caché; se retiraron MinIO y Redis para reducir la superficie de ataque (pentest dic-2026).** Los documentos y adjuntos cargados se guardan **en PostgreSQL** y los informes, certificados y cotizaciones en PDF se generan desde la base. Lo que importa respaldar y restaurar es, por tanto, la base de datos y el `.env`. Al actualizar una instalación anterior, el instalador elimina los contenedores `lims-redis` y `lims-minio` (`up --remove-orphans`) y quita sus variables del `.env`; las carpetas `/srv/lims-idic/redis` y `/srv/lims-idic/minio` se dejan en el disco y el administrador las borra cuando lo confirme (estaban vacías de datos del LIMS).

### 1.3 Dónde viven los datos

Todo el estado persistente está bajo `LIMS_DATA_DIR` (por defecto `/srv/lims-idic`):

```
/srv/lims-idic/
├── postgres/     Base de datos (muestras, ensayos, resultados, custodia)
├── metabase/     Complementos de BI
├── certs/        Certificado y clave TLS   ← permisos 700
└── caddy/        Estado y registro de accesos del proxy

/srv/lims-backup/ Copias de seguridad         ← permisos 700
├── diarios/      7 últimas
├── semanales/    4 últimas
└── mensuales/    12 últimas
```

**Esto es lo único que hay que respaldar.** Se usan rutas de host en vez de volúmenes Docker precisamente para que la copia, la auditoría y la migración a otro servidor sean operaciones triviales de sistema de ficheros.

---

## 2. Requisitos

### 2.1 Hardware

| Recurso | Mínimo | **Recomendado** | Motivo |
|---|---|---|---|
| CPU | 4 núcleos | **8 núcleos** | PostgreSQL y Metabase compiten al generar informes |
| RAM | 8 GB | **16 GB** | El compose configura `shared_buffers=2GB` para 16 GB |
| Disco sistema/datos | 200 GB SSD | **500 GB SSD** | Base + documentos + histórico |
| Disco de respaldo | 200 GB | **1 TB, disco distinto** | Un respaldo en el mismo disco no protege de un fallo físico |

> **Aviso.** Con menos de 16 GB de RAM hay que ajustar `shared_buffers` y `effective_cache_size` en `docker-compose.onpremise.yml`. La regla habitual: `shared_buffers` = 25 % de la RAM, `effective_cache_size` = 50-75 %.

> **Aviso.** El disco de respaldo debe ser una **unidad física distinta** (o un NAS montado). Si `/srv/lims-idic` y `/srv/lims-backup` comparten disco, un fallo del disco se lleva por delante los datos *y* las copias a la vez.

### 2.2 Sistema operativo

- **Ubuntu Server 22.04 LTS o 24.04 LTS** (validado por Aiuken), o Rocky/Alma Linux 9.
- Arquitectura **x86_64**. Las imágenes del kit son `linux/amd64`.
- Docker Engine **24+** con el complemento `docker compose` **v2**.
- **No se requiere Windows Server ni ninguna licencia de pago.** La solución completa es software libre: PostgreSQL, Caddy, Metabase y Docker. Coste de licencia: cero.

### 2.3 Red

| Elemento | Valor |
|---|---|
| IP | Fija, asignada por el IDIC |
| Nombre DNS | Debe resolver en el DNS interno **y coincidir con el certificado** |
| Puertos entrantes | 443/tcp (usuarios), 80/tcp (redirección), 22/tcp (administración) |
| Salida a Internet | **Ninguna.** El sistema está diseñado para no necesitarla |
| NTP | Servidor horario interno **obligatorio** (ver §3.3) |
| Relay SMTP | Interno, para las alertas (ver §8) |

---

## 3. Preparación del servidor

### 3.1 Instalar Docker sin Internet

El instalador **no puede** descargar Docker: en el cuartel no hay red. Debe estar presente de antemano. Dos vías:

**Opción A · Repositorio interno del Ejército** (preferible, si existe):

```bash
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
```

**Opción B · Paquetes `.deb` desde el USB.** Descárguelos en la máquina con Internet:

```bash
# En la máquina CON Internet
mkdir -p docker-offline && cd docker-offline
apt-get download docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
# Copie el directorio al USB junto con el kit
```

En el servidor del IDIC:

```bash
sudo dpkg -i ./docker-offline/*.deb
sudo systemctl enable --now docker
docker --version && docker compose version   # debe responder ambas
```

### 3.2 Cortafuegos

Use el guion del kit `endurecer-servidor.sh` (§3.5). Crea una tabla propia de nftables con **política DROP**: 80/443 solo desde la red de usuarios, 22 solo desde la red de administración y, mientras exista el soporte por ZeroTier, su puerto UDP 9993. Filtra también los puertos que publica Docker (80/443 de Caddy), que **no** pasan por la cadena INPUT y que `ufw` no ve: por eso no se recomienda `ufw` en este servidor.

```bash
# En /etc/lims-idic/endurecer.conf (o en el .env del LIMS):
ENDURECER_RED_USUARIOS="10.20.0.0/16"          # quién abre el LIMS (80/443)
ENDURECER_RED_ADMIN="10.99.0.0/24"             # quién entra por SSH (22)
ENDURECER_ZEROTIER=si                          # solo mientras exista el soporte remoto
ENDURECER_RED_ZEROTIER="<red ZeroTier>/24"

sudo ./endurecer-servidor.sh --simular --sin-ssh --sin-fail2ban --sin-actualizaciones   # revisar
sudo ./endurecer-servidor.sh --sin-ssh --sin-fail2ban --sin-actualizaciones             # aplicar
sudo nft list table inet lims_idic
```

No toca el resto de reglas (las de Docker siguen intactas) y se recarga en cada arranque con `lims-cortafuegos.service`. Si la sesión SSH desde la que se ejecuta no está en `ENDURECER_RED_ADMIN`, **no lo aplica** (para no dejarle fuera).

### 3.3 Hora del sistema (no es un detalle menor)

Un reloj desviado provoca tres problemas reales: el certificado TLS se considera inválido, los sellos de tiempo de la **cadena de custodia** dejan de ser fiables (con las consecuencias legales que eso tiene en un peritaje), y las copias de seguridad se ordenan mal.

```bash
sudo timedatectl set-timezone America/Santiago
# Apunte al servidor NTP interno del cuartel:
sudo sed -i 's/^#*NTP=.*/NTP=ntp.interno.ejercito.cl/' /etc/systemd/timesyncd.conf
sudo systemctl restart systemd-timesyncd
timedatectl status    # "System clock synchronized: yes"
```

### 3.4 Comprobación previa

El instalador puede diagnosticar sin tocar nada:

```bash
sudo ./instalar-onpremise.sh --solo-verificar
```

### 3.5 Endurecimiento del sistema operativo (opcional, recomendado)

`endurecer-servidor.sh` (en la raíz del kit) corrige los hallazgos del pentest de infraestructura del servidor. Es **idempotente** y con `--simular` solo muestra lo que haría. Cada parte se puede omitir (`--sin-cortafuegos`, `--sin-ssh`, `--sin-fail2ban`, `--sin-actualizaciones`).

| Parte | Qué deja | Hallazgo |
|---|---|---|
| Cortafuegos | nftables, política DROP (§3.2) | INF-45 |
| SSH | `/etc/ssh/sshd_config.d/10-lims-endurecido.conf`: `PasswordAuthentication no`, `PermitRootLogin no`, `X11Forwarding no`, `AllowTcpForwarding no`, sin compresión, solo KEX/cifrados/MAC modernos; `AllowUsers` si se define `ENDURECER_SSH_USUARIOS` | INF-37..41 |
| fail2ban | Jaula `sshd` (si el paquete está en el repositorio interno) | INF-43 |
| Actualizaciones | `unattended-upgrades` solo de seguridad, **sin reinicio automático** y sin tocar Docker | INF-46/47 |

Protecciones: **no desactiva la contraseña de SSH** si la cuenta que lo ejecuta no tiene una llave en `~/.ssh/authorized_keys` (aplica el resto y avisa); valida con `sshd -t` y `nft -c` antes de activar; deja copia de cada fichero anterior (`*.lims-antes-<fecha>`). Tras aplicar la parte SSH, **pruebe a entrar desde otra terminal antes de cerrar la sesión actual**.

**No modifica `/etc/sudoers.d`**: por decisión del IDIC (09-12-2026) se mantiene sudo sin contraseña para las cuentas de instalación; el hallazgo INF-48 queda abierto (§12.5).

**Parches mensuales.** Si el servidor no tiene salida a Internet ni espejo apt interno, `unattended-upgrades` no puede descargar nada: programe una ventana mensual con `apt update && apt full-upgrade` desde el repositorio interno (incluidos `docker-ce` y `containerd`, que se excluyen del automático porque reiniciarlos detiene el LIMS) y reinicie si existe `/var/run/reboot-required`.

---

## 4. Certificados TLS

### 4.1 Por qué no hay Let's Encrypt

Let's Encrypt valida el dominio conectándose al servidor **desde Internet**. Sin salida a Internet ni dominio público, es imposible por diseño. Por eso el `Caddyfile.onpremise` lleva `auto_https disable_certs` y una directiva `tls` explícita.

> Si esa línea se quitara, Caddy intentaría contactar con `acme-v02.api.letsencrypt.org` en cada arranque, agotaría los reintentos durante varios minutos y **dejaría de escuchar en el 443**. Es la causa más probable de un "no arranca y no sé por qué" en esta instalación.

### 4.2 Opción recomendada: certificado de la CA del Ejército

Solicite al área correspondiente un certificado de servidor con:

- **CN**: el nombre DNS del servidor (p. ej. `lims.idic.ejercito.cl`)
- **SAN**: el mismo nombre **y** `bi.<dominio>` para el módulo de BI (con `BI_ACTIVO=auto`, el instalador activa el BI solo si el certificado cubre ese nombre, §5.7)
- Vigencia: la máxima que permita la política interna
- Clave privada **sin contraseña** (Caddy arranca desatendido; una clave con passphrase impediría el arranque automático tras un corte de luz)

Instalación:

```bash
sudo mkdir -p /srv/lims-idic/certs
# lims.crt = certificado del servidor + cadena intermedia CONCATENADA, en este orden
cat servidor.crt intermedia.crt | sudo tee /srv/lims-idic/certs/lims.crt >/dev/null
sudo cp servidor.key /srv/lims-idic/certs/lims.key
sudo chmod 600 /srv/lims-idic/certs/lims.key
sudo chmod 644 /srv/lims-idic/certs/lims.crt
sudo chown root:root /srv/lims-idic/certs/*
```

Si el sistema ya estaba instalado (por ejemplo, con el autofirmado de §4.3), basta con volver a ejecutar `sudo ./instalar-onpremise.sh`: detecta que el certificado es más reciente que el arranque de Caddy y lo reinicia para que sirva el nuevo, y recalcula si el BI queda activado (§5.7).

> **Error frecuente.** Si falta la cadena intermedia, algunos navegadores aceptan el certificado y otros no, de forma aparentemente aleatoria. Concatene siempre el intermedio detrás del certificado del servidor.

Compruebe la correspondencia entre certificado y clave (el instalador también lo hace, y aborta si no coinciden):

```bash
openssl x509 -noout -modulus -in /srv/lims-idic/certs/lims.crt | openssl md5
openssl rsa  -noout -modulus -in /srv/lims-idic/certs/lims.key | openssl md5
# Los dos hashes deben ser IDÉNTICOS
```

### 4.3 Opción provisional: autofirmado

Solo para pruebas de aceptación. Los navegadores mostrarán un aviso de seguridad.

```bash
sudo ./instalar-onpremise.sh --autofirmado
```

Para que el aviso desaparezca en los puestos del laboratorio, distribuya `lims.crt` como CA de confianza mediante GPO/Ansible. **Aun así, lo correcto en producción es un certificado de la CA del Ejército.**

### 4.4 Renovación (tarea planificada, no automática)

**No hay renovación automática.** El sistema avisa por correo 30 días antes de la caducidad (§8). Al recibir el aviso:

```bash
sudo cp nuevo.crt /srv/lims-idic/certs/lims.crt
sudo cp nuevo.key /srv/lims-idic/certs/lims.key
sudo chmod 600 /srv/lims-idic/certs/lims.key
# Reinicio de Caddy para cargarlo (corte de pocos segundos; la API de recarga
# de Caddy está desactivada a propósito, `admin off`):
cd /opt/lims-idic && docker compose -f docker-compose.onpremise.yml --env-file .env restart caddy
```

Verifique: `echo | openssl s_client -connect localhost:443 -servername $DOMAIN 2>/dev/null | openssl x509 -noout -dates`

---

## 5. Instalación

### 5.1 Fase 1 · Preparar el kit (máquina CON Internet)

Esta es la **única** fase que necesita Internet, y **no** ocurre en el IDIC.

```bash
cd lims-idic/deploy/onpremise        # el kit vive dentro del propio repositorio
./exportar-imagenes.sh --version 1.0.0
# Con paneles de monitorización (opcional, ver §8):
./exportar-imagenes.sh --version 1.0.0 --con-monitorizacion
# Cierre de sesión por inactividad distinto de 20 min (se fija al compilar):
IDLE_MINUTES=15 ./exportar-imagenes.sh --version 1.0.0
```

Genera `salida/kit-lims-idic-1.0.0.tar.gz` (≈ 2-3 GB) con las imágenes en `.tar.gz`, el código, los SQL, la configuración, esta guía y el `MANIFIESTO.txt` con el **SHA-256 de cada artefacto**.

> **Imagen retirada del registro.** Si un fabricante deja de publicar una imagen fijada por digest, el exportador usa la copia local con ese mismo digest y lo anota en `MANIFIESTO.txt`. Desde dic-2026 el kit ya no incluye MinIO ni Redis.

### 5.2 Fase 2 · Traslado

Copie el paquete y su `.sha256` a un **USB cifrado (LUKS)**.

> **Aviso de seguridad.** El kit contiene el código y el esquema completo del LIMS del Ejército. Trátelo como material clasificado y regístrelo en el libro de soportes del IDIC.

### 5.3 Fase 3 · Instalar (servidor aislado)

```bash
# 1. Verificar el medio ANTES de nada
sha256sum -c kit-lims-idic-1.0.0.tar.gz.sha256      # debe decir: OK

# 2. Extraer
tar -xzf kit-lims-idic-1.0.0.tar.gz && cd kit-lims-idic-1.0.0

# 3. Primera pasada: genera el .env con secretos aleatorios y se detiene
sudo ./instalar-onpremise.sh

# 4. Revisar el .env: DOMAIN debe coincidir con el certificado
sudo nano /opt/lims-idic/.env

# 5. Segunda pasada: instala de verdad
sudo ./instalar-onpremise.sh
```

**La primera pasada se detiene a propósito.** Genera los secretos y pide revisión. Es el único momento cómodo para ajustar `DOMAIN`, las rutas de datos y el relay SMTP.

**URL de verificación de documentos (`URL_VERIFICACION`).** Es la dirección que se imprime en el pie y en el QR de cada informe y certificado. Si se deja vacía, vale `https://<DOMAIN>/verificar`, la pantalla pública de verificación del propio servidor. Solo se cambia si el IDIC publica la verificación en otro dominio; los documentos ya emitidos conservan la URL con la que se sellaron.

### 5.4 Qué hace el instalador

1. **Prerequisitos**: root, arquitectura, Docker, CPU/RAM, reloj.
2. **Integridad**: verifica el SHA-256 de cada artefacto. Si uno falla, **aborta**.
3. **Carga de imágenes**: `docker load` de cada `.tar.gz`. Sin red.
4. **Código y configuración** a `/opt/lims-idic`.
5. **`.env`**: lo genera con `openssl rand` o valida el existente. **Falla si un secreto está vacío, es corto o conserva un valor de ejemplo.** Si un `.env` de una versión anterior no trae `METABASE_LECTURA_PASSWORD`, `LIMS_APP_PASSWORD` o `METABASE_DB_PASSWORD`, las genera (sin mostrarlas). En una instalación de producción (sin `--con-datos-demo`) **retira** `ACCESOS_DEMO`, `ACCESOS_DEMO_CLAVE` y `ACCESOS_DEMO_MOSTRAR_CLAVE` si el `.env` los traía.
6. **Datos y certificado**: crea el árbol y valida que certificado y clave se correspondan y cubran `DOMAIN` (si el certificado se sustituyó después del último arranque, reinicia Caddy en el paso 7 para que lo sirva). Decide si activa el BI (`BI_ACTIVO`, §5.7) y deja `URL_BI` coherente con esa decisión.
7. **Arranque**: primero solo PostgreSQL; crea o ajusta los roles `lims_app` y `lims_metabase` (§5.9) y la base de Metabase; después `docker compose up -d` del resto. Sin build y sin pull.
8. **Base de datos**: aplica todos los SQL del manifiesto `packages/db/ORDEN_SQL.txt` en su orden (§5.5). Si falta alguno en el kit, **aborta**. Los errores SQL se cuentan y se listan al final; con `--estricto` el primero detiene la instalación.
9. **BI, administrador y temporizadores**: si el BI está activado, habilita el usuario de solo lectura `lims_lectura` (§5.7); crea el usuario `admin` **solo si no existe** (§5.8) y activa respaldo y chequeo.
10. **Verificación final**: espera a que cada servicio esté en marcha y sano y pide la pantalla de ingreso a través del proxy. Si el LIMS no está en condiciones de uso termina con **INSTALACIÓN INCOMPLETA** y código de error; ya no muestra el mensaje de éxito con un servicio caído. Metabase tarda varios minutos en su primer arranque: si aún no está sano, avisa sin dar la instalación por fallida.

> **Idempotente.** Se puede reejecutar sin miedo. Registra en la tabla `_lims_instalacion` qué SQL aplicó y con qué checksum, y omite los que ya están al día. Si un script cambia (actualización), lo detecta por el checksum y lo reaplica. La única excepción es `schema.sql`: crea la base desde cero y solo se aplica en la instalación inicial; los cambios posteriores del esquema llegan siempre por los `align_*.sql`.

### 5.5 Datos de demostración: por qué NO se instalan

El orden de los SQL sale de un único manifiesto, `packages/db/ORDEN_SQL.txt`, que leen tanto `provision.sh` (preproducción) como este instalador. Así los dos entornos no pueden divergir: la CI del repositorio falla si un `.sql` nuevo no figura en él. La única diferencia entre entornos es la siguiente.

`provision.sh` (nube) aplica también `seed_preprod_demo.sql` y `seed_operacion_demo.sql`: clientes, órdenes de trabajo y resultados **inventados**. En preproducción es correcto. En el IDIC, **no**: contaminarían la trazabilidad del laboratorio y la analítica de Metabase con ensayos que nunca existieron.

Por eso el instalador **los omite por defecto**. Ahora bien, hay una trampa: `seed_operacion_demo.sql` **mezcla datos demo con DDL imprescindible** (diez columnas de la tabla `resultado`: `ot_id`, `muestra_id`, `replicas`, `promedio`, `desviacion`, `cv`, `veredicto`, `analista_id`, `fecha`, `deleted_at`). Ningún otro script las aporta —se ha verificado uno a uno—, y sin ellas la API falla al capturar resultados.

La solución: `packages/db/align_resultado_operacion.sql` replica **solo** esa DDL y ocupa la misma posición del orden, marcado `sin-demo` en el manifiesto (los dos seeds de ejemplo van marcados `demo`). Se optó por un fichero nuevo en vez de modificar `seed_operacion_demo.sql` para no alterar el entorno de preproducción, que está operativo.

Cuántos ficheros se aplican no es un número fijo: crece con cada versión. La lista vigente es `packages/db/ORDEN_SQL.txt` (para contarlos: `bash scripts/orden-sql.sh sin-demo | wc -l`), y el instalador muestra el total en la línea «Manifiesto SQL: N ficheros en modo …».

Ensayo del 13-10-2026 sobre una base vacía, con el manifiesto de esa fecha: **0 errores SQL** en modo producción y en modo demostración, y esquema idéntico entre los dos (mismas tablas, columnas e índices). En modo producción la base queda con 0 clientes y 0 órdenes de trabajo.

Ensayo del 15-11-2026 (kit `1.0.0-rc2`, servidor Ubuntu 24.04 sin red): **129 SQL aplicados en modo producción, 0 errores**; 7 servicios sanos; 0 clientes, 0 órdenes de trabajo y ningún seed `demo` aplicado; `rol_permiso` (1.301 asignaciones) y columnas idénticos a los de una base de referencia montada aplicando el manifiesto a mano, con `align_cierre_permisos.sql` el último. Reinstalación sin cambios (0 SQL reaplicados, `admin` intacto), reinicio del servidor, respaldo y simulacro de restauración (§7.4) correctos.

Si necesita datos demo (formación, demostración a mando):

```bash
sudo ./instalar-onpremise.sh --con-datos-demo    # NUNCA sobre datos reales
```

---

### 5.6 Ingreso con las cuentas del dominio (Active Directory)

El LIMS arranca con **usuarios locales** (`LDAP_ENABLED=false`). Para que el personal entre con su cuenta del Active Directory del IDIC, TI entrega los datos del anexo A de la «Guía para TI: Active Directory» y abre TCP 636 desde el servidor del LIMS hacia los controladores.

| Variable del `.env` | Qué es |
|---|---|
| `LDAP_ENABLED` | `true` para encender el ingreso por directorio |
| `LDAP_URL` | Uno o más controladores separados por espacio o coma: `ldaps://dc01.<dominio>:636 ldaps://dc02.<dominio>:636`. Si el primero no responde se usa el siguiente |
| `LDAP_BIND_DN` | DN de la cuenta de servicio de **solo lectura** |
| `LDAP_BIND_CREDENTIALS` | Su contraseña. La escribe TI en el servidor el día de la instalación; nunca en el repositorio ni por correo |
| `LDAP_SEARCH_BASE` | Base de búsqueda de usuarios |
| `LDAP_GROUP_DN` | DN de LIMS-Usuarios (grupo de acceso; admite grupos anidados). Obligatorio, salvo que el filtro ya lleve `memberOf` |
| `LDAP_ADMIN_GROUP_DN` | DN de LIMS-Administradores: reciben el rol ADMIN y lo pierden al salir del grupo |
| `LDAP_TLS_CA_FILE` | `/certs/ldap-ca.cer`: copiar el certificado raíz (.cer Base-64) a `/opt/lims-idic/certs/ldap-ca.cer` |
| `LDAP_USER_ATTRIBUTE` | Vacío = `sAMAccountName` (usuario corto). `userPrincipalName` = usuario@dominio |
| `LDAP_SEARCH_FILTER` | Vacío = `(&(objectCategory=person)(objectClass=user)(<atributo>={{username}}))` |
| `LDAP_TIMEOUT_MS` | Espera por controlador (vacío = 5000) |

```bash
sudo mkdir -p /opt/lims-idic/certs && sudo cp ldap-ca.cer /opt/lims-idic/certs/
sudo nano /opt/lims-idic/.env        # LDAP_ENABLED=true y los valores de la tabla
cd /opt/lims-idic && docker compose -f docker-compose.onpremise.yml --env-file .env up -d api
```

Cómo se comporta:

- La persona entra con su usuario y contraseña del dominio; el LIMS **no guarda** esa contraseña. Los certificados no válidos se rechazan.
- La primera vez se crea su ficha **sin roles** (nombre, correo, cargo y departamento del directorio, que se refrescan en cada ingreso). Ve el aviso «Su cuenta aún no tiene un perfil asignado» y en Administración › Usuarios aparece como **«Sin perfil asignado»** hasta que el administrador le asigne rol y unidad.
- Quien no está en LIMS-Usuarios ve «Su cuenta no tiene acceso al LIMS». Contraseña errónea o cuenta deshabilitada: «Usuario o contraseña incorrectos». Todo intento queda en la bitácora de ingresos.
- Las cuentas **locales** (p. ej. el administrador creado por el instalador) siguen entrando con su contraseña del LIMS aunque el directorio no responda: es la vía de emergencia. Una cuenta creada por el directorio no puede entrar con contraseña local.
- Probado contra un directorio de pruebas (ldapjs) en el laboratorio de Aiuken. Falta la prueba de aceptación contra el Active Directory real del IDIC (guía para TI, sección 4).

### 5.7 BI (Metabase) en `https://bi.<dominio>`

El contenedor de Metabase se levanta siempre, pero el BI solo queda **activado** (publicado en el menú y con acceso a la base) según `BI_ACTIVO` en el `.env`:

| `BI_ACTIVO` | Qué hace el instalador |
|---|---|
| `auto` (por defecto) | Lo activa si el certificado cubre `bi.<DOMAIN>` (SAN o comodín `*.<DOMAIN>`); si no, no |
| `si` | Lo activa siempre (avisa si el certificado no cubre `bi.<DOMAIN>`: los navegadores rechazarán la conexión) |
| `no` | No lo activa |

**Activado**: fija `URL_BI=https://bi.<DOMAIN>` en el `.env` si estaba vacía (la API la usa para el menú «Análisis e inteligencia de negocio»), y tras aplicar los SQL habilita el usuario de base **`lims_lectura`** (lo crea `align_brechas_6.sql` sin poder ingresar; `scripts/metabase/crear-usuario-lectura.sh` le asigna la contraseña `METABASE_LECTURA_PASSWORD` del `.env`, que el instalador genera y **no muestra**). El resumen final indica la dirección del BI.

**No activado**: deja `URL_BI` vacía (el menú del LIMS dice que el BI no está configurado), deshabilita el ingreso de `lims_lectura` (`NOLOGIN`) si un BI activo anterior lo había habilitado, no espera a Metabase en la verificación final y el resumen dice «no activado». El contenedor de Metabase sigue en marcha y Caddy sigue respondiendo en `bi.<dominio>` con la pantalla de ingreso del propio Metabase, pero este ya no puede leer la base del LIMS.

Para activarlo más tarde: obtenga un certificado con `bi.<dominio>` en el SAN (§4.2) o ponga `BI_ACTIVO=si`, y **vuelva a ejecutar el instalador** (es idempotente).

**Solo desde la red interna.** Metabase publica su versión y su configuración sin sesión, y eso no se puede ocultar. Caddy solo deja llegar a `bi.<dominio>` a las redes de `BI_IPS_PERMITIDAS` (separadas por espacio; por defecto, solo direcciones privadas); el resto recibe **403** sin tocar Metabase. Recomendado: solo la red de los usuarios del BI, p. ej. `BI_IPS_PERMITIDAS=10.20.30.0/24`. Tras cambiarla: `docker compose ... up -d caddy`.

Último paso, manual (necesita el administrador de Metabase que usted elija): dar de alta la base del LIMS y los tableros iniciales.

```bash
cd /opt/lims-idic
sudo MB_ADMIN_EMAIL=<correo del administrador de Metabase> python3 scripts/metabase/configurar-metabase.py
```

Detalle de los tableros y de lo que `lims_lectura` puede y no puede leer: `docs/RESPALDOS_Y_BI.md` §2 del repositorio.

### 5.8 Usuario administrador inicial

El instalador crea el usuario **`admin`** (rol `SUPERADMIN`) **solo si no existe**:

- En la **primera instalación** lo crea con una **contraseña temporal** aleatoria y lo marca para **cambio obligatorio**: al primer ingreso el LIMS exige elegir una contraseña nueva antes de dejar usar nada más.
- La contraseña temporal se muestra **una sola vez, en pantalla**, al final de la instalación (también si la verificación final falla). **No se escribe en el registro** `/var/log/lims-instalacion-*.log` ni en ningún archivo. Anótela y entréguela por canal seguro.
- En una **reinstalación o actualización de versión**, `admin` ya existe y **no se toca**: conserva su contraseña.
- Si la contraseña se pierde, genere una temporal nueva (vuelve a exigir el cambio en el primer ingreso y cierra las sesiones abiertas):

```bash
cd /opt/lims-idic
sudo docker compose -f docker-compose.onpremise.yml --env-file .env exec api \
  node dist/cli/crear-admin.js --usuario admin --restablecer
```

### 5.9 Roles de base de datos

Ninguna aplicación entra en PostgreSQL como superusuario (pentest INF-81/85):

| Rol | Quién lo usa | Qué puede |
|---|---|---|
| `POSTGRES_USER` (`lims`) | Instalador, SQL de `ORDEN_SQL.txt`, respaldos, mantenimiento | Dueño de todo (superusuario). **La API no lo usa** |
| `lims_app` | La API (`DATABASE_URL`) | Solo `SELECT/INSERT/UPDATE/DELETE` en las tablas, secuencias y funciones; sin `SUPERUSER`, `CREATEROLE` ni `CREATEDB`, y sin crear objetos. Contraseña `LIMS_APP_PASSWORD` |
| `lims_metabase` | Metabase, para **su** base interna (`METABASE_DB`) | Dueño solo de esa base. Contraseña `METABASE_DB_PASSWORD` |
| `lims_lectura` | Metabase, para **leer** la base del LIMS | Solo lectura, sin secretos (§5.7) |

Los permisos de `lims_app` los da `align_rol_app_0912.sql` (último del manifiesto) con `ALTER DEFAULT PRIVILEGES`: las tablas que añadan versiones futuras quedan cubiertas sin tocar nada. Tras una restauración, `post-restauracion.sh` los repone (§7.4). Las contraseñas viajan a `psql` por variable de entorno y con `log_statement=none`: no quedan en `ps` ni en el registro de PostgreSQL.

## 6. Verificación

Recorra esta lista tras instalar. **No dé el sistema por entregado hasta que los diez puntos pasen.**

| # | Comprobación | Orden | Esperado |
|---|---|---|---|
| 1 | Contenedores | `docker compose -f /opt/lims-idic/docker-compose.onpremise.yml ps` | 5 (caddy, web, api, postgres, metabase), todos `running`/`healthy`; 4 si el BI está desactivado |
| 2 | API | `curl -k https://$DOMAIN/api/health` | `{"status":"ok"}` (sin más detalle; el detalle está en `/api/health/detalle`, con sesión de administración) |
| 3 | Certificado | `echo \| openssl s_client -connect localhost:443 -servername $DOMAIN 2>/dev/null \| openssl x509 -noout -subject -dates` | CN y fechas correctos |
| 4 | Base de datos | `docker exec lims-postgres psql -U lims -d lims_idic -c "SELECT count(*) FROM metodo"` | > 100 métodos |
| 5 | Puertos | `ss -tlnp \| grep -E ':(5432\|3000\|3001)'` | **Vacío**: no deben estar publicados |
| 6 | Web | Abrir `https://<dominio>` e iniciar sesión con `admin` y su contraseña temporal (§5.8) | Entra sin aviso de certificado y pide cambiar la contraseña antes de seguir |
| 7 | Respaldo | `sudo /opt/lims-idic/scripts/backup/backup.sh --tipo diario` | "COPIA CORRECTA Y VERIFICADA" |
| 8 | Chequeo | `sudo /opt/lims-idic/monitorizacion/chequeo-salud.sh --verboso` | "Todo correcto" |
| 9 | Redes | `docker run --rm --network lims-idic-frontend postgres:16.16-alpine pg_isready -h postgres -t 3` | `no response` o error de nombre: PostgreSQL no se alcanza desde la red de Caddy |
| 10 | Componentes retirados | `docker ps -a --format '{{.Names}}' \| grep -E 'lims-(redis\|minio)'` | **Vacío**: Redis y MinIO ya no forman parte del sistema |

> **El punto 5 es de seguridad.** Si aparece algo, alguien ha añadido `ports:` a un servicio interno y ha expuesto la base de datos a la red del cuartel.

Además, pruebe **una vez** la cadena de alertas:

```bash
sudo /opt/lims-idic/monitorizacion/chequeo-salud.sh --probar-correo
```

---

## 7. Copias de seguridad y restauración

### 7.1 Qué se respalda

`backup.sh` genera, cada madrugada a las 02:15:

| Fichero | Contenido | Por qué |
|---|---|---|
| `lims_idic-<fecha>.dump.enc` | PostgreSQL (`pg_dump -Fc -Z6`), cifrado | Todo el laboratorio: muestras, ensayos, resultados, custodia |
| `metabase-<fecha>.dump.enc` | Base interna de Metabase, cifrada | Paneles y consultas del BI |
| `config-<fecha>.tar.gz.enc` | `.env`, certificados, compose, cifrados | **Sin el `.env`, un dump no reconstruye el servicio**: otro `JWT_SECRET` invalida las sesiones y se pierden las claves de respaldo (`RESPALDO_CLAVE`) y del BI |
| `SHA256SUMS` | Checksums | Detección de corrupción |
| `MANIFIESTO.txt` | Fecha, versión, tipo | Trazabilidad |

**Todo va cifrado** (pentest INF-77/78) con `RESPALDO_CLAVE` del `.env`: AES-256 con clave derivada por PBKDF2 (600 000 iteraciones), el mismo esquema que la exportación portable (§7.8). El volcado se cifra **en la tubería**, sin pasar por el disco en claro; los ficheros quedan con permisos 600 en directorios 700. Lo mismo vale para los basebackups (`base.tar.gz.enc`, `pg_wal.tar.gz.enc`) y para el volcado de seguridad previo a una restauración. **Guarde `RESPALDO_CLAVE` fuera del servidor** (sobre lacrado o gestor de claves del IDIC): sin ella ninguna copia se puede restaurar. `restore.sh` y `restore-pitr.sh` descifran solos con la clave del `.env`; las copias antiguas en claro se siguen aceptando.

### 7.2 Rotación GFS

**7 diarios · 4 semanales · 12 mensuales** (`RETENCION_*` en el `.env`).

Se hace **un solo `pg_dump` al día**. La copia nace como diaria y se *promociona* a semanal (domingos) y mensual (día 1) mediante **enlaces duros**: aparece en los tres niveles sin ocupar espacio adicional. El fichero solo se libera del disco cuando se borra el último nivel que lo referencia. Ventana de recuperación: **un año hacia atrás**.

### 7.3 Verificación de integridad

Una copia que no se puede restaurar no es una copia. `backup.sh` **no da por buena** una copia hasta que la descifra en memoria y `pg_restore --list` recorre la tabla de contenidos del dump y encuentra más de 100 objetos (lo que también prueba que la clave es la buena). Un `pg_dump` interrumpido a medias produce un fichero de tamaño convincente pero ilegible: comprobar solo el tamaño no detecta ese caso. **Si la verificación falla, la copia se descarta y se emite una alerta.**

### 7.4 Simulacro de restauración (trimestral, obligatorio)

Restaura a una base **temporal**, junto a la productiva, sin tocar los datos vivos:

```bash
sudo /opt/lims-idic/scripts/backup/restore.sh --listar
sudo /opt/lims-idic/scripts/backup/restore.sh \
     --desde /srv/lims-backup/diarios/20260717-021500 \
     --a-bd-temporal simulacro_q3

# Al terminar, elimine la base temporal (ocupa espacio en el mismo disco):
docker exec lims-postgres psql -U lims -d postgres -c 'DROP DATABASE "simulacro_q3";'
```

El script muestra el recuento de filas por tabla para contrastarlo con la producción. **Registre el resultado en el libro de operación del IDIC.**

`--desde` acepta un directorio de copia (busca su `lims_idic-*.dump.enc`, o `.dump` en copias antiguas) **o la ruta de cualquier volcado `.dump` o `.dump.enc`** en formato personalizado de `pg_dump` (`-Fc`), por ejemplo el que sale de una recuperación PITR (`PITR.md` §7). El script comprueba que el fichero exista y sea de verdad un volcado de ese formato antes de tocar nada.

**Ajustes post-restauración.** El volcado se restaura con `--no-owner --no-privileges`, así que no trae la zona horaria por defecto de la base ni los permisos del usuario de solo lectura del BI (`lims_lectura`). Al terminar, `restore.sh` ejecuta `scripts/backup/post-restauracion.sh`, que reaplica los SQL de ajuste de su lista (hoy `align_zona_horaria.sql`, `align_brechas_6.sql` y `align_rol_app_0912.sql`, los permisos del rol de la API; todos idempotentes; `post-restauracion.sh --listar` los muestra). Si restaura de otra forma (a mano, o con `restaurar-portable.sh --a-bd`), ejecútelo usted:

```bash
sudo /opt/lims-idic/scripts/backup/post-restauracion.sh <base>
```

### 7.5 Restauración real sobre producción

> **DESTRUCTIVO.** Solo ante pérdida real de datos.

```bash
sudo /opt/lims-idic/scripts/backup/restore.sh \
     --desde /srv/lims-backup/diarios/20260717-021500 --sobre-produccion
```

Salvaguardas del script:

1. Verifica los checksums y la legibilidad del dump; si fallan, **no restaura**.
2. Exige teclear literalmente `RESTAURAR PRODUCCION`. No basta con "s".
3. **Respalda el estado actual antes de sobrescribirlo** (`pre-restauracion-<fecha>.dump.enc`, cifrado). Si la copia elegida resulta ser la equivocada, ese fichero es la única vuelta atrás.
4. Detiene `api` y `web` para liberar conexiones (si no, el `DROP DATABASE` falla).
5. Verifica el resultado y muestra el recuento por tabla.
6. Reaplica los ajustes post-restauración (zona horaria y permisos de `lims_lectura` y `lims_app`, §7.4) antes de volver a arrancar `api` y `web`.

Los documentos y adjuntos viajan dentro del volcado de la base (§1.2): no hay otro almacén que restaurar. Una copia de una versión anterior puede traer un `minio-<fecha>.tar.gz.enc`; se ignora (la opción `--con-minio` se admite por compatibilidad y no hace nada).

> Todo lo que haya entrado en el LIMS **después** de la copia se pierde. Con el respaldo diario `pg_dump` la ventana máxima de pérdida sería de **24 horas**. Por eso el kit incluye además **WAL archiving + PITR** (§7.7), que reduce esa ventana a **≈5 minutos** y permite restaurar a un instante concreto.

### 7.7 WAL archiving y PITR (recuperación a un instante)

Sobre el `pg_dump` diario, el kit añade un segundo mecanismo que baja la ventana de pérdida de 24 h a **minutos** y permite restaurar a un **segundo concreto del pasado** (p. ej. justo antes de un borrado accidental):

- **Archivado continuo de WAL**: PostgreSQL archiva cada segmento comprimido en `${LIMS_BACKUP_DIR}/wal` (`archive_command` → `scripts/backup/archive-wal.sh`).
- **Basebackup semanal** (`scripts/backup/basebackup.sh`, `lims-basebackup.timer`, domingos 03:00): la copia física de partida. Rota y **purga el WAL ya cubierto** para que no crezca sin límite.
- **Restauración PITR** (`scripts/backup/restore-pitr.sh`): reconstruye a un instante en una **instancia aislada** (nunca sobre la base viva).

```bash
sudo /opt/lims-idic/scripts/backup/restore-pitr.sh --listar
sudo /opt/lims-idic/scripts/backup/restore-pitr.sh --target-time "2026-07-17 14:35:00"
```

> **Riesgo a vigilar.** Si el archivado de WAL falla de forma persistente (disco de respaldo lleno o desmontado, permisos), PostgreSQL **retiene el WAL en `pg_wal` y puede llenar el disco de datos hasta detenerse**. La monitorización lo vigila (§8.2, fila WAL) y alerta. Procedimiento completo, RPO/RTO, requisitos de disco y diagnóstico en **`PITR.md`**.

### 7.8 Exportación portable cifrada: SQL plano y CSV (contrato §4.8.4)

El contrato pide copias **en formatos SQL, CSV y/o Excel, cada 15 días como mínimo**. Las copias de §7.1 usan el formato propio de PostgreSQL; para cumplir con formatos abiertos, `exportar-portable.sh` genera **cada domingo a las 04:00** (`lims-exportacion.timer`, una semana = el doble de la frecuencia exigida):

| Dentro del paquete | Contenido |
|---|---|
| `lims_idic.sql` | Volcado **SQL plano** (`pg_dump -Fp`): se restaura con `psql` en cualquier PostgreSQL 16, sin herramientas del LIMS |
| `csv/<tabla>.csv` | **Una tabla por fichero**, con cabecera, UTF-8 y comillas RFC 4180: se abre en Excel o LibreOffice |
| `FILAS.csv` | Filas de cada tabla (para comprobar una restauración) |
| `MANIFIESTO.txt`, `SHA256SUMS` | Fecha, versión, cifrado y huella de cada fichero |

Todo sale **cifrado con AES-256** (`openssl enc`, PBKDF2-SHA256 de 600 000 iteraciones) en `/srv/lims-backup/portables/lims_idic-<fecha>.tar.gz.enc`, con su `.sha256`. No queda en disco ninguna copia sin cifrar. La clave es `RESPALDO_CLAVE` del `.env` (el instalador la genera): **guárdela fuera del servidor** (sobre lacrado o gestor de claves del IDIC); sin ella las exportaciones no se pueden leer. Se conservan `RETENCION_PORTABLES` exportaciones (8 ≈ 2 meses). Cada exportación se **descifra y verifica** antes de darse por buena.

```bash
# Forzar una exportación ahora y verificar la última:
sudo systemctl start lims-exportacion.service
sudo /opt/lims-idic/scripts/backup/exportar-portable.sh --verificar /srv/lims-backup/portables/lims_idic-<fecha>.tar.gz.enc

# Sacar el SQL y los CSV para revisarlos (p. ej. abrir una tabla en Excel):
sudo /opt/lims-idic/scripts/backup/restaurar-portable.sh /srv/lims-backup/portables/lims_idic-<fecha>.tar.gz.enc --extraer /root/revision

# Restaurar el SQL plano en una base NUEVA y comprobar las filas tabla a tabla:
sudo /opt/lims-idic/scripts/backup/restaurar-portable.sh /srv/lims-backup/portables/lims_idic-<fecha>.tar.gz.enc --a-bd lims_restaurada
```

En otro equipo (sin el `.env`), basta con exportar la clave antes: `RESPALDO_CLAVE='…' ./restaurar-portable.sh <paquete> --extraer <carpeta>`. Para volver a operar sobre una base restaurada, ejecute `post-restauracion.sh <base>` (§7.4), cambie `POSTGRES_DB` en el `.env` tras revisarla y reinicie `api` y `web`.

### 7.6 Copia externa (responsabilidad del IDIC)

El kit deja las copias en `/srv/lims-backup`, en el propio servidor. **Eso no protege de un incendio, un robo o la destrucción del equipo.** El IDIC debe llevarlas fuera según su política: NAS, cinta o USB cifrado en otra dependencia. Las exportaciones portables de §7.8 (`portables/`) son las indicadas para llevar fuera: ya van cifradas.

---

## 8. Monitorización

### 8.1 Qué se eligió y por qué

El contexto manda: **un solo servidor, aislado, sin Internet, con datos de FFAA y sin personal dedicado a vigilarlo**. Eso descarta de entrada cualquier SaaS (Datadog, Grafana Cloud, Sentry): no hay conectividad y, aunque la hubiera, enviar telemetría de un sistema del Ejército a un tercero es inaceptable.

Quedaba elegir entre un stack Prometheus/Grafana completo o algo más liviano. Se optó por **dos niveles**, y el ligero es el que va activado por defecto:

**Nivel 1 · Chequeo + alerta por correo interno (siempre activo, por defecto)**

- `chequeo-salud.sh` cada 5 minutos vía temporizador de systemd.
- Consumo: **prácticamente cero** (un script de bash, unos segundos cada 5 min).
- Sin dependencias: bash, coreutils, openssl y docker. En un servidor aislado **no se puede instalar nada**, así que hasta el envío SMTP se hace con `/dev/tcp` en lugar de `mailx` o `msmtp`.
- Alerta al **relay SMTP interno** del Ejército.

**Por qué este es el nivel por defecto:** un stack Prometheus + Grafana + Alertmanager + exportadores son 5 contenedores y ~1,2 GB de RAM **para vigilar 7**. Y el argumento decisivo: **la API del LIMS no expone `/metrics`**. Prometheus no tendría métricas de aplicación que raspar; se limitaría a CPU/memoria de contenedores, que es justo lo que menos falla. Lo que de verdad tumba este sistema —el certificado caducado, el disco lleno, el respaldo que dejó de ejecutarse— se detecta mejor con seis comprobaciones directas que con un TSDB.

**Nivel 2 · Prometheus + Grafana (opcional)**

Aporta lo que el nivel 1 no puede: **histórico y tendencias**. Ver la base creciendo mes a mes, o el disco llenándose, permite anticipar en vez de reaccionar (incluye una alerta `predict_linear` que avisa 7 días antes de que el disco se llene). Actívelo si el servidor tiene ≥16 GB y el IDIC quiere paneles.

No hay duplicidad entre niveles: `chequeo-salud.sh` escribe sus resultados como métricas en un fichero `.prom` que `node-exporter` publica. El nivel 1 es el **origen de datos** del nivel 2, no un competidor.

```bash
# Activar el nivel 2 (requiere haber exportado el kit con --con-monitorizacion)
cd /opt/lims-idic
docker compose -f docker-compose.onpremise.yml \
               -f monitorizacion/docker-compose.monitor.yml --env-file .env up -d

# Grafana NO publica puerto. Acceso por túnel SSH desde el puesto del administrador:
ssh -L 3000:localhost:3000 operador@<servidor>     # → http://localhost:3000
```

Grafana va con `GF_ANALYTICS_*` y la comprobación de actualizaciones **desactivadas**: sin ellas intentaría contactar `grafana.com` en cada arranque, tardaría minutos en levantar y, sobre todo, emitiría telemetría. Lo mismo con `MB_ANON_TRACKING_ENABLED=false` y `MB_CHECK_FOR_UPDATES=false` en el stack principal. La contraseña del administrador de Grafana es `GRAFANA_PASSWORD` del `.env` (la genera el instalador).

### 8.2 Qué se vigila

| # | Punto | Umbral | Por qué importa |
|---|---|---|---|
| 1 | Contenedores (7) | Caído o `unhealthy` > 5 min | El servicio se cae |
| 1b | Reinicios | > 5 acumulados | Un contenedor en bucle "está `running`" cada vez que se mira; el contador lo delata |
| 2 | API `/api/health` | `status != ok` | El laboratorio no puede trabajar |
| 2b | API vía Caddy (HTTPS) | No responde | Valida además TLS y proxy: es lo que ve el usuario |
| 3 | PostgreSQL | No acepta conexiones | Sin BD no hay LIMS |
| 3b | Conexiones | > 80 % del máximo | Agotarlas deja el LIMS inaccesible |
| 4 | Disco | > 85 % (crítico > 95 %) | Al 100 %, PostgreSQL **se detiene** |
| 5 | Certificado TLS | < 30 días | **No hay renovación automática.** Tramitarlo lleva días |
| 6 | Copias | Fallida, o > 26 h sin una correcta | Sin copias válidas no hay recuperación |
| 6b | **WAL archiving** | Atascado (> 20 segmentos pendientes) o > 2 h sin archivar | Si el archivado falla, `pg_wal` **llena el disco y detiene PostgreSQL** (ver PITR.md §6) |
| 6c | **Basebackup PITR** | Fallido o > 8 días | Sin basebackup fresco la ventana PITR se degrada |
| 7 | El propio chequeo | > 30 min sin ejecutarse | *Vigilar al vigilante*: si el chequeo muere, el silencio parecería "todo bien" |

Las alertas **no se repiten cada 5 minutos**: se envían al detectarse y se recuerdan cada 6 horas mientras persistan. Cuando todo vuelve a la normalidad se envía un aviso de **resolución**. Un buzón inundado es un buzón que se ignora.

### 8.3 Configurar el correo

En `/opt/lims-idic/.env`:

```ini
ALERTA_SMTP_HOST=relay.interno.ejercito.cl
ALERTA_SMTP_PORT=25
ALERTA_MAIL_DE=lims-idic@ejercito.cl
ALERTA_MAIL_PARA=soporte.idic@ejercito.cl
```

Pruebe: `sudo /opt/lims-idic/monitorizacion/chequeo-salud.sh --probar-correo`

> Si se deja `ALERTA_SMTP_HOST` vacío, el chequeo sigue funcionando y registrando en el journal, **pero nadie se entera de las averías**. Configúrelo.

### 8.4 Consultas de operación

```bash
systemctl list-timers lims-*                    # próximas ejecuciones
journalctl -u lims-chequeo --since today        # histórico de chequeos
journalctl -u lims-backup --since "7 days ago"  # histórico de respaldos
sudo /opt/lims-idic/monitorizacion/chequeo-salud.sh --verboso
```

---

## 9. Diagnóstico de averías

### 9.1 Primer reflejo

```bash
cd /opt/lims-idic
docker compose -f docker-compose.onpremise.yml ps
docker compose -f docker-compose.onpremise.yml logs --tail=100 <servicio>
sudo ./monitorizacion/chequeo-salud.sh --verboso
```

### 9.2 Averías frecuentes

| Síntoma | Causa probable | Solución |
|---|---|---|
| `Error: image not found` / intenta descargar | `LIMS_VERSION` del `.env` no coincide con las imágenes cargadas | `docker images \| grep lims-idic` y ajuste `LIMS_VERSION` |
| Caddy no escucha en 443 | Certificado ausente o clave que no corresponde | §4.2. `docker compose logs caddy` |
| Navegador: "certificado no válido" | `DOMAIN` no coincide con CN/SAN, o falta la intermedia | §4.2 |
| API reiniciándose | `JWT_SECRET` de menos de 32 caracteres | La API aborta a propósito. Corrija el `.env` |
| API `degraded` | No ve PostgreSQL | `docker compose logs postgres` |
| `pg_dump: Permission denied` | El directorio de la copia no pertenece al usuario `postgres` del contenedor (uid **70** en `postgres:16-alpine`; 999 es el de la imagen debian, que este kit no usa) | `sudo chown 70:70 /srv/lims-backup/diarios/<fecha>` |
| Menú «Análisis e inteligencia de negocio» dice que no está configurado | BI no activado: `URL_BI` vacía | §5.7 |
| Metabase no puede leer la base del LIMS | `lims_lectura` sin habilitar | `COMPOSE_FILE=docker-compose.onpremise.yml bash scripts/metabase/crear-usuario-lectura.sh` (§5.7) |
| Todo lento | Poca RAM para `shared_buffers=2GB` | §2.1 |
| Metabase no arranca | Necesita hasta 3 min la primera vez | Espere; `start_period` es de 180 s |
| Sin alertas por correo | `ALERTA_SMTP_HOST` sin configurar | §8.3 |

### 9.3 Reinicio completo

```bash
cd /opt/lims-idic
docker compose -f docker-compose.onpremise.yml --env-file .env restart          # suave
docker compose -f docker-compose.onpremise.yml --env-file .env down             # parar
docker compose -f docker-compose.onpremise.yml --env-file .env up -d            # arrancar
```

> `down` **no** borra datos: están en `/srv/lims-idic`, en el host. **Nunca** use `down -v`.

---

## 10. Actualización de versión

> **Regla de oro:** toda actualización se valida antes en preproducción. En el IDIC el servidor no tiene Internet: las versiones llegan **en disco**, como un paquete con manifiesto y SHA-256, y se instalan con `actualizar-lims.sh`, que hace la copia previa y vuelve atrás solo si algo falla.

### 10.1 Crear el paquete (en preproducción o en el equipo de compilación)

```bash
cd deploy/onpremise
./crear-paquete-actualizacion.sh --version 1.0.1 --desde-version 1.0.0-rc6.3 --desde-commit 95023eb \
    --imagen-api lims-idic-api:latest --imagen-web lims-idic-web:latest \
    [--plantillas REPID1,REPID2] [--salida /ruta/disco] [--simular]
```

- Guarda las imágenes (`docker save | gzip`) con la etiqueta de la versión, los SQL con `ORDEN_SQL.txt`, el compose, el Caddyfile y los guiones de despliegue.
- `MANIFIESTO.txt`: versión, commit, fecha, versión mínima de origen (`--desde-version`), SQL cambiados desde `--desde-commit` y el SHA-256 de cada fichero.
- `--plantillas`: exporta la versión VIGENTE de esas plantillas de informe a un SQL idempotente. En destino crea una versión VIGENTE nueva (motivo «Traspaso desde preproducción <fecha>») **solo si el contenido difiere**. No viajan OT, clientes ni resultados.
- `--sin-imagenes` para paquetes solo de SQL/plantillas; `--construir` para compilar las imágenes antes.
- Resultado: `paquete-lims-idic-<versión>.tar` y su `.sha256`. Anote el SHA-256 en el acta de entrega del disco.

### 10.2 Instalar el paquete en el servidor

```bash
sha256sum -c paquete-lims-idic-1.0.1.tar.sha256
sudo tar -xf paquete-lims-idic-1.0.1.tar -C /var/tmp && cd /var/tmp/paquete-lims-idic-1.0.1
sudo ./actualizar-lims.sh --solo-verificar     # comprueba todo, no cambia nada
sudo ./actualizar-lims.sh                      # pide «si»; --si para no preguntar
```

Pasos de `actualizar-lims.sh`:

1. Verifica el SHA-256 de cada fichero contra el manifiesto y que la versión instalada sea ≥ la mínima del paquete (no instala una versión anterior sin `--forzar`).
2. Comprobaciones previas: salud, hora, espacio, última copia diaria, `docker compose config` del compose nuevo, SQL pendientes.
3. Detiene `api` y `web` y hace la copia previa en `/srv/lims-backup/pre-<versión>-<fecha>/` (700/600): `pg_dump -Fc` de `lims_idic` (verificado con `pg_restore -l`), de `lims_metabase`, `.env`, configuración y unidades systemd.
4. Etiqueta las imágenes actuales como `lims-rollback-api|web:<versión anterior>` y carga las nuevas.
5. Aplica en el orden de `ORDEN_SQL.txt` solo los SQL nuevos o cambiados (registro `_lims_instalacion`), cada uno en su transacción y con `ON_ERROR_STOP`.
6. Cambia `LIMS_VERSION`, arranca y espera a `/api/health` y a la pantalla de ingreso.

Si algo falla vuelve sola a la versión anterior; si ya había aplicado SQL, pregunta antes de restaurar la base (con `--si`, la restaura). Registro: `/var/log/lims-actualizacion-<fecha>.log` (solo root; sin contraseñas).

> **No borre las imágenes `lims-rollback-*`** hasta que la versión nueva lleve unos días estable. Nada de `docker image prune -a`.

### 10.3 Cambio de red (traslado al IDIC)

`cambiar-red.sh` deja el servidor en la red interna: nombre, IP fija (ifupdown o netplan, con vuelta atrás automática si no se confirma), DNS, NTP interno, certificado (CA propia exportable o el del IDIC), cortafuegos (nftables vía `endurecer-servidor.sh`), `.env` (`DOMAIN`, `URL_BI` y las URL que contengan el nombre anterior), URL de Metabase y, con `--quitar-zerotier`, retira ZeroTier sin descargar nada. Ejecútelo **en la consola**, primero con `--simular`:

```bash
sudo /opt/lims-idic/deploy/cambiar-red.sh --simular --nombre lims.idic.local \
    --ip 10.20.30.40 --mascara 24 --puerta 10.20.30.1 --dns "10.20.1.10 10.20.1.11" --ntp 10.20.1.10 \
    --redes-usuarios "10.20.0.0/16" --redes-admin "10.20.30.0/24" --redes-bi "10.20.0.0/16" \
    --quitar-redes-antiguas --cert-autofirmado --quitar-zerotier
```

Copias de todo lo que toca en `/var/backups/lims-cambiar-red-<fecha>/` (con `RESTAURAR.txt`). El procedimiento completo está en la «Guía de instalación del servidor en la red del IDIC» (Word).

---

## 11. Vuelta atrás (rollback)

### 11.1 Con la copia de la actualización

```bash
sudo /opt/lims-idic/deploy/actualizar-lims.sh --vuelta-atras /srv/lims-backup/pre-<versión>-<fecha>
```

Restablece configuración, `.env`, imágenes de la versión anterior y pregunta si restaura también la base desde `lims_idic.dump` (se restaura en una base temporal, se comprueba, y la actual queda renombrada como `lims_idic_fallida_<fecha>`). Restaurar la base **pierde lo registrado desde la actualización**: hágalo solo si la versión anterior no funciona con la base actual. Los SQL de alineación son aditivos, así que normalmente basta con volver la aplicación.

### 11.2 A mano, desde las copias diarias

Si no existe la copia `pre-…`:

```bash
sudo /opt/lims-idic/scripts/backup/restore.sh --listar
# 1. Compruebe primero la copia sin tocar producción:
sudo /opt/lims-idic/scripts/backup/restore.sh --desde <copia> --a-bd-temporal verificacion
# 2. Solo si el recuento de filas es correcto:
sudo /opt/lims-idic/scripts/backup/restore.sh --desde <copia> --sobre-produccion
# 3. Versión anterior de la aplicación:
sudo sed -i 's/^LIMS_VERSION=.*/LIMS_VERSION=<anterior>/' /opt/lims-idic/.env
cd /opt/lims-idic && docker compose -f docker-compose.onpremise.yml --env-file .env up -d
```

**Restaure siempre primero a una base temporal.**

### 11.3 Desastre total (servidor perdido)

1. Servidor nuevo con los requisitos de §2 y Docker (§3.1).
2. Instale el kit de la versión correspondiente (§5.3).
3. Recupere `config-<fecha>.tar.gz` de la copia: contiene el `.env` **y los certificados originales**. Sin ese `.env` todas las sesiones se invalidan y se pierden las claves de las exportaciones cifradas (`RESPALDO_CLAVE`) y del BI.
4. Restaure con `--sobre-produccion`. `restore.sh` reaplica al final los ajustes post-restauración (§7.4).
5. Verifique (§6).

---

## 12. Anexos

### 12.1 Estructura del kit

```
kit-lims-idic-<versión>/
├── instalar-onpremise.sh        Instalador (idempotente)
├── endurecer-servidor.sh       Endurecimiento opcional del SO (§3.5)
├── GUIA_ONPREMISE.md            Este documento
├── PITR.md                      WAL archiving y recuperación a un instante (§7.7)
├── MANIFIESTO.txt               Versión, digests de origen y checksums
├── MANIFIESTO.sha256            Checksum de cada fichero del kit
├── imagenes/
│   ├── *.tar.gz                 5 imágenes (+5 si hay monitorización)
│   └── SHA256SUMS
├── codigo/
│   ├── docker-compose.onpremise.yml
│   ├── packages/db/*.sql        Esquema, catálogos y alineaciones
│   ├── packages/db/ORDEN_SQL.txt   Orden de aplicación (fuente única)
│   ├── scripts/orden-sql.sh     Interpreta el manifiesto (demo / sin-demo)
│   ├── scripts/backup/          backup.sh, restore.sh, post-restauracion.sh (pg_dump/GFS)
│   │                            archive-wal.sh, basebackup.sh, restore-pitr.sh (PITR)
│   │                            exportar-portable.sh, restaurar-portable.sh (SQL/CSV cifrado)
│   │                            cifrado.sh (cifrado común de todas las copias)
│   └── scripts/metabase/        crear-usuario-lectura.sh, configurar-metabase.py (BI, §5.7)
└── conf/
    ├── Caddyfile.onpremise      TLS propio, sin ACME
    ├── env.onpremise.example
    ├── monitorizacion/
    └── systemd/
```

### 12.2 Órdenes de uso diario

```bash
cd /opt/lims-idic
export C="docker compose -f docker-compose.onpremise.yml --env-file .env"

$C ps                                  # estado
$C logs -f api                         # registros en vivo
$C restart caddy                       # recargar tras cambiar el certificado
sudo ./monitorizacion/chequeo-salud.sh --verboso
sudo ./scripts/backup/backup.sh --tipo diario
sudo ./scripts/backup/restore.sh --listar
systemctl list-timers lims-*
docker exec -it lims-postgres psql -U lims -d lims_idic
```

### 12.3 Lista de comprobación de entrega

- [ ] Hardware conforme a §2.1 y **disco de respaldo independiente**
- [ ] Reloj sincronizado con el NTP interno (§3.3)
- [ ] Certificado de la CA del Ejército instalado; **no** autofirmado (§4.2)
- [ ] Fecha de caducidad del certificado **anotada en el calendario del IDIC**
- [ ] `.env` con permisos 600 y secretos generados (nunca los de ejemplo)
- [ ] Los 8 puntos de verificación de §6, superados
- [ ] Sin datos demo en la base (salvo petición expresa)
- [ ] Relay SMTP configurado y **correo de prueba recibido** (§8.3)
- [ ] `lims-backup.timer`, `lims-basebackup.timer` y `lims-chequeo.timer` activos
- [ ] **Simulacro de restauración ejecutado con éxito** (§7.4)
- [ ] **WAL archiving activo** (`SELECT * FROM pg_stat_archiver` con `archived_count` creciente) y **PITR probado** al menos una vez (`restore-pitr.sh`, ver PITR.md §7)
- [ ] Política de copia externa acordada con el IDIC (§7.6)
- [ ] Contraseña temporal del administrador entregada por canal seguro y cambiada en el primer ingreso (§5.8)
- [ ] BI: activado con certificado que cubre `bi.<dominio>`, `lims_lectura` habilitado y tableros dados de alta; o decisión expresa de no activarlo (§5.7)
- [ ] Kit y USB registrados en el libro de soportes

### 12.4 Decisiones de diseño

| Decisión | Motivo |
|---|---|
| Imágenes en `.tar` en vez de registro | No hay Internet. `docker save`/`load` es la única vía |
| Referencia por **etiqueta** + digest fijado al exportar | `docker save`/`load` no preserva `RepoDigests` de forma fiable: una referencia por digest haría que Compose intentara un `pull` que aquí **fallaría**. El digest se fija y verifica al exportar; la integridad la garantiza el SHA-256 del `.tar` |
| `pull_policy: never` | Ante una imagen ausente, error claro e inmediato en vez de un cuelgue buscando red |
| Sin Redis ni MinIO | El sistema no usa almacenamiento de objetos ni caché: los documentos van en PostgreSQL. Se retiraron para reducir la superficie de ataque (pentest dic-2026): dos servicios, dos secretos y una imagen sin mantenimiento menos |
| Rutas de host, no volúmenes Docker | Respaldo, auditoría y migración triviales |
| `restart: always` | Tras un corte de luz el LIMS vuelve solo |
| `pg_dump -Fc` en vez de `-Fp` | Comprimido, restauración selectiva y **verificable** con `pg_restore --list` |
| Enlaces duros para el GFS | Tres niveles de retención al coste de uno |
| Monitorización de nivel 1 por defecto | La API no expone `/metrics`; lo que falla se detecta mejor con 6 comprobaciones directas que con un TSDB (§8.1) |
| `align_resultado_operacion.sql` propio | Separa la DDL imprescindible de los datos demo sin tocar preproducción (§5.5) |
| Metabase en su propia base (`lims_metabase`) | En la base del LIMS su migración chocaba con la tabla `audit_log` y el BI no arrancaba (tampoco en preproducción). El respaldo diario la incluye (`metabase-<fecha>.dump`) |
| La web arranca con `node`, sin `pnpm` | Con `pnpm start`, el contenedor descargaba pnpm de Internet en cada arranque: en el servidor aislado entraba en bucle de reinicio |
| Sonda de Caddy por el nombre real | El sitio solo responde a `DOMAIN`; con `https://localhost` la sonda fallaba siempre y el contenedor figuraba «unhealthy» |
| `ORDEN_SQL.txt` como fuente única del orden | La lista copiada en el instalador se quedó en 20 de 42 ficheros sin que nada avisara; con un manifiesto compartido y comprobado en la CI no puede repetirse |
| Kit dentro del repositorio (`deploy/onpremise`) | El instalador se versiona junto al código que instala: cada kit sale de un commit identificable (figura en `MANIFIESTO.txt`) |
| WAL archiving comprimido + basebackup semanal | Baja la ventana de pérdida de 24 h a ≈5 min sin licencias ni segundo servidor (§7.7, PITR.md) |
| `/walarchive` en montaje propio, no bajo `/backup` | El archivador corre como `postgres` (uid 70), no root, y `/backup` es 700 root: intransitable. Montaje propio cedido a `postgres` |
| PITR siempre a instancia aislada | Recuperar a un instante sin arriesgar jamás la base viva (`restore-pitr.sh`) |

### 12.5 Limitaciones conocidas

1. ~~**Ventana de pérdida de 24 h.**~~ **Resuelto:** el kit incluye **WAL archiving + PITR** (§7.7, `PITR.md`), que baja la ventana a **≈5 min** y permite restaurar a un instante concreto. Queda como límite que el RPO ≈ 0 exigiría replicación en streaming a un segundo servidor (servidor único, ver punto 3).
2. **La API no expone `/metrics`.** Sin latencias ni errores por endpoint. Propuesta v2: instrumentar con `prom-client`.
3. **Servidor único.** Sin alta disponibilidad: una avería de hardware implica restaurar en otro equipo (§11.3). Un LIMS de laboratorio con horario de oficina lo admite; si el IDIC exige HA, es un cambio de alcance.
4. **Copia externa manual.** El kit deja las copias en el propio servidor (§7.6).
5. **Renovación del certificado manual.** Inevitable sin ACME. Mitigado con el aviso a 30 días.
7. ~~**MinIO sin actualizaciones (INF-68/69/74).**~~ **Resuelto (dic-2026):** MinIO y Redis se retiraron del sistema; no guardaban datos del LIMS.
8. **Restaurar Metabase es manual.** `restore.sh` restaura la base del LIMS. Los paneles del BI se recuperan con `pg_restore -d lims_metabase metabase-<fecha>.dump`.
6. ~~**El volcado de MinIO es un `tar` en caliente.**~~ Ya no aplica: MinIO se retiró (dic-2026).
9. **El WAL archivado va en claro.** Los segmentos de `${LIMS_BACKUP_DIR}/wal` los escribe PostgreSQL dentro de su contenedor y no se cifran (el resto de copias sí, §7.1). Quedan en un directorio 700 del disco de respaldo; si salen del servidor, deben ir a un medio cifrado.
10. **sudo sin contraseña (INF-48).** Se mantiene por decisión del IDIC (09-12-2026) para las cuentas de instalación. Mitigación: SSH solo por llave y cortafuegos (§3.5). Cuando se autorice: borrar `/etc/sudoers.d/90-*` con `visudo` y usar sudo con contraseña para un grupo de administración.
11. **Disco sin cifrar (INF-52).** Los volúmenes del servidor no usan LUKS; cifrarlos exige reinstalar. Mitigado con las copias cifradas (§7.1).

---

**AIUKEN** · LIMS IDIC · Guía de despliegue on-premise · v1.2 · Diciembre 2026
Documento técnico para el Instituto de Investigaciones y Control del Ejército de Chile.
