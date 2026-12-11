\set ON_ERROR_STOP on

-- Destructive by design: run only in the isolated database named below.
do $guard$
begin
  if current_database() <> 'taudux_edu_carga_0056_test' then
    raise exception 'Refusing to run outside taudux_edu_carga_0056_test';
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

-- Lo que Supabase concede por su cuenta: TODO a anon/authenticated en tablas y
-- funciones nuevas de public. Sin reproducirlo, un `revoke` olvidado en la
-- migración pasaría esta prueba y abriría las tablas en producción.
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
  rol text not null default 'usuario'
);

-- Copias de 0001 y 0004: la migración las exige.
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

-- a: admin · u1: alumno de g1 · u2: alumno de g2 · d: docente de g1 ·
-- x: usuario sin nada · b: alumno dado de baja en g1.
insert into auth.users (id, email) values
  ('56000000-0000-4000-8000-00000000000a', 'admin@example.com'),
  ('56000000-0000-4000-8000-000000000001', 'u1@example.com'),
  ('56000000-0000-4000-8000-000000000002', 'u2@example.com'),
  ('56000000-0000-4000-8000-00000000000d', 'd@example.com'),
  ('56000000-0000-4000-8000-0000000000ee', 'x@example.com'),
  ('56000000-0000-4000-8000-0000000000bb', 'b@example.com');
insert into public.perfiles (id, rol) values
  ('56000000-0000-4000-8000-00000000000a', 'admin'),
  ('56000000-0000-4000-8000-000000000001', 'usuario'),
  ('56000000-0000-4000-8000-000000000002', 'usuario'),
  ('56000000-0000-4000-8000-00000000000d', 'usuario'),
  ('56000000-0000-4000-8000-0000000000ee', 'usuario'),
  ('56000000-0000-4000-8000-0000000000bb', 'usuario');


-- Lo mínimo de Supabase Storage (como 0048).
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

insert into public.edu_areas (id, slug, nombre) values
  ('56a00000-0000-4000-8000-000000000001', 'ciencia-de-datos', 'Ciencia de datos');

-- Un paquete normalizado mínimo (la forma de tests/educacion/fixtures/valido.json).
create function pg_temp.paquete(p_titulo text, p_tema text) returns jsonb language sql as $f$
  select jsonb_build_object(
    'formato', 1,
    'curso', jsonb_build_object(
      'slug', 'curso-de-prueba', 'titulo', p_titulo, 'descripcion', 'Descripción',
      'version', '1.0.0', 'notas_cambios', 'Primera', 'duracion_horas', 2,
      'nivel', 'principiante', 'area', 'ciencia-de-datos', 'portada', 'sha256/abc.png',
      'runtime', 'python', 'python', jsonb_build_object('paquetes', jsonb_build_array('numpy')),
      'predeterminados', jsonb_build_object('intentos_para_solucion', 3, 'tiempo_limite_ms', 5000)),
    'bloques', jsonb_build_array(jsonb_build_object(
      'clave', 'introduccion', 'orden', 1, 'titulo', 'Introducción', 'descripcion', null,
      'pasos', jsonb_build_array(
        jsonb_build_object('clave', p_tema, 'orden', 1, 'tipo', 'teoria', 'runtime', 'python',
          'titulo', 'Tema', 'minutos', 5, 'opcional', false, 'contenido_md', 'Texto',
          'intentos_para_solucion', 3, 'tiempo_limite_ms', 5000, 'codigo_inicial', null,
          'modo_test', null, 'nivel', null, 'stdin_permitido', false, 'pistas', '[]'::jsonb,
          'solucion', null, 'tests', '[]'::jsonb),
        jsonb_build_object('clave', 'suma', 'orden', 2, 'tipo', 'ejercicio', 'runtime', 'python',
          'titulo', 'Suma', 'minutos', null, 'opcional', true, 'contenido_md', 'Suma a y b',
          'intentos_para_solucion', 2, 'tiempo_limite_ms', 3000, 'codigo_inicial', '# aquí',
          'modo_test', 'salida', 'nivel', 'basico', 'stdin_permitido', false,
          'pistas', jsonb_build_array('Usa +', 'Usa print'),
          'solucion', jsonb_build_object('codigo', 'print(a + b)', 'explicacion_md', 'Se suman.'),
          'tests', jsonb_build_array(
            jsonb_build_object('orden', 1, 'nombre', 't1', 'visible', true,
              'definicion', jsonb_build_object('salida', '7', 'comparar', 'normalizada', 'preparacion', 'a = 3\nb = 4')),
            jsonb_build_object('orden', 2, 'nombre', 't2', 'visible', false,
              'definicion', jsonb_build_object('salida', '0', 'comparar', 'normalizada', 'preparacion', 'a = 0\nb = 0'))))))),
    'imagenes', jsonb_build_object('portada.png', 'sha256/abc.png'));
$f$;

-- Afirma que la sentencia falla con el SQLSTATE dado.
create function pg_temp.falla(sentencia text, estado text, quien text) returns void language plpgsql as $f$
begin
  begin
    execute sentencia;
  exception when others then
    if sqlstate <> estado then
      raise exception '%: % falló con % (%), se esperaba %', quien, sentencia, sqlstate, sqlerrm, estado;
    end if;
    return;
  end;
  raise exception '%: % debió fallar con %', quien, sentencia, estado;
end
$f$;

-- 1. Buckets: paquetes privado de 20 MB; contenido público de 2 MB, sin SVG.
do $buckets$
begin
  if not exists (select 1 from storage.buckets
                  where id = 'edu-paquetes' and not public and file_size_limit = 20971520
                    and allowed_mime_types @> array['application/zip', 'application/x-zip-compressed']) then
    raise exception 'edu-paquetes: privado, 20 MB, zip';
  end if;
  if not exists (select 1 from storage.buckets
                  where id = 'edu-contenido' and public and file_size_limit = 2097152
                    and allowed_mime_types @> array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
                    and not (allowed_mime_types @> array['image/svg+xml'])) then
    raise exception 'edu-contenido: público, 2 MB, imágenes sin SVG';
  end if;
end
$buckets$;

-- 2. Privilegios: insertar es solo de service_role; lo demás lo ejecuta
--    authenticated pero adentro exige ser admin.
do $privilegios$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.edu_insertar_version(jsonb,text,text,uuid)', 'execute') then
      raise exception '% no debe poder insertar versiones', r;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.edu_insertar_version(jsonb,text,text,uuid)', 'execute') then
    raise exception 'service_role inserta versiones';
  end if;
  foreach r in array array[
    'public.edu_guardar_verificacion(uuid,jsonb)', 'public.edu_publicar_version(uuid)',
    'public.edu_retirar_version(uuid)', 'public.edu_version_privada(uuid)'] loop
    if has_function_privilege('anon', r, 'execute') then
      raise exception 'anon no ejecuta %', r;
    end if;
    if not has_function_privilege('authenticated', r, 'execute') then
      raise exception 'authenticated ejecuta % (adentro se exige admin)', r;
    end if;
  end loop;
end
$privilegios$;

-- 3. Storage: el admin sube paquetes con la ruta esperada; nadie más.
select set_config('request.jwt.claim.sub', '56000000-0000-4000-8000-00000000000a', false);
set role authenticated;
insert into storage.objects (bucket_id, name) values ('edu-paquetes', 'cargas/56000000-0000-4000-8000-0000000000f1.zip');
select pg_temp.falla($s$insert into storage.objects (bucket_id, name) values ('edu-paquetes', 'otra/cosa.zip')$s$, '42501', 'admin con ruta inválida');
select pg_temp.falla($s$insert into storage.objects (bucket_id, name) values ('edu-contenido', 'sha256/x.png')$s$, '42501', 'admin en edu-contenido');
do $admin_ve$
begin
  if (select count(*) from storage.objects where bucket_id = 'edu-paquetes') <> 1 then
    raise exception 'el admin ve los paquetes';
  end if;
end
$admin_ve$;
reset role;

select set_config('request.jwt.claim.sub', '56000000-0000-4000-8000-000000000001', false);
set role authenticated;
select pg_temp.falla($s$insert into storage.objects (bucket_id, name) values ('edu-paquetes', 'cargas/56000000-0000-4000-8000-0000000000f2.zip')$s$, '42501', 'usuario sube paquete');
do $usuario_no_ve$
declare
  n bigint;
begin
  if exists (select 1 from storage.objects where bucket_id = 'edu-paquetes') then
    raise exception 'un usuario no ve los paquetes';
  end if;
  delete from storage.objects where bucket_id = 'edu-paquetes';
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'un usuario no borra paquetes';
  end if;
end
$usuario_no_ve$;
-- Y no llama a las funciones de admin.
select pg_temp.falla($s$select public.edu_version_privada('56e00000-0000-4000-8000-000000000001')$s$, '42501', 'usuario lee soluciones');
reset role;

-- 4. Insertar (service_role, como la Edge Function).
set role service_role;
do $insertar$
declare
  r jsonb;
  c uuid;
begin
  r := public.edu_insertar_version(pg_temp.paquete('Curso de prueba', 'tema-uno'), 'hash-1', 'cargas/1.zip', '56000000-0000-4000-8000-00000000000a');
  c := (r->>'curso_id')::uuid;
  if (r->>'numero')::int <> 1 or (r->>'curso_nuevo')::boolean is not true then
    raise exception 'primera versión: numero 1 y curso nuevo: %', r;
  end if;
  if not exists (select 1 from public.edu_cursos where id = c and slug = 'curso-de-prueba'
                    and titulo = 'Curso de prueba' and estado = 'borrador' and visibilidad = 'privado'
                    and version_vigente_id is null and creado_por = '56000000-0000-4000-8000-00000000000a') then
    raise exception 'un slug nuevo crea el curso en borrador y privado';
  end if;
  if not exists (select 1 from public.edu_versiones where id = (r->>'version_id')::uuid and estado = 'cargada'
                    and hash_paquete = 'hash-1' and ruta_paquete = 'cargas/1.zip' and formato = 1
                    and version_contenido = '1.0.0' and notas_cambios = 'Primera'
                    and datos_curso->>'titulo' = 'Curso de prueba') then
    raise exception 'la versión queda cargada con sus datos';
  end if;
  if (select count(*) from public.edu_bloques where version_id = (r->>'version_id')::uuid) <> 1
     or (select count(*) from public.edu_pasos where version_id = (r->>'version_id')::uuid) <> 2
     or (select count(*) from public.edu_tests t join public.edu_pasos p on p.id = t.paso_id where p.version_id = (r->>'version_id')::uuid) <> 2
     or (select count(*) from public.edu_pistas t join public.edu_pasos p on p.id = t.paso_id where p.version_id = (r->>'version_id')::uuid) <> 2
     or (select count(*) from public.edu_soluciones t join public.edu_pasos p on p.id = t.paso_id where p.version_id = (r->>'version_id')::uuid) <> 1 then
    raise exception 'se insertan bloques, pasos, tests, pistas y soluciones';
  end if;
  if not exists (select 1 from public.edu_pasos where version_id = (r->>'version_id')::uuid and clave = 'suma'
                    and opcional and nivel = 'basico' and intentos_para_solucion = 2 and tiempo_limite_ms = 3000
                    and codigo_inicial = '# aquí' and modo_test = 'salida' and orden = 2) then
    raise exception 'el ejercicio conserva sus campos';
  end if;
  if (select string_agg(p.contenido_md, '|' order by p.orden) from public.edu_pistas p join public.edu_pasos s on s.id = p.paso_id
       where s.version_id = (r->>'version_id')::uuid) <> 'Usa +|Usa print' then
    raise exception 'las pistas conservan su orden';
  end if;

  r := public.edu_insertar_version(pg_temp.paquete('Curso de prueba 2', 'tema-dos'), 'hash-2', 'cargas/2.zip', '56000000-0000-4000-8000-00000000000a');
  if (r->>'numero')::int <> 2 or (r->>'curso_nuevo')::boolean or (r->>'curso_id')::uuid <> c then
    raise exception 'segunda versión del mismo slug: numero 2, mismo curso: %', r;
  end if;
  if (select titulo from public.edu_cursos where id = c) <> 'Curso de prueba' then
    raise exception 'cargar no cambia el curso (eso lo hace publicar)';
  end if;
end
$insertar$;
select pg_temp.falla($s$select public.edu_insertar_version(pg_temp.paquete('X', 'x'), 'hash-1', 'cargas/3.zip', null)$s$, '23505', 'paquete repetido');
select pg_temp.falla($s$select public.edu_insertar_version(jsonb_set(pg_temp.paquete('X', 'x'), '{formato}', '2'), 'hash-9', 'cargas/9.zip', null)$s$, '23514', 'formato desconocido');
reset role;

-- 5. Admin: lee pistas y soluciones de una versión; verifica, publica y retira.
select set_config('request.jwt.claim.sub', '56000000-0000-4000-8000-00000000000a', false);
set role authenticated;
do $admin$
declare
  v1 uuid := (select id from public.edu_versiones where numero = 1);
  v2 uuid := (select id from public.edu_versiones where numero = 2);
  c uuid := (select id from public.edu_cursos where slug = 'curso-de-prueba');
  privada jsonb;
begin
  privada := public.edu_version_privada(v1);
  if privada->'soluciones'->'suma'->>'codigo' <> 'print(a + b)'
     or privada->'soluciones'->'suma'->>'explicacion_md' <> 'Se suman.'
     or privada->'pistas'->'suma' <> '["Usa +", "Usa print"]'::jsonb then
    raise exception 'la versión privada trae soluciones y pistas por clave: %', privada;
  end if;

  perform pg_temp.falla(format('select public.edu_publicar_version(%L)', v1), 'P0001', 'publicar sin verificar');
  perform pg_temp.falla(format($s$select public.edu_guardar_verificacion(%L, '{"tests_total": 2}')$s$, v1), '23514', 'verificación sin aprobada');
  perform public.edu_guardar_verificacion(v1, '{"aprobada": false, "tests_total": 2, "tests_pasados": 1}');
  perform pg_temp.falla(format('select public.edu_publicar_version(%L)', v1), 'P0001', 'publicar con verificación fallida');
  perform public.edu_guardar_verificacion(v1, '{"aprobada": true, "tests_total": 2, "tests_pasados": 2}');
  if (select verificacion->>'verificado_por' from public.edu_versiones where id = v1) <> '56000000-0000-4000-8000-00000000000a'
     or (select verificacion->>'verificado_en' from public.edu_versiones where id = v1) is null then
    raise exception 'la verificación guarda quién y cuándo';
  end if;
  perform public.edu_publicar_version(v1);
  if not exists (select 1 from public.edu_cursos where id = c and version_vigente_id = v1 and estado = 'publicado'
                    and titulo = 'Curso de prueba' and descripcion = 'Descripción' and portada_url = 'sha256/abc.png'
                    and duracion_horas = 2 and nivel = 'principiante' and area_id = '56a00000-0000-4000-8000-000000000001'
                    and visibilidad = 'privado') then
    raise exception 'publicar fija la vigente, copia los datos y deja la visibilidad';
  end if;
  if not exists (select 1 from public.edu_versiones where id = v1 and estado = 'publicada' and publicada_en is not null) then
    raise exception 'la versión queda publicada';
  end if;
  perform pg_temp.falla(format($s$select public.edu_guardar_verificacion(%L, '{"aprobada": true}')$s$, v1), 'P0001', 'verificar una publicada');
  perform pg_temp.falla(format('select public.edu_publicar_version(%L)', v1), 'P0001', 'publicar dos veces');

  perform public.edu_guardar_verificacion(v2, '{"aprobada": true}');
  perform public.edu_publicar_version(v2);
  if (select version_vigente_id from public.edu_cursos where id = c) <> v2
     or (select titulo from public.edu_cursos where id = c) <> 'Curso de prueba 2'
     or (select estado from public.edu_versiones where id = v1) <> 'publicada' then
    raise exception 'publicar v2 la vuelve vigente; v1 sigue publicada';
  end if;

  perform public.edu_retirar_version(v2);
  if (select version_vigente_id from public.edu_cursos where id = c) <> v1
     or (select titulo from public.edu_cursos where id = c) <> 'Curso de prueba'
     or (select estado from public.edu_versiones where id = v2) <> 'retirada' then
    raise exception 'retirar la vigente vuelve a la anterior publicada y a sus datos';
  end if;
  perform pg_temp.falla(format('select public.edu_retirar_version(%L)', v2), 'P0001', 'retirar dos veces');
  perform public.edu_retirar_version(v1);
  if (select version_vigente_id from public.edu_cursos where id = c) is not null
     or (select estado from public.edu_cursos where id = c) <> 'borrador' then
    raise exception 'sin versiones publicadas, el curso vuelve a borrador';
  end if;
end
$admin$;

-- Retirar la última publicada de un curso archivado no lo desarchiva: el estado
-- lo decide el admin; solo un curso `publicado` vuelve a `borrador`.
do $archivado$
declare
  c uuid := (select id from public.edu_cursos where slug = 'curso-de-prueba');
  v3 uuid;
begin
  reset role;
  v3 := (public.edu_insertar_version(pg_temp.paquete('Tres', 'tema-tres'), 'hash-3', 'cargas/3.zip', null)->>'version_id')::uuid;
  set role authenticated;
  perform public.edu_guardar_verificacion(v3, '{"aprobada": true}');
  perform public.edu_publicar_version(v3);
  update public.edu_cursos set estado = 'archivado' where id = c;
  perform public.edu_retirar_version(v3);
  if (select estado from public.edu_cursos where id = c) <> 'archivado'
     or (select version_vigente_id from public.edu_cursos where id = c) is not null then
    raise exception 'retirar la última de un curso archivado vacía la vigente y lo deja archivado';
  end if;
end
$archivado$;
reset role;

-- 6. Un usuario que no es admin no verifica, ni publica, ni retira.
select set_config('request.jwt.claim.sub', '56000000-0000-4000-8000-000000000001', false);
set role authenticated;
do $no_admin$
declare
  v uuid := '56e00000-0000-4000-8000-000000000099';
begin
  perform pg_temp.falla(format($s$select public.edu_guardar_verificacion(%L, '{"aprobada": true}')$s$, v), '42501', 'usuario verifica');
  perform pg_temp.falla(format('select public.edu_publicar_version(%L)', v), '42501', 'usuario publica');
  perform pg_temp.falla(format('select public.edu_retirar_version(%L)', v), '42501', 'usuario retira');
end
$no_admin$;
reset role;

-- 7. Resumen de la vigente para comparar una carga nueva (solo service_role):
--    sus pasos con cuántos alumnos tienen progreso en cada clave, y si el hash
--    ya se cargó.
do $resumen_privilegios$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.edu_resumen_vigente(text,text)', 'execute') then
      raise exception '% no debe leer el resumen de la vigente', r;
    end if;
  end loop;
end
$resumen_privilegios$;

update public.edu_cursos set estado = 'publicado' where slug = 'curso-de-prueba';
create temp table v4 as
select (public.edu_insertar_version(pg_temp.paquete('Cuatro', 'tema-cuatro'), 'hash-4', 'cargas/4.zip', null)->>'version_id')::uuid as id;
grant select on v4 to authenticated;
select set_config('request.jwt.claim.sub', '56000000-0000-4000-8000-00000000000a', false);
set role authenticated;
select public.edu_guardar_verificacion(id, '{"aprobada": true}'), public.edu_publicar_version(id) from v4;
reset role;
insert into public.edu_grupos (id, curso_id, nombre)
select '56c00000-0000-4000-8000-000000000001', id, 'Grupo' from public.edu_cursos where slug = 'curso-de-prueba';
insert into public.edu_inscripciones (id, user_id, curso_id, grupo_id, origen)
select x.id, x.u, c.id, '56c00000-0000-4000-8000-000000000001', 'manual'
  from public.edu_cursos c,
       (values ('56d00000-0000-4000-8000-000000000001'::uuid, '56000000-0000-4000-8000-000000000001'::uuid),
               ('56d00000-0000-4000-8000-000000000002'::uuid, '56000000-0000-4000-8000-000000000002'::uuid)) as x (id, u)
 where c.slug = 'curso-de-prueba';
insert into public.edu_progreso (inscripcion_id, paso_clave) values
  ('56d00000-0000-4000-8000-000000000001', 'suma'),
  ('56d00000-0000-4000-8000-000000000001', 'tema-cuatro'),
  ('56d00000-0000-4000-8000-000000000002', 'tema-cuatro'),
  -- Progreso en una clave que ya no está en la vigente: no aparece.
  ('56d00000-0000-4000-8000-000000000002', 'tema-uno');

set role service_role;
do $resumen$
declare
  r jsonb;
begin
  r := public.edu_resumen_vigente('curso-de-prueba', 'hash-4');
  if r <> jsonb_build_object(
       'hash_repetido', true,
       'version_vigente', jsonb_build_object('numero', 4, 'version', '1.0.0'),
       'pasos', jsonb_build_array(
         jsonb_build_object('clave', 'tema-cuatro', 'tipo', 'teoria', 'alumnos', 2),
         jsonb_build_object('clave', 'suma', 'tipo', 'ejercicio', 'alumnos', 1))) then
    raise exception 'resumen de la vigente: %', r;
  end if;
  r := public.edu_resumen_vigente('curso-de-prueba', 'otro-hash');
  if (r->>'hash_repetido')::boolean then
    raise exception 'un hash nuevo no está repetido';
  end if;
  r := public.edu_resumen_vigente('no-existe', 'otro-hash');
  if r <> '{"hash_repetido": false, "version_vigente": null, "pasos": []}'::jsonb then
    raise exception 'un curso nuevo no tiene vigente: %', r;
  end if;
end
$resumen$;
reset role;

\echo 'OK 0056_edu_carga'
