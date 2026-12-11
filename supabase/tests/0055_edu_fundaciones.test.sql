\set ON_ERROR_STOP on

-- Destructive by design: run only in the isolated database named below.
do $guard$
begin
  if current_database() <> 'taudux_edu_fundaciones_0055_test' then
    raise exception 'Refusing to run outside taudux_edu_fundaciones_0055_test';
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
  ('55000000-0000-4000-8000-00000000000a', 'admin@example.com'),
  ('55000000-0000-4000-8000-000000000001', 'u1@example.com'),
  ('55000000-0000-4000-8000-000000000002', 'u2@example.com'),
  ('55000000-0000-4000-8000-00000000000d', 'd@example.com'),
  ('55000000-0000-4000-8000-0000000000ee', 'x@example.com'),
  ('55000000-0000-4000-8000-0000000000bb', 'b@example.com');
insert into public.perfiles (id, rol) values
  ('55000000-0000-4000-8000-00000000000a', 'admin'),
  ('55000000-0000-4000-8000-000000000001', 'usuario'),
  ('55000000-0000-4000-8000-000000000002', 'usuario'),
  ('55000000-0000-4000-8000-00000000000d', 'usuario'),
  ('55000000-0000-4000-8000-0000000000ee', 'usuario'),
  ('55000000-0000-4000-8000-0000000000bb', 'usuario');

\ir ../migrations/0055_edu_fundaciones.sql

-- Datos de prueba, como postgres (sin RLS).
-- c1: privado y publicado (el del piloto) · c2: público y publicado ·
-- c3: público en borrador (nadie fuera del admin lo ve).
insert into public.edu_areas (id, slug, nombre) values
  ('55a00000-0000-4000-8000-000000000001', 'ciencia-de-datos', 'Ciencia de datos');

insert into public.edu_cursos (id, slug, titulo, area_id, visibilidad, estado, creado_por) values
  ('55c00000-0000-4000-8000-000000000001', 'python-desde-cero', 'Python', '55a00000-0000-4000-8000-000000000001', 'privado', 'publicado', '55000000-0000-4000-8000-00000000000a'),
  ('55c00000-0000-4000-8000-000000000002', 'curso-publico', 'Público', null, 'publico', 'publicado', '55000000-0000-4000-8000-00000000000a'),
  ('55c00000-0000-4000-8000-000000000003', 'curso-borrador', 'Borrador', null, 'publico', 'borrador', '55000000-0000-4000-8000-00000000000a');

insert into public.edu_versiones (id, curso_id, numero, version_contenido, formato, hash_paquete, ruta_paquete, estado, cargada_por) values
  ('55e00000-0000-4000-8000-000000000001', '55c00000-0000-4000-8000-000000000001', 1, '1.0.0', 1, 'h1', 'p/1.zip', 'publicada', '55000000-0000-4000-8000-00000000000a'),
  ('55e00000-0000-4000-8000-000000000002', '55c00000-0000-4000-8000-000000000002', 1, '1.0.0', 1, 'h2', 'p/2.zip', 'publicada', '55000000-0000-4000-8000-00000000000a');
update public.edu_cursos set version_vigente_id = '55e00000-0000-4000-8000-000000000001' where id = '55c00000-0000-4000-8000-000000000001';
update public.edu_cursos set version_vigente_id = '55e00000-0000-4000-8000-000000000002' where id = '55c00000-0000-4000-8000-000000000002';

insert into public.edu_bloques (id, version_id, clave, orden, titulo) values
  ('55b00000-0000-4000-8000-000000000001', '55e00000-0000-4000-8000-000000000001', 'variables', 1, 'Variables'),
  ('55b00000-0000-4000-8000-000000000002', '55e00000-0000-4000-8000-000000000002', 'intro', 1, 'Intro');

insert into public.edu_pasos (id, version_id, bloque_id, clave, orden, tipo, runtime, titulo, contenido_md, codigo_inicial, modo_test, nivel, intentos_para_solucion, tiempo_limite_ms) values
  ('55d00000-0000-4000-8000-000000000001', '55e00000-0000-4000-8000-000000000001', '55b00000-0000-4000-8000-000000000001', 'suma', 1, 'ejercicio', 'python', 'Suma', 'Suma dos números', 'def suma(a, b):\n    pass', 'salida', 'basico', 3, 5000),
  ('55d00000-0000-4000-8000-000000000002', '55e00000-0000-4000-8000-000000000002', '55b00000-0000-4000-8000-000000000002', 'hola', 1, 'ejercicio', 'python', 'Hola', 'Imprime hola', 'print()', 'salida', 'basico', 3, 5000);

insert into public.edu_tests (paso_id, orden, nombre, visible, definicion) values
  ('55d00000-0000-4000-8000-000000000001', 1, 'visible', true, '{"llamada": "print(suma(1, 2))", "salida": "3"}'),
  ('55d00000-0000-4000-8000-000000000001', 2, 'oculto', false, '{"llamada": "print(suma(2, 2))", "salida": "4"}'),
  ('55d00000-0000-4000-8000-000000000002', 1, 'visible', true, '{"llamada": "", "salida": "hola"}');

-- v3: versión 2 de c1, cargada y sin publicar (la vista previa del admin).
insert into public.edu_versiones (id, curso_id, numero, version_contenido, formato, hash_paquete, ruta_paquete, estado, cargada_por) values
  ('55e00000-0000-4000-8000-000000000003', '55c00000-0000-4000-8000-000000000001', 2, '1.1.0', 1, 'h3', 'p/3.zip', 'cargada', '55000000-0000-4000-8000-00000000000a');
insert into public.edu_bloques (id, version_id, clave, orden, titulo) values
  ('55b00000-0000-4000-8000-000000000003', '55e00000-0000-4000-8000-000000000003', 'variables', 1, 'Variables');
insert into public.edu_pasos (id, version_id, bloque_id, clave, orden, tipo, runtime, titulo, contenido_md, intentos_para_solucion, tiempo_limite_ms) values
  ('55d00000-0000-4000-8000-000000000003', '55e00000-0000-4000-8000-000000000003', '55b00000-0000-4000-8000-000000000003', 'nuevo-tema', 1, 'teoria', 'python', 'Nuevo', 'Borrador', 3, 5000);

insert into public.edu_pistas (paso_id, orden, contenido_md) values
  ('55d00000-0000-4000-8000-000000000001', 1, 'Usa +');
insert into public.edu_soluciones (paso_id, codigo, explicacion_md) values
  ('55d00000-0000-4000-8000-000000000001', 'def suma(a, b):\n    return a + b', 'Se suman.');

insert into public.edu_grupos (id, curso_id, nombre, es_abierto, modo_navegacion, creado_por) values
  ('55f00000-0000-4000-8000-000000000001', '55c00000-0000-4000-8000-000000000001', 'G1', false, 'libre', '55000000-0000-4000-8000-00000000000a'),
  ('55f00000-0000-4000-8000-000000000002', '55c00000-0000-4000-8000-000000000001', 'G2', false, 'progresivo', '55000000-0000-4000-8000-00000000000a'),
  ('55f00000-0000-4000-8000-000000000003', '55c00000-0000-4000-8000-000000000002', 'Abierto', true, 'progresivo', '55000000-0000-4000-8000-00000000000a');

insert into public.edu_codigos (id, grupo_id, codigo, vigente_desde, creado_por) values
  ('55900000-0000-4000-8000-000000000001', '55f00000-0000-4000-8000-000000000001', 'ABCD2345', now(), '55000000-0000-4000-8000-00000000000a');

insert into public.edu_grupo_docentes (grupo_id, user_id, asignado_por) values
  ('55f00000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-00000000000d', '55000000-0000-4000-8000-00000000000a');

insert into public.edu_inscripciones (id, user_id, curso_id, grupo_id, origen, codigo_id, asignado_por, estado) values
  ('55100000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000001', '55c00000-0000-4000-8000-000000000001', '55f00000-0000-4000-8000-000000000001', 'codigo', '55900000-0000-4000-8000-000000000001', null, 'activa'),
  ('55100000-0000-4000-8000-000000000002', '55000000-0000-4000-8000-000000000002', '55c00000-0000-4000-8000-000000000001', '55f00000-0000-4000-8000-000000000002', 'manual', null, '55000000-0000-4000-8000-00000000000a', 'activa'),
  ('55100000-0000-4000-8000-0000000000bb', '55000000-0000-4000-8000-0000000000bb', '55c00000-0000-4000-8000-000000000001', '55f00000-0000-4000-8000-000000000001', 'manual', null, '55000000-0000-4000-8000-00000000000a', 'baja');

insert into public.edu_progreso (inscripcion_id, paso_clave, envios, envios_fallidos) values
  ('55100000-0000-4000-8000-000000000001', 'suma', 1, 0),
  ('55100000-0000-4000-8000-000000000002', 'suma', 2, 2);

insert into public.edu_envios (inscripcion_id, user_id, version_id, paso_clave, codigo, tests_total, tests_pasados, aprobado, resultados, duracion_ms) values
  ('55100000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000001', '55e00000-0000-4000-8000-000000000001', 'suma', 'return a + b', 2, 2, true, '[]', 10),
  ('55100000-0000-4000-8000-000000000002', '55000000-0000-4000-8000-000000000002', '55e00000-0000-4000-8000-000000000001', 'suma', 'return 0', 2, 0, false, '[]', 10);

insert into public.edu_intentos_codigo (user_id, exito) values
  ('55000000-0000-4000-8000-000000000001', true);

-- Afirma que cada sentencia falla por permisos (42501) o no toca ninguna fila:
-- con RLS, un UPDATE sin política que lo permita no da error, solo afecta 0.
create function pg_temp.sin_efecto(sentencias text[], quien text)
returns void language plpgsql as $f$
declare
  s text;
  n bigint;
begin
  foreach s in array sentencias loop
    begin
      execute s;
      get diagnostics n = row_count;
      if n > 0 then
        raise exception '% no debió poder: % (% filas)', quien, s, n;
      end if;
    exception
      when insufficient_privilege then null;
    end;
  end loop;
end
$f$;

-- 1. Funciones auxiliares: existen, son security definer con search_path vacío
--    y la del revisor NO existe todavía (llega en F6, L20).
do $funciones$
declare
  f text;
begin
  foreach f in array array[
    'public.edu_es_alumno(uuid)',
    'public.edu_es_docente_de(uuid)',
    'public.edu_puede_ver_grupo(uuid)'
  ] loop
    if to_regprocedure(f) is null then
      raise exception 'falta %', f;
    end if;
    if not (select prosecdef from pg_proc where oid = to_regprocedure(f)) then
      raise exception '% debe ser security definer', f;
    end if;
    if not exists (select 1 from pg_proc
                    where oid = to_regprocedure(f)
                      and proconfig @> array['search_path=""']) then
      raise exception '% debe fijar search_path vacío', f;
    end if;
  end loop;
  if to_regprocedure('public.edu_es_revisor_de(uuid)') is not null then
    raise exception 'edu_es_revisor_de es de F6';
  end if;
  if to_regclass('public.edu_revisores_curso') is not null then
    raise exception 'edu_revisores_curso es de F6';
  end if;
end
$funciones$;

-- 2. Restricciones de forma.
do $restricciones$
declare
  intentos text[] := array[
    $i$insert into public.edu_cursos (slug, titulo) values ('Mayus', 'x')$i$,
    $i$insert into public.edu_cursos (slug, titulo) values ('ab', 'x')$i$,
    $i$insert into public.edu_cursos (slug, titulo, visibilidad) values ('ok-slug', 'x', 'oculto')$i$,
    $i$insert into public.edu_codigos (grupo_id, codigo, vigente_desde) values ('55f00000-0000-4000-8000-000000000001', 'ABCD234O', now())$i$,
    $i$insert into public.edu_codigos (grupo_id, codigo, vigente_desde) values ('55f00000-0000-4000-8000-000000000001', 'abcd2345', now())$i$,
    $i$insert into public.edu_codigos (grupo_id, codigo, vigente_desde) values ('55f00000-0000-4000-8000-000000000001', 'ABC2345', now())$i$,
    $i$insert into public.edu_grupos (curso_id, nombre, es_abierto) values ('55c00000-0000-4000-8000-000000000002', 'Otro abierto', true)$i$,
    $i$insert into public.edu_grupos (curso_id, nombre, es_abierto, modo_navegacion) values ('55c00000-0000-4000-8000-000000000001', 'Abierto libre', true, 'libre')$i$,
    $i$insert into public.edu_inscripciones (user_id, curso_id, grupo_id, origen) values ('55000000-0000-4000-8000-000000000001', '55c00000-0000-4000-8000-000000000001', '55f00000-0000-4000-8000-000000000002', 'manual')$i$,
    $i$insert into public.edu_envios (inscripcion_id, user_id, version_id, paso_clave, codigo, tests_total, tests_pasados, aprobado) values ('55100000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000001', '55e00000-0000-4000-8000-000000000001', 'suma', repeat('x', 20001), 1, 1, true)$i$,
    $i$insert into public.edu_versiones (curso_id, numero, formato, hash_paquete, ruta_paquete) values ('55c00000-0000-4000-8000-000000000001', 1, 1, 'otro', 'p/x.zip')$i$,
    $i$insert into public.edu_versiones (curso_id, numero, formato, hash_paquete, ruta_paquete) values ('55c00000-0000-4000-8000-000000000001', 2, 1, 'h1', 'p/x.zip')$i$,
    $i$insert into public.edu_pasos (version_id, bloque_id, clave, orden, tipo, titulo, contenido_md, intentos_para_solucion, tiempo_limite_ms) values ('55e00000-0000-4000-8000-000000000001', '55b00000-0000-4000-8000-000000000001', 'suma', 2, 'teoria', 't', 'x', 3, 5000)$i$,
    -- Coherencia: cada referencia apunta a algo del mismo curso, versión o alumno.
    $i$insert into public.edu_inscripciones (user_id, curso_id, grupo_id, origen) values ('55000000-0000-4000-8000-0000000000ee', '55c00000-0000-4000-8000-000000000002', '55f00000-0000-4000-8000-000000000001', 'manual')$i$,
    $i$insert into public.edu_inscripciones (user_id, curso_id, grupo_id, origen, codigo_id) values ('55000000-0000-4000-8000-0000000000ee', '55c00000-0000-4000-8000-000000000001', '55f00000-0000-4000-8000-000000000002', 'codigo', '55900000-0000-4000-8000-000000000001')$i$,
    $i$insert into public.edu_pasos (version_id, bloque_id, clave, orden, tipo, titulo, contenido_md, intentos_para_solucion, tiempo_limite_ms) values ('55e00000-0000-4000-8000-000000000002', '55b00000-0000-4000-8000-000000000001', 'cruzado', 9, 'teoria', 't', 'x', 3, 5000)$i$,
    $i$update public.edu_cursos set version_vigente_id = '55e00000-0000-4000-8000-000000000001' where id = '55c00000-0000-4000-8000-000000000002'$i$,
    $i$insert into public.edu_envios (inscripcion_id, user_id, version_id, paso_clave, codigo, tests_total, tests_pasados, aprobado) values ('55100000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000002', '55e00000-0000-4000-8000-000000000001', 'suma', 'x', 1, 1, true)$i$,
    $i$insert into public.edu_envios (inscripcion_id, user_id, version_id, paso_clave, codigo, tests_total, tests_pasados, aprobado) values ('55100000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000001', '55e00000-0000-4000-8000-000000000002', 'hola', 'x', 1, 1, true)$i$,
    -- Borrar no se lleva el trabajo de los alumnos: se archiva o se retira.
    $i$delete from public.edu_cursos where id = '55c00000-0000-4000-8000-000000000001'$i$,
    $i$delete from public.edu_versiones where id = '55e00000-0000-4000-8000-000000000001'$i$,
    $i$delete from public.edu_grupos where id = '55f00000-0000-4000-8000-000000000001'$i$,
    -- El grupo abierto es de los cursos públicos.
    $i$insert into public.edu_grupos (curso_id, nombre, es_abierto) values ('55c00000-0000-4000-8000-000000000001', 'Abierto en privado', true)$i$,
    $i$update public.edu_cursos set visibilidad = 'privado' where id = '55c00000-0000-4000-8000-000000000002'$i$
  ];
  s text;
begin
  foreach s in array intentos loop
    begin
      execute s;
      raise exception 'debió rechazarse: %', s;
    exception
      when check_violation or unique_violation or foreign_key_violation then null;
    end;
  end loop;
end
$restricciones$;

-- 3. Visitante (anon): solo el curso público y publicado.
select set_config('request.jwt.claim.sub', '', false);
set role anon;

do $visitante$
begin
  if (select array_agg(slug order by slug) from public.edu_cursos) is distinct from array['curso-publico'] then
    raise exception 'anon solo ve el curso público y publicado';
  end if;
  if (select count(*) from public.edu_versiones) <> 1 or (select count(*) from public.edu_bloques) <> 1 then
    raise exception 'anon ve versiones y bloques igual que el curso';
  end if;
  if (select count(*) from public.edu_areas) <> 1 then
    raise exception 'las áreas son públicas';
  end if;
end
$visitante$;

select pg_temp.sin_efecto(array[
  'select * from public.edu_pasos',
  'select * from public.edu_tests',
  'select * from public.edu_grupos',
  'select * from public.edu_inscripciones',
  'select * from public.edu_progreso',
  'select * from public.edu_envios',
  'select * from public.edu_soluciones',
  'select * from public.edu_pistas',
  'select * from public.edu_codigos',
  'select * from public.edu_intentos_codigo',
  $i$insert into public.edu_cursos (slug, titulo) values ('anon-curso', 'x')$i$
], 'anon');

reset role;

-- 4. Alumno u1 (g1, curso c1).
select set_config('request.jwt.claim.sub', '55000000-0000-4000-8000-000000000001', false);
set role authenticated;

do $alumno$
begin
  if not public.edu_es_alumno('55c00000-0000-4000-8000-000000000001') then
    raise exception 'u1 es alumno de c1';
  end if;
  if (select array_agg(slug order by slug) from public.edu_cursos) is distinct from array['curso-publico', 'python-desde-cero'] then
    raise exception 'u1 ve su curso privado y el público, no el borrador';
  end if;
  if (select array_agg(clave) from public.edu_pasos) is distinct from array['suma'] then
    raise exception 'u1 ve solo los pasos publicados de su curso';
  end if;
  if (select count(*) from public.edu_versiones) <> 2 or (select count(*) from public.edu_bloques) <> 2 then
    raise exception 'u1 no ve la versión cargada sin publicar';
  end if;
  if (select count(*) from public.edu_tests) <> 2 then
    raise exception 'u1 ve los tests de su curso (D5: también los ocultos)';
  end if;
  if (select array_agg(id) from public.edu_inscripciones) is distinct from array['55100000-0000-4000-8000-000000000001'::uuid] then
    raise exception 'u1 ve solo su inscripción';
  end if;
  if (select array_agg(inscripcion_id) from public.edu_progreso) is distinct from array['55100000-0000-4000-8000-000000000001'::uuid] then
    raise exception 'u1 no lee progreso ajeno';
  end if;
  if (select array_agg(user_id) from public.edu_envios) is distinct from array['55000000-0000-4000-8000-000000000001'::uuid] then
    raise exception 'u1 no lee envíos ajenos';
  end if;
  if exists (select 1 from public.edu_grupos) or exists (select 1 from public.edu_grupo_docentes) then
    raise exception 'un alumno no ve grupos ni docentes';
  end if;
end
$alumno$;

select pg_temp.sin_efecto(array[
  'select * from public.edu_soluciones',
  'select * from public.edu_pistas',
  'select * from public.edu_codigos',
  'select * from public.edu_intentos_codigo',
  $i$insert into public.edu_envios (inscripcion_id, user_id, version_id, paso_clave, codigo, tests_total, tests_pasados, aprobado) values ('55100000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000001', '55e00000-0000-4000-8000-000000000001', 'suma', 'x', 2, 2, true)$i$,
  $i$update public.edu_envios set aprobado = true$i$,
  $i$delete from public.edu_envios$i$,
  $i$update public.edu_progreso set completado_en = now()$i$,
  $i$insert into public.edu_progreso (inscripcion_id, paso_clave) values ('55100000-0000-4000-8000-000000000001', 'otro')$i$,
  $i$insert into public.edu_inscripciones (user_id, curso_id, grupo_id, origen) values ('55000000-0000-4000-8000-000000000001', '55c00000-0000-4000-8000-000000000002', '55f00000-0000-4000-8000-000000000003', 'publico')$i$,
  $i$update public.edu_inscripciones set estado = 'activa'$i$,
  $i$update public.edu_cursos set titulo = 'hackeado'$i$,
  $i$insert into public.edu_pasos (version_id, bloque_id, clave, orden, tipo, titulo, contenido_md, intentos_para_solucion, tiempo_limite_ms) values ('55e00000-0000-4000-8000-000000000001', '55b00000-0000-4000-8000-000000000001', 'nuevo', 9, 'teoria', 't', 'x', 3, 5000)$i$,
  $i$update public.edu_tests set visible = true$i$,
  $i$insert into public.edu_grupo_docentes (grupo_id, user_id) values ('55f00000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000001')$i$,
  $i$insert into public.edu_areas (slug, nombre) values ('x', 'x')$i$
], 'alumno');

reset role;

-- 5. Alumno dado de baja: deja de ver los pasos, sigue viendo su inscripción.
select set_config('request.jwt.claim.sub', '55000000-0000-4000-8000-0000000000bb', false);
set role authenticated;

do $baja$
begin
  if public.edu_es_alumno('55c00000-0000-4000-8000-000000000001') then
    raise exception 'una baja no es alumno';
  end if;
  if exists (select 1 from public.edu_pasos) then
    raise exception 'una baja no ve pasos';
  end if;
  if (select array_agg(slug) from public.edu_cursos) is distinct from array['curso-publico'] then
    raise exception 'una baja ya no ve el curso privado';
  end if;
  if (select count(*) from public.edu_inscripciones) <> 1 then
    raise exception 'una baja sigue viendo su propia inscripción';
  end if;
end
$baja$;

reset role;

-- 6. Docente de g1: solo su grupo.
select set_config('request.jwt.claim.sub', '55000000-0000-4000-8000-00000000000d', false);
set role authenticated;

do $docente$
begin
  if not public.edu_es_docente_de('55f00000-0000-4000-8000-000000000001')
     or public.edu_es_docente_de('55f00000-0000-4000-8000-000000000002') then
    raise exception 'd es docente de g1 y no de g2';
  end if;
  if not public.edu_puede_ver_grupo('55f00000-0000-4000-8000-000000000001')
     or public.edu_puede_ver_grupo('55f00000-0000-4000-8000-000000000002') then
    raise exception 'd puede ver g1 y no g2';
  end if;
  if (select array_agg(nombre) from public.edu_grupos) is distinct from array['G1'] then
    raise exception 'd ve solo su grupo';
  end if;
  if (select count(*) from public.edu_grupo_docentes) <> 1 then
    raise exception 'd ve los docentes de su grupo';
  end if;
  if (select array_agg(user_id order by user_id) from public.edu_inscripciones)
     is distinct from array['55000000-0000-4000-8000-000000000001'::uuid, '55000000-0000-4000-8000-0000000000bb'::uuid] then
    raise exception 'd ve las inscripciones de g1, no las de g2';
  end if;
  if (select array_agg(inscripcion_id) from public.edu_progreso) is distinct from array['55100000-0000-4000-8000-000000000001'::uuid]
     or (select array_agg(user_id) from public.edu_envios) is distinct from array['55000000-0000-4000-8000-000000000001'::uuid] then
    raise exception 'd ve progreso y envíos solo de g1';
  end if;
  if (select array_agg(clave) from public.edu_pasos) is distinct from array['suma'] then
    raise exception 'd ve los pasos publicados del curso de su grupo';
  end if;
  if exists (select 1 from public.edu_versiones where estado <> 'publicada') then
    raise exception 'd no ve versiones sin publicar';
  end if;
  if (select array_agg(slug) from public.edu_cursos where visibilidad = 'privado') is distinct from array['python-desde-cero'] then
    raise exception 'd ve el curso privado de su grupo';
  end if;
end
$docente$;

select pg_temp.sin_efecto(array[
  'select * from public.edu_soluciones',
  'select * from public.edu_codigos',
  $i$update public.edu_grupos set nombre = 'x'$i$,
  $i$update public.edu_progreso set completado_en = now()$i$,
  $i$insert into public.edu_grupo_docentes (grupo_id, user_id) values ('55f00000-0000-4000-8000-000000000002', '55000000-0000-4000-8000-00000000000d')$i$
], 'docente');

reset role;

-- 7. Usuario sin nada: solo el catálogo público.
select set_config('request.jwt.claim.sub', '55000000-0000-4000-8000-0000000000ee', false);
set role authenticated;

do $ajeno$
begin
  if (select array_agg(slug) from public.edu_cursos) is distinct from array['curso-publico'] then
    raise exception 'x ve solo el curso público';
  end if;
  if exists (select 1 from public.edu_pasos)
     or exists (select 1 from public.edu_inscripciones)
     or exists (select 1 from public.edu_progreso)
     or exists (select 1 from public.edu_envios)
     or exists (select 1 from public.edu_grupos) then
    raise exception 'x no ve pasos, inscripciones, progreso, envíos ni grupos';
  end if;
end
$ajeno$;

reset role;

-- 8. Admin: ve y administra todo lo de §4.3, pero tampoco lee pistas ni
--    soluciones de la tabla (van por RPC).
select set_config('request.jwt.claim.sub', '55000000-0000-4000-8000-00000000000a', false);
set role authenticated;

do $admin$
declare
  n bigint;
begin
  if (select count(*) from public.edu_cursos) <> 3
     or (select count(*) from public.edu_versiones) <> 3
     or (select count(*) from public.edu_pasos) <> 3
     or (select count(*) from public.edu_grupos) <> 3
     or (select count(*) from public.edu_codigos) <> 1
     or (select count(*) from public.edu_inscripciones) <> 3
     or (select count(*) from public.edu_progreso) <> 2
     or (select count(*) from public.edu_envios) <> 2 then
    raise exception 'el admin ve todo';
  end if;
  insert into public.edu_areas (slug, nombre) values ('ciberseguridad', 'Ciberseguridad');
  update public.edu_cursos set titulo = 'Python desde cero' where slug = 'python-desde-cero';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'el admin edita cursos';
  end if;
  insert into public.edu_grupos (curso_id, nombre) values ('55c00000-0000-4000-8000-000000000001', 'G3');
  update public.edu_codigos set activo = false;
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'el admin desactiva códigos';
  end if;
end
$admin$;

select pg_temp.sin_efecto(array[
  'select * from public.edu_soluciones',
  'select * from public.edu_pistas',
  $i$insert into public.edu_pasos (version_id, bloque_id, clave, orden, tipo, titulo, contenido_md, intentos_para_solucion, tiempo_limite_ms) values ('55e00000-0000-4000-8000-000000000001', '55b00000-0000-4000-8000-000000000001', 'admin', 9, 'teoria', 't', 'x', 3, 5000)$i$,
  $i$insert into public.edu_versiones (curso_id, numero, formato, hash_paquete, ruta_paquete) values ('55c00000-0000-4000-8000-000000000001', 9, 1, 'h9', 'p/9.zip')$i$,
  $i$update public.edu_envios set aprobado = true$i$,
  $i$insert into public.edu_inscripciones (user_id, curso_id, grupo_id, origen) values ('55000000-0000-4000-8000-0000000000ee', '55c00000-0000-4000-8000-000000000001', '55f00000-0000-4000-8000-000000000001', 'manual')$i$
], 'admin');

reset role;
select set_config('request.jwt.claim.sub', '', false);

-- 9. Borrar una cuenta (delete-account hace hard delete) arrastra lo del
--    alumno y no se atora con lo que creó un admin.
delete from auth.users where id = '55000000-0000-4000-8000-000000000001';
delete from auth.users where id = '55000000-0000-4000-8000-00000000000a';

do $baja_cuenta$
begin
  if exists (select 1 from public.edu_inscripciones where user_id = '55000000-0000-4000-8000-000000000001')
     or exists (select 1 from public.edu_progreso where inscripcion_id = '55100000-0000-4000-8000-000000000001')
     or exists (select 1 from public.edu_envios where user_id = '55000000-0000-4000-8000-000000000001')
     or exists (select 1 from public.edu_intentos_codigo where user_id = '55000000-0000-4000-8000-000000000001') then
    raise exception 'borrar la cuenta borra inscripción, progreso, envíos e intentos';
  end if;
  if (select count(*) from public.edu_cursos) <> 3
     or exists (select 1 from public.edu_cursos where creado_por is not null) then
    raise exception 'borrar al admin deja sus cursos con creado_por null';
  end if;
end
$baja_cuenta$;

\echo 'OK 0055_edu_fundaciones'
