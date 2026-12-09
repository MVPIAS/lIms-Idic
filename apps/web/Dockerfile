# Web Next.js · build desde la raíz del monorepo (pnpm workspace)
# Construir con:  docker build -f apps/web/Dockerfile -t lims-web .
#
# Pentest SAST-27: Node.js 22 LTS sobre Debian bookworm-slim, instalación EXACTA
# del pnpm-lock.yaml (--frozen-lockfile) y, en la imagen final, solo la salida
# «standalone» de Next (servidor + dependencias que usa), de propiedad de root;
# el usuario node solo puede escribir en .next/cache.
# Imagen base fijada por digest (pentest pasada 2, SAST-27): el build no cambia
# aunque la etiqueta se mueva en el registro. Para incorporar parches de la base,
# actualizar el digest a propósito (docker buildx imagetools inspect
# node:22-bookworm-slim) y volver a pasar trivy sobre la imagen construida.
ARG NODE_IMAGEN=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

FROM ${NODE_IMAGEN} AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile --filter "@lims-idic/web..."
# Minutos de inactividad hasta el cierre de sesión. Next.js incrusta las
# variables NEXT_PUBLIC_* al COMPILAR, así que se fija con --build-arg y no en
# el .env del servidor. Vacío = valor por defecto de la aplicación (20).
ARG NEXT_PUBLIC_IDLE_MINUTES=""
ENV NEXT_PUBLIC_IDLE_MINUTES=$NEXT_PUBLIC_IDLE_MINUTES
# Zona horaria del IDIC en la web (frente f8, lib/fecha-chile.ts). Vacío =
# America/Santiago. Se incrusta al compilar, como la anterior.
ARG NEXT_PUBLIC_ZONA_HORARIA=""
ENV NEXT_PUBLIC_ZONA_HORARIA=$NEXT_PUBLIC_ZONA_HORARIA
RUN pnpm --filter @lims-idic/web build

FROM ${NODE_IMAGEN} AS run
# Pentest pasada 2 (trivy image): parches de seguridad de Debian al construir y
# sin npm, npx ni corepack en la imagen final. La API y la web se arrancan con
# node; el npm que trae la imagen base solo aportaba vulnerabilidades
# (cross-spawn, brace-expansion, tar, sigstore...) y nunca se usa.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
WORKDIR /app
# Salida standalone (next.config.js: output "standalone"): server.js y solo las
# dependencias que usa. Los estáticos se copian aparte, como indica Next.
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
# Única carpeta escribible por el proceso: la caché de Next.
RUN mkdir -p ./apps/web/.next/cache && chown -R node:node ./apps/web/.next/cache
WORKDIR /app/apps/web
EXPOSE 3000
# Pentest SAST-26: estado del contenedor (sin wget ni curl en la imagen slim).
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"]
# Se arranca con node directamente, SIN pnpm: con `pnpm start`, corepack
# descargaba pnpm de registry.npmjs.org en cada arranque y en el servidor
# aislado del IDIC (sin Internet) el contenedor no levantaba (ensayo 13-10-2026).
# Sin privilegios de administrador dentro del contenedor.
USER node
CMD ["node", "server.js"]
