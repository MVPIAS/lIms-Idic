-- =============================================================================
-- LIMS IDIC · Rol de la aplicación sin privilegios de administración
-- Pentest INF-81/85 (09-12-2026)
-- =============================================================================
-- La API se conectaba con el usuario dueño de la base (POSTGRES_USER), que es
-- SUPERUSER, CREATEROLE y CREATEDB: una inyección SQL en la API equivalía a
-- control total del servidor de base de datos (leer ficheros del contenedor,
-- crear roles, borrar bases).
--
-- Desde ahora:
--   · POSTGRES_USER (dueño) aplica el esquema, los align_*.sql, los respaldos y
--     el mantenimiento. La API NO lo usa.
--   · lims_app: rol de la API. Solo DML (SELECT/INSERT/UPDATE/DELETE) sobre las
--     tablas del esquema public, uso de secuencias y ejecución de funciones.
--     Sin SUPERUSER, CREATEROLE, CREATEDB, REPLICATION ni BYPASSRLS, y sin
--     permiso para crear objetos.
--
-- Este fichero crea el rol SIN poder ingresar (NOLOGIN) y le da los permisos.
-- La contraseña (LIMS_APP_PASSWORD del .env) y el LOGIN los pone el instalador
-- (deploy/onpremise/instalar-onpremise.sh), nunca este SQL.
--
-- ALTER DEFAULT PRIVILEGES: las tablas, secuencias y funciones que cree DESPUÉS
-- el dueño (los align_*.sql de versiones futuras) quedan con los mismos
-- permisos para lims_app sin tener que tocar este fichero.
--
-- Idempotente: se puede reaplicar.
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lims_app') THEN
    CREATE ROLE lims_app NOLOGIN;
  END IF;
END $$;

-- Aunque alguien lo hubiera creado a mano con más privilegios, se le retiran.
ALTER ROLE lims_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE lims_app CONNECTION LIMIT 100;

DO $$
BEGIN
  EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO lims_app', current_database());
END $$;

-- Nadie salvo el dueño crea objetos en public (PostgreSQL 15+ ya lo trae así;
-- se deja explícito por si la base viene de una versión anterior).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

GRANT USAGE ON SCHEMA public TO lims_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lims_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO lims_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO lims_app;

-- Objetos futuros creados por el rol que aplica este SQL (el dueño).
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lims_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO lims_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO lims_app;
