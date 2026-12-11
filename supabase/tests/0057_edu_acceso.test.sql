\set ON_ERROR_STOP on

-- Destructive by design: run only in the isolated database named below.
do $guard$
begin
  if current_database() <> 'taudux_edu_acceso_0057_test' then
    raise exception 'Refusing to run outside taudux_edu_acceso_0057_test';
  end if;
end
$guard$;

do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$roles$;

-- Lo que Supabase concede por su cuenta (ver 0056): sin reproducirlo, un
-- `revoke` olvidado pasaría esta prueba y abriría las funciones en producción.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  email text
);

create function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;

create table public.perfiles (
  id uuid primary key references auth.users (id) on delete cascade,
  rol text not null default 'usuario',
  nombre text,
  apellidos text
);

-- Copias de 0001 y 0004: las migraciones las exigen.
create function public.set_actualizado_en()
returns trigger language plpgsql as $$
begin
  new.actualizado_en = now();
  return new;
end;
$$;

create function public.es_admin()
returns boolean
language sql
stable
security definer set search_path = ''
as $$
  select exists (
    select 1 from public.perfiles
    where id = auth.uid() and rol = 'admin'
  );
$$;

-- a: admin · u1: sin inscripción · u2: alumno activo de g2 · b: dado de baja
-- en g2 (con progreso) · d: futuro docente de g1 · x: usuario sin nada.
insert into auth.users (id, email) values
  ('57000000-0000-4000-8000-00000000000a', 'admin@example.com'),
  ('57000000-0000-4000-8000-000000000001', 'u1@example.com'),
  ('57000000-0000-4000-8000-000000000002', 'u2@example.com'),
  ('57000000-0000-4000-8000-0000000000bb', 'b@example.com'),
  ('57000000-0000-4000-8000-00000000000d', 'd@example.com'),
  ('57000000-0000-4000-8000-0000000000ee', 'x@example.com');
insert into public.perfiles (id, rol, nombre, apellidos) values
  ('57000000-0000-4000-8000-00000000000a', 'admin', 'Ada', 'Admin'),
  ('57000000-0000-4000-8000-000000000001', 'usuario', 'Uno', 'Pérez'),
  ('57000000-0000-4000-8000-000000000002', 'usuario', 'Dos', null),
  ('57000000-0000-4000-8000-0000000000bb', 'usuario', null, null),
  ('57000000-0000-4000-8000-00000000000d', 'usuario', 'Doce', 'Ente'),
  ('57000000-0000-4000-8000-0000000000ee', 'usuario', null, null);

-- 0056 crea buckets: lo mínimo de Supabase Storage (como en su test).
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  bucket_id text not null references storage.buckets (id),
  name text not null,
  unique (bucket_id, name)
);
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
grant select on storage.buckets to anon, authenticated, service_role;

\ir ../migrations/0055_edu_fundaciones.sql
\ir ../migrations/0056_edu_carga.sql
\ir ../migrations/0057_edu_acceso.sql

-- c1: el curso del piloto (privado, en borrador) · c2: otro curso ·
-- c3: público, con su grupo abierto · c4: archivado.
insert into public.edu_cursos (id, slug, titulo, visibilidad, estado) values
  ('57c00000-0000-4000-8000-000000000001', 'curso-uno', 'Curso uno', 'privado', 'borrador'),
  ('57c00000-0000-4000-8000-000000000002', 'curso-dos', 'Curso dos', 'privado', 'borrador'),
  ('57c00000-0000-4000-8000-000000000003', 'curso-tres', 'Curso tres', 'publico', 'publicado'),
  ('57c00000-0000-4000-8000-000000000004', 'curso-cuatro', 'Curso cuatro', 'privado', 'archivado');
insert into public.edu_grupos (id, curso_id, nombre, es_abierto, archivado) values
  ('57900000-0000-4000-8000-000000000001', '57c00000-0000-4000-8000-000000000001', 'Grupo uno', false, false),
  ('57900000-0000-4000-8000-000000000002', '57c00000-0000-4000-8000-000000000001', 'Grupo dos', false, false),
  ('57900000-0000-4000-8000-000000000009', '57c00000-0000-4000-8000-000000000001', 'Grupo archivado', false, true),
  ('57900000-0000-4000-8000-000000000021', '57c00000-0000-4000-8000-000000000002', 'Grupo de otro curso', false, false),
  ('57900000-0000-4000-8000-000000000031', '57c00000-0000-4000-8000-000000000003', 'Inscripción abierta', true, false),
  ('57900000-0000-4000-8000-000000000041', '57c00000-0000-4000-8000-000000000004', 'Grupo de un archivado', false, false);
insert into public.edu_inscripciones (id, user_id, curso_id, grupo_id, origen, estado) values
  ('57100000-0000-4000-8000-000000000002', '57000000-0000-4000-8000-000000000002',
   '57c00000-0000-4000-8000-000000000001', '57900000-0000-4000-8000-000000000002', 'manual', 'activa'),
  ('57100000-0000-4000-8000-0000000000bb', '57000000-0000-4000-8000-0000000000bb',
   '57c00000-0000-4000-8000-000000000001', '57900000-0000-4000-8000-000000000002', 'manual', 'baja');
insert into public.edu_progreso (inscripcion_id, paso_clave, completado_en) values
  ('57100000-0000-4000-8000-0000000000bb', 'introduccion/tema', now());

-- Afirma que la sentencia falla con el SQLSTATE dado y, si se pide, con ese mensaje.
create function pg_temp.falla(sentencia text, estado text, quien text, mensaje text default null)
returns void language plpgsql as $f$
begin
  begin
    execute sentencia;
  exception when others then
    if sqlstate <> estado or (mensaje is not null and sqlerrm <> mensaje) then
      raise exception '%: % falló con % (%), se esperaba % (%)', quien, sentencia, sqlstate, sqlerrm, estado, mensaje;
    end if;
    return;
  end;
  raise exception '%: % debió fallar con %', quien, sentencia, estado;
end
$f$;
grant execute on function pg_temp.falla(text, text, text, text) to anon, authenticated;

-- 1. Privilegios: anon no ejecuta nada; authenticated sí, y adentro se exige admin.
do $privilegios$
declare
  f text;
begin
  foreach f in array array[
    'public.edu_asignar_manual(uuid,text[])', 'public.edu_mover_inscripcion(uuid,uuid)',
    'public.edu_dar_baja(uuid)', 'public.edu_asignar_docente(uuid,text)',
    'public.edu_personas_grupo(uuid)'] loop
    if has_function_privilege('anon', f, 'execute') then
      raise exception 'anon no ejecuta %', f;
    end if;
    if not has_function_privilege('authenticated', f, 'execute') then
      raise exception 'authenticated ejecuta % (adentro se exige admin)', f;
    end if;
  end loop;
end
$privilegios$;

-- 2. Un usuario que no es admin no asigna, no mueve, no da de baja ni ve personas.
select set_config('request.jwt.claim.sub', '57000000-0000-4000-8000-0000000000ee', false);
set role authenticated;
select pg_temp.falla($s$select public.edu_asignar_manual('57900000-0000-4000-8000-000000000001', array['u1@example.com'])$s$, '42501', 'usuario asigna', 'solo_admin');
select pg_temp.falla($s$select public.edu_mover_inscripcion('57100000-0000-4000-8000-000000000002', '57900000-0000-4000-8000-000000000001')$s$, '42501', 'usuario mueve', 'solo_admin');
select pg_temp.falla($s$select public.edu_dar_baja('57100000-0000-4000-8000-000000000002')$s$, '42501', 'usuario da de baja', 'solo_admin');
select pg_temp.falla($s$select public.edu_asignar_docente('57900000-0000-4000-8000-000000000001', 'd@example.com')$s$, '42501', 'usuario asigna docente', 'solo_admin');
select pg_temp.falla($s$select public.edu_personas_grupo('57900000-0000-4000-8000-000000000001')$s$, '42501', 'usuario ve personas', 'solo_admin');
reset role;

-- 3. Asignación por correos (§5.2): tres listas, y un correo sin cuenta no
--    detiene a los demás. Correos normalizados y sin repetidos; los espacios
--    de en medio no se quitan («u 1@…» no es u1@…).
select set_config('request.jwt.claim.sub', '57000000-0000-4000-8000-00000000000a', false);
set role authenticated;
do $asignar$
declare
  r jsonb;
begin
  r := public.edu_asignar_manual('57900000-0000-4000-8000-000000000001', array[
    E' U1@Example.com\t', 'nadie@example.com', 'u1@example.com', 'u 1@example.com', '', null,
    'b@example.com', 'u2@example.com']);
  if r->'asignados' <> jsonb_build_array(
       jsonb_build_object('email', 'u1@example.com', 'user_id', '57000000-0000-4000-8000-000000000001', 'reactivada', false),
       jsonb_build_object('email', 'b@example.com', 'user_id', '57000000-0000-4000-8000-0000000000bb', 'reactivada', true)) then
    raise exception 'asignados: %', r->'asignados';
  end if;
  if r->'ya_inscritos' <> jsonb_build_array(
       jsonb_build_object('email', 'u2@example.com', 'grupo_id', '57900000-0000-4000-8000-000000000002', 'grupo_nombre', 'Grupo dos')) then
    raise exception 'ya inscritos: %', r->'ya_inscritos';
  end if;
  if r->'sin_cuenta' <> '["nadie@example.com", "u 1@example.com"]'::jsonb then
    raise exception 'sin cuenta: %', r->'sin_cuenta';
  end if;
end
$asignar$;
reset role;

do $filas$
begin
  -- La inscripción nueva: manual, asignada por el admin, en g1, activa.
  if not exists (select 1 from public.edu_inscripciones
                  where user_id = '57000000-0000-4000-8000-000000000001'
                    and curso_id = '57c00000-0000-4000-8000-000000000001'
                    and grupo_id = '57900000-0000-4000-8000-000000000001'
                    and origen = 'manual' and estado = 'activa' and codigo_id is null
                    and asignado_por = '57000000-0000-4000-8000-00000000000a') then
    raise exception 'u1 quedó inscrito en g1, manual, por el admin';
  end if;
  -- La baja se reactiva en el grupo elegido, en la misma fila, con su progreso.
  if not exists (select 1 from public.edu_inscripciones
                  where id = '57100000-0000-4000-8000-0000000000bb'
                    and grupo_id = '57900000-0000-4000-8000-000000000001'
                    and estado = 'activa'
                    and asignado_por = '57000000-0000-4000-8000-00000000000a') then
    raise exception 'b se reactivó en g1';
  end if;
  if (select count(*) from public.edu_progreso where inscripcion_id = '57100000-0000-4000-8000-0000000000bb') <> 1 then
    raise exception 'b conserva su progreso';
  end if;
  -- El ya inscrito no se mueve.
  if (select grupo_id from public.edu_inscripciones where id = '57100000-0000-4000-8000-000000000002')
     <> '57900000-0000-4000-8000-000000000002' then
    raise exception 'u2 sigue en g2';
  end if;
  if (select count(*) from public.edu_inscripciones) <> 3 then
    raise exception 'solo se agregó una inscripción';
  end if;
end
$filas$;

-- 4. Grupos y cursos donde no se asigna, y el tope de correos.
select set_config('request.jwt.claim.sub', '57000000-0000-4000-8000-00000000000a', false);
set role authenticated;
select pg_temp.falla($s$select public.edu_asignar_manual('57900000-0000-4000-8000-0000000000ff', array['x@example.com'])$s$, 'P0001', 'grupo inexistente', 'grupo_no_existe');
select pg_temp.falla($s$select public.edu_asignar_manual('57900000-0000-4000-8000-000000000009', array['x@example.com'])$s$, 'P0001', 'grupo archivado', 'grupo_archivado');
select pg_temp.falla($s$select public.edu_asignar_manual('57900000-0000-4000-8000-000000000041', array['x@example.com'])$s$, 'P0001', 'curso archivado', 'curso_archivado');
select pg_temp.falla($s$select public.edu_asignar_manual('57900000-0000-4000-8000-000000000031', array['x@example.com'])$s$, 'P0001', 'asignar en grupo abierto', 'grupo_abierto');
select pg_temp.falla($s$select public.edu_asignar_manual('57900000-0000-4000-8000-000000000001', array_fill('x@example.com'::text, array[501]))$s$, 'P0001', 'más de 500 correos', 'demasiados_correos');
do $vacia$
begin
  if public.edu_asignar_manual('57900000-0000-4000-8000-000000000001', array[]::text[])
     <> '{"asignados": [], "ya_inscritos": [], "sin_cuenta": []}'::jsonb then
    raise exception 'una lista vacía devuelve tres listas vacías';
  end if;
end
$vacia$;
reset role;

-- 5. Mover: solo a un grupo vigente del mismo curso.
select set_config('request.jwt.claim.sub', '57000000-0000-4000-8000-00000000000a', false);
set role authenticated;
select public.edu_mover_inscripcion('57100000-0000-4000-8000-000000000002', '57900000-0000-4000-8000-000000000001');
select pg_temp.falla($s$select public.edu_mover_inscripcion('57100000-0000-4000-8000-000000000002', '57900000-0000-4000-8000-000000000021')$s$, 'P0001', 'mover a otro curso', 'grupo_de_otro_curso');
select pg_temp.falla($s$select public.edu_mover_inscripcion('57100000-0000-4000-8000-000000000002', '57900000-0000-4000-8000-000000000009')$s$, 'P0001', 'mover a archivado', 'grupo_archivado');
select pg_temp.falla($s$select public.edu_mover_inscripcion('57100000-0000-4000-8000-000000000002', '57900000-0000-4000-8000-000000000031')$s$, 'P0001', 'mover al grupo abierto', 'grupo_abierto');
select pg_temp.falla($s$select public.edu_mover_inscripcion('57100000-0000-4000-8000-0000000000ff', '57900000-0000-4000-8000-000000000001')$s$, 'P0001', 'mover inexistente', 'inscripcion_no_existe');
reset role;
do $movida$
begin
  if (select grupo_id from public.edu_inscripciones where id = '57100000-0000-4000-8000-000000000002')
     <> '57900000-0000-4000-8000-000000000001' then
    raise exception 'u2 se movió a g1';
  end if;
end
$movida$;

-- 6. Baja: conserva el progreso y quita el acceso al contenido.
select set_config('request.jwt.claim.sub', '57000000-0000-4000-8000-0000000000bb', false);
set role authenticated;
do $antes$
begin
  if not public.edu_es_alumno('57c00000-0000-4000-8000-000000000001') then
    raise exception 'b es alumno antes de la baja';
  end if;
end
$antes$;
reset role;
select set_config('request.jwt.claim.sub', '57000000-0000-4000-8000-00000000000a', false);
set role authenticated;
select public.edu_dar_baja('57100000-0000-4000-8000-0000000000bb');
select public.edu_dar_baja('57100000-0000-4000-8000-0000000000bb');  -- dos veces no falla
select pg_temp.falla($s$select public.edu_dar_baja('57100000-0000-4000-8000-0000000000ff')$s$, 'P0001', 'baja inexistente', 'inscripcion_no_existe');
reset role;
select set_config('request.jwt.claim.sub', '57000000-0000-4000-8000-0000000000bb', false);
set role authenticated;
do $despues$
begin
  if public.edu_es_alumno('57c00000-0000-4000-8000-000000000001') then
    raise exception 'b ya no es alumno tras la baja';
  end if;
  -- Su inscripción la sigue viendo (Mis cursos sabe que está de baja).
  if (select estado from public.edu_inscripciones where id = '57100000-0000-4000-8000-0000000000bb') <> 'baja' then
    raise exception 'b ve su inscripción de baja';
  end if;
end
$despues$;
reset role;
do $progreso$
begin
  if (select count(*) from public.edu_progreso where inscripcion_id = '57100000-0000-4000-8000-0000000000bb') <> 1 then
    raise exception 'la baja conserva el progreso';
  end if;
end
$progreso$;

-- 7. Docentes por correo; en el grupo abierto no hay docente.
select set_config('request.jwt.claim.sub', '57000000-0000-4000-8000-00000000000a', false);
set role authenticated;
do $docentes$
declare
  r jsonb;
begin
  r := public.edu_asignar_docente('57900000-0000-4000-8000-000000000001', ' D@Example.com ');
  if r <> '{"resultado": "asignado", "user_id": "57000000-0000-4000-8000-00000000000d"}'::jsonb then
    raise exception 'docente asignado: %', r;
  end if;
  r := public.edu_asignar_docente('57900000-0000-4000-8000-000000000001', 'd@example.com');
  if r->>'resultado' <> 'ya_asignado' then
    raise exception 'docente repetido: %', r;
  end if;
  r := public.edu_asignar_docente('57900000-0000-4000-8000-000000000001', 'nadie@example.com');
  if r <> '{"resultado": "sin_cuenta"}'::jsonb then
    raise exception 'docente sin cuenta: %', r;
  end if;
end
$docentes$;
select pg_temp.falla($s$select public.edu_asignar_docente('57900000-0000-4000-8000-000000000031', 'd@example.com')$s$, 'P0001', 'docente en grupo abierto', 'grupo_abierto');
select pg_temp.falla($s$select public.edu_asignar_docente('57900000-0000-4000-8000-000000000009', 'd@example.com')$s$, 'P0001', 'docente en grupo archivado', 'grupo_archivado');
reset role;

-- 8. El docente ve solo las inscripciones de sus grupos y no administra.
select set_config('request.jwt.claim.sub', '57000000-0000-4000-8000-00000000000d', false);
set role authenticated;
do $docente_ve$
begin
  if (select count(*) from public.edu_inscripciones) <> 3 then
    raise exception 'el docente de g1 ve las 3 inscripciones de g1';
  end if;
  if exists (select 1 from public.edu_grupos where id <> '57900000-0000-4000-8000-000000000001') then
    raise exception 'el docente solo ve su grupo';
  end if;
end
$docente_ve$;
select pg_temp.falla($s$select public.edu_asignar_manual('57900000-0000-4000-8000-000000000001', array['x@example.com'])$s$, '42501', 'docente asigna', 'solo_admin');
select pg_temp.falla($s$select public.edu_personas_grupo('57900000-0000-4000-8000-000000000001')$s$, '42501', 'docente ve personas', 'solo_admin');
reset role;

-- 9. Personas del grupo para la pantalla del admin: correo, nombre y estado.
select set_config('request.jwt.claim.sub', '57000000-0000-4000-8000-00000000000a', false);
set role authenticated;
do $personas$
declare
  r jsonb;
begin
  r := public.edu_personas_grupo('57900000-0000-4000-8000-000000000001');
  if (select jsonb_agg(a->>'email') from jsonb_array_elements(r->'alumnos') a)
     <> '["b@example.com", "u1@example.com", "u2@example.com"]'::jsonb then
    raise exception 'alumnos por correo: %', r->'alumnos';
  end if;
  if not (r->'alumnos' @> jsonb_build_array(jsonb_build_object(
            'inscripcion_id', '57100000-0000-4000-8000-0000000000bb', 'email', 'b@example.com',
            'nombre', null, 'estado', 'baja', 'origen', 'manual'))) then
    raise exception 'alumno de baja: %', r->'alumnos';
  end if;
  if not (r->'alumnos' @> jsonb_build_array(jsonb_build_object('email', 'u1@example.com', 'nombre', 'Uno Pérez', 'estado', 'activa'))) then
    raise exception 'alumno con nombre: %', r->'alumnos';
  end if;
  if r->'docentes' <> jsonb_build_array(jsonb_build_object(
       'user_id', '57000000-0000-4000-8000-00000000000d', 'email', 'd@example.com', 'nombre', 'Doce Ente')) then
    raise exception 'docentes: %', r->'docentes';
  end if;
end
$personas$;
select pg_temp.falla($s$select public.edu_personas_grupo('57900000-0000-4000-8000-0000000000ff')$s$, 'P0001', 'personas de grupo inexistente', 'grupo_no_existe');
reset role;

\echo 'OK 0057_edu_acceso'
