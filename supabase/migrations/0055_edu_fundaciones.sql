-- Educación autoprogresiva, fase 1 (Fundaciones): el modelo de contenido y de
-- personas que usan las fases 1–5 del piloto institucional. Especificación:
-- openspec/entrega-educacion-autoprogresiva/especificacion-educacion-autoprogresiva.md
-- §3.2 (contenido), §3.3 (personas) y §4 (roles, permisos y RLS).
--
-- NÚMERO PROVISIONAL. La regla del proyecto (P1 de la feature) es que la
-- primera feature en fusionarse toma el siguiente número libre; si otra entra
-- a main antes, este archivo se renumera antes de su merge.
--
-- QUÉ NO ESTÁ AQUÍ, A PROPÓSITO (cada fase crea solo las tablas que usa, §9):
--
--   · Revisores (edu_revisores_curso, edu_es_revisor_de y su lectura de pasos
--     y tests): fase 6.
--   · Tiempo activo (edu_tiempo_diario): fase 4.
--   · La política restrictiva de sesión viva (0057): aún no está en develop;
--     se agrega en una migración aparte cuando llegue (tarea F1b).
--   · Las RPC (canje, envíos, pistas, soluciones, publicación): fases 2–4.
--     Hasta entonces, nadie escribe progreso, envíos ni inscripciones desde el
--     navegador: no hay grant ni política que lo permita.
--
-- LAS DOS BARRERAS:
--
--   1. El contenido es inmutable por versión. Versiones, bloques, pasos,
--      tests, pistas y soluciones solo los escribe service_role (la Edge
--      Function de carga, fase 2). Ni el admin los toca desde el navegador.
--   2. Pistas y soluciones no tienen ninguna política de lectura: ni siquiera
--      el admin las lee de la tabla. Salen por RPC cuando corresponde.
--
-- COHERENCIA ENTRE TABLAS. La RLS decide con estas columnas, así que cada
-- referencia apunta a algo del mismo curso, versión o alumno, con llaves
-- foráneas compuestas (y un trigger donde no alcanza una llave): una
-- inscripción, al grupo y al código de su curso; un paso, al bloque de su
-- versión; la versión vigente, a una versión del mismo curso; un envío, a la
-- inscripción de su alumno y a una versión de su curso. El grupo abierto solo
-- existe en un curso público.
--
-- NADA SE LLEVA EL TRABAJO DE LOS ALUMNOS. Borrar un curso, un grupo o una
-- versión con inscripciones o envíos se rechaza: se archiva o se retira. Lo
-- único que borra lo de un alumno es borrar su cuenta.
--
-- VERSIONES SIN PUBLICAR. Una versión `cargada` (o `retirada`) y su contenido
-- solo los ve el admin: la vista previa es suya.
--
-- Los tests ocultos SÍ viajan al alumno inscrito (D5): es un límite conocido
-- del diseño, por eso la constancia de finalización solo dice «completó».
--
-- BORRAR UNA CUENTA. delete-account hace hard delete de auth.users, así que:
-- lo del alumno (inscripción, progreso, envíos, intentos) cae en cascada, y
-- las columnas de autoría (creado_por, asignado_por, cargada_por) quedan en
-- null para que borrar a un admin no falle.
--
-- Aplicar dos veces NO es seguro (create table sin if not exists).

begin;

do $preflight$
begin
  if to_regclass('public.perfiles') is null then
    raise exception using
      errcode = 'P0001',
      message = '0055 preflight failed: public.perfiles is required';
  end if;
  if to_regprocedure('public.es_admin()') is null then
    raise exception using
      errcode = 'P0001',
      message = '0055 preflight failed: public.es_admin() is required (0004)';
  end if;
  if to_regprocedure('public.set_actualizado_en()') is null then
    raise exception using
      errcode = 'P0001',
      message = '0055 preflight failed: public.set_actualizado_en() is required (0001)';
  end if;
end
$preflight$;

-- --------------------------------------------------------------------------- --
-- Áreas (§3.5): el catálogo de áreas del menú. Programas y prerrequisitos
-- llegan en la fase 11.
-- --------------------------------------------------------------------------- --

create table public.edu_areas (
  id     uuid primary key default gen_random_uuid(),
  slug   text not null unique,
  nombre text not null,
  orden  int not null default 0,
  constraint edu_areas_slug_valido check (slug ~ '^[a-z0-9-]{2,60}$')
);

-- --------------------------------------------------------------------------- --
-- Contenido (§3.2)
-- --------------------------------------------------------------------------- --

create table public.edu_cursos (
  id                 uuid primary key default gen_random_uuid(),
  -- Viene de curso.yaml y no cambia: es la identidad del curso entre versiones.
  slug               text not null unique,
  titulo             text not null,
  descripcion        text,
  portada_url        text,
  duracion_horas     numeric,
  nivel              text,
  area_id            uuid references public.edu_areas (id) on delete set null,
  visibilidad        text not null default 'privado',
  estado             text not null default 'borrador',
  -- FK a edu_versiones, agregada más abajo (referencia circular).
  version_vigente_id uuid,
  creado_por         uuid references auth.users (id) on delete set null,
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now(),
  constraint edu_cursos_slug_valido check (slug ~ '^[a-z0-9-]{3,60}$'),
  constraint edu_cursos_nivel_valido
    check (nivel is null or nivel in ('principiante', 'intermedio', 'avanzado')),
  constraint edu_cursos_visibilidad_valida check (visibilidad in ('publico', 'privado')),
  constraint edu_cursos_estado_valido
    check (estado in ('borrador', 'beta', 'publicado', 'archivado')),
  constraint edu_cursos_duracion_valida check (duracion_horas is null or duracion_horas > 0)
);

create trigger edu_cursos_set_actualizado_en
  before update on public.edu_cursos
  for each row execute function public.set_actualizado_en();

-- Una fila por cada .zip cargado.
create table public.edu_versiones (
  id                uuid primary key default gen_random_uuid(),
  curso_id          uuid not null references public.edu_cursos (id) on delete cascade,
  numero            int not null,
  version_contenido text,
  formato           int not null,
  -- sha256 del .zip: el mismo paquete cargado dos veces se rechaza.
  hash_paquete      text not null unique,
  ruta_paquete      text not null,
  estado            text not null default 'cargada',
  verificacion      jsonb,
  notas_cambios     text,
  cargada_por       uuid references auth.users (id) on delete set null,
  cargada_en        timestamptz not null default now(),
  publicada_en      timestamptz,
  constraint edu_versiones_numero_unico unique (curso_id, numero),
  constraint edu_versiones_id_curso_unico unique (id, curso_id),
  constraint edu_versiones_numero_valido check (numero >= 1),
  constraint edu_versiones_formato_valido check (formato >= 1),
  constraint edu_versiones_estado_valido check (estado in ('cargada', 'publicada', 'retirada'))
);

-- La vigente es una versión del MISMO curso. Si se borra, solo se vacía
-- version_vigente_id (set null de una columna, PostgreSQL 15+).
alter table public.edu_cursos
  add constraint edu_cursos_version_vigente_fk
  foreign key (version_vigente_id, id) references public.edu_versiones (id, curso_id)
  on delete set null (version_vigente_id);

create table public.edu_bloques (
  id          uuid primary key default gen_random_uuid(),
  version_id  uuid not null references public.edu_versiones (id) on delete cascade,
  clave       text not null,
  orden       int not null,
  titulo      text not null,
  descripcion text,
  constraint edu_bloques_clave_unica unique (version_id, clave),
  constraint edu_bloques_orden_unico unique (version_id, orden),
  constraint edu_bloques_id_version_unico unique (id, version_id)
);

create table public.edu_pasos (
  id                     uuid primary key default gen_random_uuid(),
  version_id             uuid not null references public.edu_versiones (id) on delete cascade,
  bloque_id              uuid not null,
  -- Estable entre versiones: el progreso se guarda por clave (D4).
  clave                  text not null,
  orden                  int not null,
  tipo                   text not null,
  runtime                text not null default 'python',
  titulo                 text not null,
  contenido_md           text not null,
  minutos                int,
  codigo_inicial         text,
  modo_test              text,
  -- Un paso opcional no bloquea a los siguientes ni cuenta para el avance.
  opcional               boolean not null default false,
  nivel                  text,
  intentos_para_solucion int not null,
  tiempo_limite_ms       int not null,
  stdin_permitido        boolean not null default false,
  constraint edu_pasos_clave_unica unique (version_id, clave),
  -- El bloque es de la misma versión que el paso.
  constraint edu_pasos_bloque_fk foreign key (bloque_id, version_id)
    references public.edu_bloques (id, version_id) on delete cascade,
  constraint edu_pasos_tipo_valido check (tipo in ('teoria', 'ejercicio')),
  constraint edu_pasos_runtime_valido check (runtime in ('python')),
  constraint edu_pasos_modo_test_valido check (modo_test is null or modo_test in ('salida')),
  constraint edu_pasos_nivel_valido
    check (nivel is null or nivel in ('basico', 'intermedio', 'reto')),
  constraint edu_pasos_minutos_validos check (minutos is null or minutos > 0),
  constraint edu_pasos_intentos_validos check (intentos_para_solucion >= 0),
  constraint edu_pasos_tiempo_valido check (tiempo_limite_ms > 0)
);

create index edu_pasos_bloque_idx on public.edu_pasos (bloque_id, orden);

create table public.edu_tests (
  id         uuid primary key default gen_random_uuid(),
  paso_id    uuid not null references public.edu_pasos (id) on delete cascade,
  orden      int not null,
  nombre     text,
  visible    boolean not null default false,
  definicion jsonb not null,
  constraint edu_tests_orden_unico unique (paso_id, orden)
);

-- Sin política de lectura: se piden una por una por RPC.
create table public.edu_pistas (
  paso_id      uuid not null references public.edu_pasos (id) on delete cascade,
  orden        int not null,
  contenido_md text not null,
  primary key (paso_id, orden)
);

-- Sin política de lectura: solo por RPC cuando se desbloquean.
create table public.edu_soluciones (
  paso_id        uuid primary key references public.edu_pasos (id) on delete cascade,
  codigo         text not null,
  explicacion_md text
);

-- --------------------------------------------------------------------------- --
-- Personas (§3.3)
-- --------------------------------------------------------------------------- --

create table public.edu_grupos (
  id              uuid primary key default gen_random_uuid(),
  curso_id        uuid not null references public.edu_cursos (id) on delete cascade,
  nombre          text not null,
  institucion     text,
  es_abierto      boolean not null default false,
  inicia_en       date,
  termina_en      date,
  modo_navegacion text not null default 'progresivo',
  archivado       boolean not null default false,
  creado_por      uuid references auth.users (id) on delete set null,
  creado_en       timestamptz not null default now(),
  constraint edu_grupos_modo_valido check (modo_navegacion in ('progresivo', 'libre')),
  -- El grupo abierto de un curso público es siempre progresivo (D14).
  constraint edu_grupos_abierto_progresivo
    check (not es_abierto or modo_navegacion = 'progresivo'),
  constraint edu_grupos_fechas_validas
    check (inicia_en is null or termina_en is null or termina_en >= inicia_en),
  constraint edu_grupos_id_curso_unico unique (id, curso_id)
);

-- Un solo grupo abierto por curso.
create unique index edu_grupos_un_abierto_idx
  on public.edu_grupos (curso_id) where es_abierto;

create table public.edu_codigos (
  id             uuid primary key default gen_random_uuid(),
  grupo_id       uuid not null references public.edu_grupos (id) on delete cascade,
  -- 8 caracteres de un alfabeto sin ambiguos (sin 0 O 1 I L), en mayúsculas.
  codigo         text not null unique,
  vigente_desde  timestamptz not null default now(),
  vigente_hasta  timestamptz,
  usos_maximos   int,
  usos           int not null default 0,
  activo         boolean not null default true,
  creado_por     uuid references auth.users (id) on delete set null,
  creado_en      timestamptz not null default now(),
  constraint edu_codigos_formato check (codigo ~ '^[A-HJKMNP-Z2-9]{8}$'),
  constraint edu_codigos_vigencia_valida
    check (vigente_hasta is null or vigente_hasta > vigente_desde),
  constraint edu_codigos_usos_validos
    check (usos >= 0 and (usos_maximos is null or usos_maximos >= 1)),
  constraint edu_codigos_id_grupo_unico unique (id, grupo_id)
);

create table public.edu_grupo_docentes (
  grupo_id     uuid not null references public.edu_grupos (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  asignado_por uuid references auth.users (id) on delete set null,
  asignado_en  timestamptz not null default now(),
  primary key (grupo_id, user_id)
);

create index edu_grupo_docentes_user_idx on public.edu_grupo_docentes (user_id);

create table public.edu_inscripciones (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  -- Sin cascada: borrar el curso o el grupo de una inscripción se rechaza.
  curso_id            uuid not null references public.edu_cursos (id) on delete restrict,
  grupo_id            uuid not null,
  origen              text not null,
  codigo_id           uuid,
  asignado_por        uuid references auth.users (id) on delete set null,
  estado              text not null default 'activa',
  inscrito_en         timestamptz not null default now(),
  ultima_actividad_en timestamptz,
  completado_en       timestamptz,
  -- Una inscripción por curso.
  constraint edu_inscripciones_una_por_curso unique (user_id, curso_id),
  constraint edu_inscripciones_id_user_unico unique (id, user_id),
  -- El grupo es del mismo curso, y el código, del mismo grupo.
  constraint edu_inscripciones_grupo_fk foreign key (grupo_id, curso_id)
    references public.edu_grupos (id, curso_id) on delete restrict,
  constraint edu_inscripciones_codigo_fk foreign key (codigo_id, grupo_id)
    references public.edu_codigos (id, grupo_id) on delete set null (codigo_id),
  constraint edu_inscripciones_origen_valido check (origen in ('codigo', 'manual', 'publico')),
  constraint edu_inscripciones_estado_valido check (estado in ('activa', 'baja'))
);

create index edu_inscripciones_grupo_idx on public.edu_inscripciones (grupo_id);
create index edu_inscripciones_user_idx on public.edu_inscripciones (user_id);

-- Una fila por inscripción y paso que el alumno haya abierto. La clave del
-- paso, no su id: así el progreso sobrevive a una versión nueva (D4).
create table public.edu_progreso (
  inscripcion_id    uuid not null references public.edu_inscripciones (id) on delete cascade,
  paso_clave        text not null,
  visto_en          timestamptz not null default now(),
  completado_en     timestamptz,
  envios            int not null default 0,
  envios_fallidos   int not null default 0,
  pistas_reveladas  int not null default 0,
  solucion_vista_en timestamptz,
  primary key (inscripcion_id, paso_clave),
  constraint edu_progreso_contadores_validos
    check (envios >= 0 and envios_fallidos between 0 and envios and pistas_reveladas >= 0)
);

-- Solo se insertan filas: nadie las edita ni las borra desde el navegador.
create table public.edu_envios (
  id                    bigint generated always as identity primary key,
  inscripcion_id        uuid not null,
  -- Repetido a propósito, para simplificar la RLS y el borrado de la cuenta.
  -- Es el mismo alumno de la inscripción (llave compuesta de abajo).
  user_id               uuid not null references auth.users (id) on delete cascade,
  -- Sin cascada: una versión con envíos no se borra, se retira. Que sea del
  -- curso de la inscripción lo revisa edu_envios_coherente().
  version_id            uuid not null references public.edu_versiones (id) on delete restrict,
  paso_clave            text not null,
  codigo                text not null,
  -- tests_total lo calcula el servidor a partir de edu_tests.
  tests_total           int not null,
  tests_pasados         int not null,
  aprobado              boolean not null,
  -- [{orden, paso, tiempo_ms, error_tipo}], sin valores de los tests ocultos.
  resultados            jsonb not null default '[]',
  duracion_ms           int,
  verificado_por        text not null default 'navegador',
  verificado_en         timestamptz,
  verificacion_servidor jsonb,
  creado_en             timestamptz not null default now(),
  constraint edu_envios_inscripcion_fk foreign key (inscripcion_id, user_id)
    references public.edu_inscripciones (id, user_id) on delete cascade,
  constraint edu_envios_codigo_largo check (char_length(codigo) <= 20000),
  constraint edu_envios_tests_validos check (tests_total >= 0 and tests_pasados between 0 and tests_total),
  constraint edu_envios_verificado_por_valido check (verificado_por in ('navegador', 'servidor'))
);

create index edu_envios_inscripcion_idx
  on public.edu_envios (inscripcion_id, paso_clave, creado_en desc);
create index edu_envios_version_idx on public.edu_envios (version_id, paso_clave);

-- Solo para limitar los intentos fallidos de canje de código (§5.1).
create table public.edu_intentos_codigo (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  ocurrido_en timestamptz not null default now(),
  exito       boolean not null
);

create index edu_intentos_codigo_user_idx on public.edu_intentos_codigo (user_id, ocurrido_en desc);

-- --------------------------------------------------------------------------- --
-- Coherencia que una llave foránea no alcanza a expresar
-- --------------------------------------------------------------------------- --

-- El envío es de una versión del curso de su inscripción.
create function public.edu_envios_coherente()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if not exists (
    select 1
      from public.edu_inscripciones i
      join public.edu_versiones v on v.curso_id = i.curso_id
     where i.id = new.inscripcion_id
       and v.id = new.version_id
  ) then
    raise exception using
      errcode = 'check_violation',
      message = 'edu_envios: la versión no es del curso de la inscripción';
  end if;
  return new;
end;
$$;

create trigger edu_envios_coherente
  before insert or update of inscripcion_id, version_id on public.edu_envios
  for each row execute function public.edu_envios_coherente();

-- El grupo abierto (autoinscripción) solo existe en un curso público (D14).
create function public.edu_grupos_abierto_en_publico()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if new.es_abierto and not exists (
    select 1 from public.edu_cursos
     where id = new.curso_id and visibilidad = 'publico'
  ) then
    raise exception using
      errcode = 'check_violation',
      message = 'edu_grupos: un grupo abierto solo puede ser de un curso público';
  end if;
  return new;
end;
$$;

create trigger edu_grupos_abierto_en_publico
  before insert or update of es_abierto, curso_id on public.edu_grupos
  for each row execute function public.edu_grupos_abierto_en_publico();

-- Y del otro lado: un curso con grupo abierto no pasa a privado.
create function public.edu_cursos_privado_sin_abierto()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if new.visibilidad = 'privado' and exists (
    select 1 from public.edu_grupos
     where curso_id = new.id and es_abierto
  ) then
    raise exception using
      errcode = 'check_violation',
      message = 'edu_cursos: un curso con grupo abierto no puede ser privado';
  end if;
  return new;
end;
$$;

create trigger edu_cursos_privado_sin_abierto
  before update of visibilidad on public.edu_cursos
  for each row execute function public.edu_cursos_privado_sin_abierto();

-- Funciones de trigger: nadie las llama por API.
revoke all on function public.edu_envios_coherente() from public, anon, authenticated;
revoke all on function public.edu_grupos_abierto_en_publico() from public, anon, authenticated;
revoke all on function public.edu_cursos_privado_sin_abierto() from public, anon, authenticated;

-- --------------------------------------------------------------------------- --
-- Funciones auxiliares (§4.1), mismo estilo que es_admin(): security definer
-- para que una política que las llame no dispare la RLS de otra tabla.
-- --------------------------------------------------------------------------- --

create function public.edu_es_alumno(p_curso_id uuid)
returns boolean
language sql
stable
security definer set search_path = ''
as $$
  select exists (
    select 1 from public.edu_inscripciones
     where user_id = auth.uid()
       and curso_id = p_curso_id
       and estado = 'activa'
  );
$$;

create function public.edu_es_docente_de(p_grupo_id uuid)
returns boolean
language sql
stable
security definer set search_path = ''
as $$
  select exists (
    select 1 from public.edu_grupo_docentes
     where user_id = auth.uid()
       and grupo_id = p_grupo_id
  );
$$;

create function public.edu_puede_ver_grupo(p_grupo_id uuid)
returns boolean
language sql
stable
security definer set search_path = ''
as $$
  select public.es_admin() or public.edu_es_docente_de(p_grupo_id);
$$;

-- No están en §4.1: las usan solo las políticas de abajo.
-- Pasos y tests de un curso: alumnos activos, docentes de alguno de sus grupos
-- y el admin (§4.3).
create function public.edu_puede_ver_contenido(p_curso_id uuid)
returns boolean
language sql
stable
security definer set search_path = ''
as $$
  select public.es_admin()
      or public.edu_es_alumno(p_curso_id)
      or exists (
        select 1
          from public.edu_grupos g
          join public.edu_grupo_docentes d on d.grupo_id = g.id
         where g.curso_id = p_curso_id
           and d.user_id = auth.uid()
      );
$$;

-- El curso: público y publicado para todos; si no, quien puede ver su
-- contenido. Versiones y bloques se ven «igual que el curso» (§4.3).
create function public.edu_puede_ver_curso(p_curso_id uuid)
returns boolean
language sql
stable
security definer set search_path = ''
as $$
  select exists (
           select 1 from public.edu_cursos
            where id = p_curso_id
              and visibilidad = 'publico'
              and estado = 'publicado'
         )
      or public.edu_puede_ver_contenido(p_curso_id);
$$;

-- --------------------------------------------------------------------------- --
-- RLS y permisos (§4.3)
-- --------------------------------------------------------------------------- --

alter table public.edu_areas enable row level security;
alter table public.edu_cursos enable row level security;
alter table public.edu_versiones enable row level security;
alter table public.edu_bloques enable row level security;
alter table public.edu_pasos enable row level security;
alter table public.edu_tests enable row level security;
alter table public.edu_pistas enable row level security;
alter table public.edu_soluciones enable row level security;
alter table public.edu_grupos enable row level security;
alter table public.edu_codigos enable row level security;
alter table public.edu_grupo_docentes enable row level security;
alter table public.edu_inscripciones enable row level security;
alter table public.edu_progreso enable row level security;
alter table public.edu_envios enable row level security;
alter table public.edu_intentos_codigo enable row level security;

-- Supabase concede todo a anon/authenticated por default privileges; se quita
-- todo y se devuelve solo lo que §4.3 permite. service_role conserva lo suyo.
revoke all on
  public.edu_areas, public.edu_cursos, public.edu_versiones, public.edu_bloques,
  public.edu_pasos, public.edu_tests, public.edu_pistas, public.edu_soluciones,
  public.edu_grupos, public.edu_codigos, public.edu_grupo_docentes,
  public.edu_inscripciones, public.edu_progreso, public.edu_envios,
  public.edu_intentos_codigo
  from anon, authenticated;

-- Catálogo (cursos públicos, su temario de bloques y las áreas): también sin sesión.
grant select on public.edu_areas, public.edu_cursos, public.edu_versiones, public.edu_bloques
  to anon, authenticated;
grant select on public.edu_pasos, public.edu_tests, public.edu_grupos, public.edu_codigos,
  public.edu_grupo_docentes, public.edu_inscripciones, public.edu_progreso, public.edu_envios
  to authenticated;
-- Lo que administra el admin desde el navegador. Las políticas lo limitan a él.
grant insert, update, delete on public.edu_areas, public.edu_cursos, public.edu_grupos,
  public.edu_codigos, public.edu_grupo_docentes
  to authenticated;
-- edu_pistas, edu_soluciones y edu_intentos_codigo: sin grant ni política.

-- Áreas: todos leen, el admin escribe.
create policy edu_areas_select_todos
  on public.edu_areas for select
  to anon, authenticated
  using (true);

create policy edu_areas_write_admin
  on public.edu_areas for all
  to authenticated
  using ((select public.es_admin()))
  with check ((select public.es_admin()));

-- Cursos: públicos y publicados para todos; privados para alumnos, docentes y admin.
create policy edu_cursos_select
  on public.edu_cursos for select
  to anon, authenticated
  using (
    (visibilidad = 'publico' and estado = 'publicado')
    or public.edu_puede_ver_contenido(id)
  );

create policy edu_cursos_write_admin
  on public.edu_cursos for all
  to authenticated
  using ((select public.es_admin()))
  with check ((select public.es_admin()));

-- Versiones y bloques: igual que el curso, y solo las publicadas; las
-- cargadas o retiradas, solo el admin. Escritura solo service_role.
create policy edu_versiones_select
  on public.edu_versiones for select
  to anon, authenticated
  using (
    public.edu_puede_ver_curso(curso_id)
    and (estado = 'publicada' or (select public.es_admin()))
  );

create policy edu_bloques_select
  on public.edu_bloques for select
  to anon, authenticated
  using (exists (select 1 from public.edu_versiones v where v.id = version_id));

-- Pasos y tests: alumnos activos, docentes del curso y admin, de las versiones
-- que cada quien puede ver (la subconsulta pasa por la RLS de edu_versiones).
create policy edu_pasos_select
  on public.edu_pasos for select
  to authenticated
  using (exists (
    select 1 from public.edu_versiones v
     where v.id = version_id
       and public.edu_puede_ver_contenido(v.curso_id)
  ));

create policy edu_tests_select
  on public.edu_tests for select
  to authenticated
  using (exists (select 1 from public.edu_pasos p where p.id = paso_id));

-- Grupos y sus docentes: el admin, y el docente sus grupos.
create policy edu_grupos_select
  on public.edu_grupos for select
  to authenticated
  using (public.edu_puede_ver_grupo(id));

create policy edu_grupos_write_admin
  on public.edu_grupos for all
  to authenticated
  using ((select public.es_admin()))
  with check ((select public.es_admin()));

create policy edu_grupo_docentes_select
  on public.edu_grupo_docentes for select
  to authenticated
  using (public.edu_puede_ver_grupo(grupo_id));

create policy edu_grupo_docentes_write_admin
  on public.edu_grupo_docentes for all
  to authenticated
  using ((select public.es_admin()))
  with check ((select public.es_admin()));

-- Códigos: solo el admin.
create policy edu_codigos_admin
  on public.edu_codigos for all
  to authenticated
  using ((select public.es_admin()))
  with check ((select public.es_admin()));

-- Inscripciones: el propio alumno (aun dado de baja), los docentes de su grupo
-- y el admin. Escritura solo por RPC.
create policy edu_inscripciones_select
  on public.edu_inscripciones for select
  to authenticated
  using (user_id = (select auth.uid()) or public.edu_puede_ver_grupo(grupo_id));

-- Progreso y envíos: quien ve la inscripción. Escritura solo por RPC.
create policy edu_progreso_select
  on public.edu_progreso for select
  to authenticated
  using (exists (select 1 from public.edu_inscripciones i where i.id = inscripcion_id));

create policy edu_envios_select
  on public.edu_envios for select
  to authenticated
  using (exists (select 1 from public.edu_inscripciones i where i.id = inscripcion_id));

-- Las funciones auxiliares las evalúan las políticas con el rol de quien
-- consulta, así que anon y authenticated deben poder ejecutarlas. Sin sesión,
-- auth.uid() es null y todas devuelven false.
grant execute on function
  public.edu_es_alumno(uuid),
  public.edu_es_docente_de(uuid),
  public.edu_puede_ver_grupo(uuid),
  public.edu_puede_ver_contenido(uuid),
  public.edu_puede_ver_curso(uuid)
  to anon, authenticated, service_role;

commit;
