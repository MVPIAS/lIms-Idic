# API NestJS · build desde la raíz del monorepo (pnpm workspace)
# Construir con:  docker build -f apps/api/Dockerfile -t lims-api .
#
# Pentest SAST-27: Node.js 22 LTS sobre Debian bookworm-slim (Node 20 llegó a fin
# de vida el 30-04-2026), instalación EXACTA del pnpm-lock.yaml auditado
# (--frozen-lockfile) y una imagen final solo con dist + dependencias de
# producción (sin devDependencies, sin el código fuente ni el resto del repo).
# Imagen base fijada por digest (pentest pasada 2, SAST-27): el build no cambia
# aunque la etiqueta se mueva en el registro. Para incorporar parches de la base,
# actualizar el digest a propósito (docker buildx imagetools inspect
# node:22-bookworm-slim) y volver a pasar trivy sobre la imagen construida.
ARG NODE_IMAGEN=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

# --- 1 · Compilación -----------------------------------------------------------
FROM ${NODE_IMAGEN} AS build
# openssl: Prisma lo usa para detectar la versión y generar el engine correcto.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile --filter "@lims-idic/api..."
# Prisma Client (la API tipa contra @prisma/client) y compilación.
RUN pnpm --filter @lims-idic/db exec prisma generate
RUN pnpm --filter @lims-idic/api build
# Cliente Prisma generado, para llevarlo a las dependencias de producción.
RUN mkdir -p /salida && cp -r node_modules/.pnpm/@prisma+client@*/node_modules/.prisma /salida/prisma-generado

# --- 2 · Dependencias de producción (mismo lockfile, sin devDependencies) ------
FROM ${NODE_IMAGEN} AS deps
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/db/package.json ./packages/db/
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
RUN pnpm install --frozen-lockfile --prod --filter "@lims-idic/api..."
COPY --from=build /salida/prisma-generado /tmp/prisma-generado
RUN set -e; d="$(echo node_modules/.pnpm/@prisma+client@*/node_modules)"; \
    rm -rf "$d/.prisma"; cp -r /tmp/prisma-generado "$d/.prisma"; rm -rf /tmp/prisma-generado

# --- 3 · Imagen final ------------------------------------------------------------
FROM ${NODE_IMAGEN} AS run
# libssl.so.3 en tiempo de ejecución: el query engine de Prisma la enlaza.
# Pentest pasada 2 (trivy image): parches de seguridad de Debian al construir y
# sin npm, npx ni corepack en la imagen final. La API se arranca con node; el
# npm que trae la imagen base solo aportaba vulnerabilidades (cross-spawn,
# brace-expansion, tar, sigstore...) y nunca se usa.
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=deps /repo/node_modules ./node_modules
COPY --from=deps /repo/packages ./packages
COPY --from=deps /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /repo/apps/api/package.json ./apps/api/package.json
COPY --from=build /repo/apps/api/dist ./apps/api/dist
# Documentación de integraciones que la API sirve (integracion/documentacion-integracion.ts).
COPY --from=build /repo/apps/api/documentacion ./apps/api/documentacion
WORKDIR /repo/apps/api
EXPOSE 3001
# Pentest SAST-26: estado del contenedor con /api/health (sin wget ni curl en la
# imagen slim: se usa el fetch de Node). Con la base caída responde 503 «degraded».
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3001/api/health').then(r=>r.json()).then(j=>process.exit(j.status==='ok'?0:1)).catch(()=>process.exit(1))"]
# Sin privilegios de administrador dentro del contenedor (usuario node, uid
# 1000, que trae la imagen oficial). El código queda de root y solo lectura
# para este usuario; las carpetas que la API escribe (IBIS e instrumentos) son
# volúmenes que el instalador entrega al uid 1000.
USER node
CMD ["node", "dist/main"]
