-- Educación autoprogresiva, fase 2 (Carga y vista previa): dónde viven los
-- paquetes y las imágenes, y las funciones que cargan, verifican, publican y
-- retiran una versión. Especificación §7.1; diseño en el F2 de la feature.
--
-- EL FLUJO (§7.1):
--
--   1. El admin sube el .zip al bucket privado edu-paquetes (directo desde el
--      navegador; la política de abajo solo se lo permite a él).
--   2. La Edge Function edu-cargar-curso lo valida y, si no hay errores, sube
--      las imágenes a edu-contenido y llama a edu_insertar_version() con el
--      paquete normalizado (§6.8): una transacción, versión 'cargada'.
--   3. En la vista previa, el navegador del admin corre cada solución contra
--      sus tests y guarda el resultado con edu_guardar_verificacion(). La
--      Edge Function no ejecuta Python: esas reglas viven aquí.
--   4. edu_publicar_version() exige esa verificación en verde.
--
-- DE DÓNDE SALEN TÍTULO, DESCRIPCIÓN Y PORTADA DEL CURSO. Se copian de la
-- versión vigente al publicar (§3.2), así que cada versión guarda la sección
-- `curso` de su paquete en datos_curso. Retirar la vigente vuelve a la anterior
-- publicada y a sus datos.
--
-- NÚMERO PROVISIONAL, como 0055: se renumera antes del merge a main si otra
-- migración entra antes.

begin;

do $preflight$
begin
  if to_regclass('public.edu_versiones') is null then
    raise exception using
      errcode = 'P0001',
      message = '0056 preflight failed: public.edu_versiones is required (0055)';
  end if;
  if to_regclass('storage.buckets') is null then
    raise exception using
      errcode = 'P0001',
      message = '0056 preflight failed: storage.buckets is required';
  end if;
end
$preflight$;

alter table public.edu_versiones
  add column datos_curso jsonb not null default '{}'::jsonb;

comment on column public.edu_versiones.datos_curso is
  'La sección `curso` del paquete normalizado (§6.8), con la portada ya como '
  'ruta en edu-contenido. Publicar copia de aquí título, descripción, portada, '
  'duración, nivel y área.';

-- --------------------------------------------------------------------------- --
-- Buckets
-- --------------------------------------------------------------------------- --

-- Paquetes: privados. Los sube y los lee solo el admin; la Edge Function los
-- descarga con service_role. 20 MB es el límite del formato (§6.6).
-- Windows manda los .zip como application/x-zip-compressed.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'edu-paquetes',
  'edu-paquetes',
  false,
  20971520,
  array['application/zip', 'application/x-zip-compressed']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 20971520,
  allowed_mime_types = array['application/zip', 'application/x-zip-compressed'];

-- Contenido: público (las imágenes se muestran en la teoría), por hash, así que
-- una ruta nunca cambia de contenido. Sin SVG: un SVG abierto directo desde un
-- bucket público puede ejecutar scripts. Nadie escribe desde el navegador: sin
-- políticas de escritura, solo service_role.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'edu-contenido',
  'edu-contenido',
  true,
  2097152,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  public = true,
  file_size_limit = 2097152,
  allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

-- Un paquete se sube como cargas/<uuid>.zip: el nombre lo pone el navegador y
-- así nunca pisa otro.
drop policy if exists edu_paquetes_insert on storage.objects;
create policy edu_paquetes_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'edu-paquetes'
    and name ~ '^cargas/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.zip$'
    and public.es_admin()
  );

drop policy if exists edu_paquetes_select on storage.objects;
create policy edu_paquetes_select
  on storage.objects for select to authenticated
  using (bucket_id = 'edu-paquetes' and public.es_admin());

drop policy if exists edu_paquetes_delete on storage.objects;
create policy edu_paquetes_delete
  on storage.objects for delete to authenticated
  using (bucket_id = 'edu-paquetes' and public.es_admin());

-- --------------------------------------------------------------------------- --
-- Insertar una versión (solo service_role: la Edge Function, tras validar)
-- --------------------------------------------------------------------------- --

create function public.edu_insertar_version(
  p_paquete jsonb,
  p_hash text,
  p_ruta text,
  p_cargada_por uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_curso jsonb := p_paquete->'curso';
  v_curso_id uuid;
  v_curso_nuevo boolean := false;
  v_version_id uuid;
  v_numero int;
  v_bloque jsonb;
  v_bloque_id uuid;
  v_paso jsonb;
  v_paso_id uuid;
  v_test jsonb;
  v_pista record;
begin
  if (p_paquete->>'formato') is distinct from '1' then
    raise exception using
      errcode = 'check_violation',
      message = format('edu_insertar_version: formato %s desconocido', p_paquete->>'formato');
  end if;
  if exists (select 1 from public.edu_versiones where hash_paquete = p_hash) then
    raise exception using
      errcode = 'unique_violation',
      message = 'edu_insertar_version: paquete_repetido';
  end if;

  -- El primer .zip de un slug nuevo crea el curso en borrador y privado.
  insert into public.edu_cursos (slug, titulo, creado_por)
  values (v_curso->>'slug', v_curso->>'titulo', p_cargada_por)
  on conflict (slug) do nothing
  returning id into v_curso_id;
  v_curso_nuevo := v_curso_id is not null;

  -- Bloquear el curso serializa dos cargas simultáneas: el número no se repite.
  select id into v_curso_id
    from public.edu_cursos
   where slug = v_curso->>'slug'
     for update;

  select coalesce(max(numero), 0) + 1 into v_numero
    from public.edu_versiones
   where curso_id = v_curso_id;

  insert into public.edu_versiones (
    curso_id, numero, version_contenido, formato, hash_paquete, ruta_paquete,
    notas_cambios, cargada_por, datos_curso
  ) values (
    v_curso_id, v_numero, v_curso->>'version', 1, p_hash, p_ruta,
    v_curso->>'notas_cambios', p_cargada_por, v_curso
  )
  returning id into v_version_id;

  for v_bloque in select * from jsonb_array_elements(p_paquete->'bloques') loop
    insert into public.edu_bloques (version_id, clave, orden, titulo, descripcion)
    values (v_version_id, v_bloque->>'clave', (v_bloque->>'orden')::int,
            v_bloque->>'titulo', v_bloque->>'descripcion')
    returning id into v_bloque_id;

    for v_paso in select * from jsonb_array_elements(v_bloque->'pasos') loop
      insert into public.edu_pasos (
        version_id, bloque_id, clave, orden, tipo, runtime, titulo, contenido_md,
        minutos, codigo_inicial, modo_test, opcional, nivel,
        intentos_para_solucion, tiempo_limite_ms, stdin_permitido
      ) values (
        v_version_id, v_bloque_id, v_paso->>'clave', (v_paso->>'orden')::int,
        v_paso->>'tipo', v_paso->>'runtime', v_paso->>'titulo', v_paso->>'contenido_md',
        (v_paso->>'minutos')::int, v_paso->>'codigo_inicial', v_paso->>'modo_test',
        coalesce((v_paso->>'opcional')::boolean, false), v_paso->>'nivel',
        (v_paso->>'intentos_para_solucion')::int, (v_paso->>'tiempo_limite_ms')::int,
        coalesce((v_paso->>'stdin_permitido')::boolean, false)
      )
      returning id into v_paso_id;

      for v_test in select * from jsonb_array_elements(coalesce(v_paso->'tests', '[]'::jsonb)) loop
        insert into public.edu_tests (paso_id, orden, nombre, visible, definicion)
        values (v_paso_id, (v_test->>'orden')::int, v_test->>'nombre',
                (v_test->>'visible')::boolean, v_test->'definicion');
      end loop;

      for v_pista in
        select valor, orden
          from jsonb_array_elements_text(coalesce(v_paso->'pistas', '[]'::jsonb))
               with ordinality as p (valor, orden)
      loop
        insert into public.edu_pistas (paso_id, orden, contenido_md)
        values (v_paso_id, v_pista.orden, v_pista.valor);
      end loop;

      if jsonb_typeof(v_paso->'solucion') = 'object' then
        insert into public.edu_soluciones (paso_id, codigo, explicacion_md)
        values (v_paso_id, v_paso->'solucion'->>'codigo', v_paso->'solucion'->>'explicacion_md');
      end if;
    end loop;
  end loop;

  return jsonb_build_object(
    'curso_id', v_curso_id,
    'version_id', v_version_id,
    'numero', v_numero,
    'curso_nuevo', v_curso_nuevo
  );
end;
$$;

-- Lo que la Edge Function necesita para comparar una carga con la versión
-- vigente (§6.6): sus pasos, con cuántos alumnos tienen progreso en cada clave
-- (para advertir qué se pierde si una clave desaparece), y si el .zip ya se
-- cargó. Solo lectura; solo service_role.
create function public.edu_resumen_vigente(p_slug text, p_hash text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'hash_repetido', exists (select 1 from public.edu_versiones where hash_paquete = p_hash),
    'version_vigente', (
      select jsonb_build_object('numero', v.numero, 'version', v.version_contenido)
        from public.edu_cursos c
        join public.edu_versiones v on v.id = c.version_vigente_id
       where c.slug = p_slug),
    'pasos', coalesce((
      select jsonb_agg(
               jsonb_build_object('clave', p.clave, 'tipo', p.tipo, 'alumnos', (
                 select count(distinct i.user_id)
                   from public.edu_progreso g
                   join public.edu_inscripciones i on i.id = g.inscripcion_id
                  where i.curso_id = c.id and g.paso_clave = p.clave))
               order by b.orden, p.orden)
        from public.edu_cursos c
        join public.edu_pasos p on p.version_id = c.version_vigente_id
        join public.edu_bloques b on b.id = p.bloque_id
       where c.slug = p_slug), '[]'::jsonb)
  );
$$;

-- --------------------------------------------------------------------------- --
-- Funciones del admin (las llama el navegador; adentro se exige es_admin)
-- --------------------------------------------------------------------------- --

create function public.edu_exigir_admin()
returns void
language plpgsql
stable
security definer set search_path = ''
as $$
begin
  if not public.es_admin() then
    raise exception using
      errcode = 'insufficient_privilege',
      message = 'solo_admin';
  end if;
end;
$$;

-- Pistas y soluciones de una versión, por clave de paso, para la vista previa
-- y para «Verificar soluciones». No tienen política de lectura (0055).
create function public.edu_version_privada(p_version_id uuid)
returns jsonb
language plpgsql
stable
security definer set search_path = ''
as $$
begin
  perform public.edu_exigir_admin();
  return jsonb_build_object(
    'soluciones', coalesce((
      select jsonb_object_agg(p.clave, jsonb_build_object('codigo', s.codigo, 'explicacion_md', s.explicacion_md))
        from public.edu_soluciones s
        join public.edu_pasos p on p.id = s.paso_id
       where p.version_id = p_version_id), '{}'::jsonb),
    'pistas', coalesce((
      select jsonb_object_agg(clave, pistas)
        from (
          select p.clave, jsonb_agg(h.contenido_md order by h.orden) as pistas
            from public.edu_pistas h
            join public.edu_pasos p on p.id = h.paso_id
           where p.version_id = p_version_id
           group by p.clave
        ) agrupadas), '{}'::jsonb)
  );
end;
$$;

-- El resultado de «Verificar soluciones» del navegador del admin. Solo sobre
-- una versión cargada: lo publicado no cambia.
create function public.edu_guardar_verificacion(p_version_id uuid, p_resultado jsonb)
returns void
language plpgsql
security definer set search_path = ''
as $$
declare
  v_estado text;
begin
  perform public.edu_exigir_admin();
  if jsonb_typeof(p_resultado->'aprobada') is distinct from 'boolean' then
    raise exception using
      errcode = 'check_violation',
      message = 'edu_guardar_verificacion: falta `aprobada` (true o false)';
  end if;
  select estado into v_estado from public.edu_versiones where id = p_version_id for update;
  if v_estado is distinct from 'cargada' then
    raise exception using errcode = 'P0001', message = 'version_no_cargada';
  end if;
  update public.edu_versiones
     set verificacion = p_resultado || jsonb_build_object(
           'verificado_por', auth.uid(),
           'verificado_en', now())
   where id = p_version_id;
end;
$$;

-- Copia a edu_cursos los datos de la versión que queda vigente (o la vacía).
create function public.edu_aplicar_vigente(p_curso_id uuid, p_version_id uuid)
returns void
language plpgsql
security definer set search_path = ''
as $$
declare
  v_datos jsonb;
begin
  if p_version_id is null then
    -- Sin vigente, un curso publicado vuelve a borrador; uno archivado (o en
    -- otro estado que fijó el admin) se queda como está.
    update public.edu_cursos
       set version_vigente_id = null,
           estado = case when estado = 'publicado' then 'borrador' else estado end
     where id = p_curso_id;
    return;
  end if;
  select datos_curso into v_datos from public.edu_versiones where id = p_version_id;
  update public.edu_cursos
     set version_vigente_id = p_version_id,
         titulo = coalesce(v_datos->>'titulo', titulo),
         descripcion = v_datos->>'descripcion',
         portada_url = v_datos->>'portada',
         duracion_horas = (v_datos->>'duracion_horas')::numeric,
         nivel = v_datos->>'nivel',
         area_id = (select id from public.edu_areas where slug = v_datos->>'area'),
         estado = case when estado = 'borrador' then 'publicado' else estado end
   where id = p_curso_id;
end;
$$;

create function public.edu_publicar_version(p_version_id uuid)
returns void
language plpgsql
security definer set search_path = ''
as $$
declare
  v_version public.edu_versiones%rowtype;
begin
  perform public.edu_exigir_admin();
  -- Primero el curso, luego la versión: dos acciones sobre el mismo curso se
  -- turnan y la vigente se decide con lo que la otra ya confirmó.
  perform 1 from public.edu_cursos
   where id = (select curso_id from public.edu_versiones where id = p_version_id)
     for update;
  select * into v_version from public.edu_versiones where id = p_version_id for update;
  if v_version.id is null or v_version.estado <> 'cargada' then
    raise exception using errcode = 'P0001', message = 'version_no_cargada';
  end if;
  if (v_version.verificacion->>'aprobada') is distinct from 'true' then
    raise exception using errcode = 'P0001', message = 'verificacion_pendiente';
  end if;
  if (select estado from public.edu_cursos where id = v_version.curso_id) = 'archivado' then
    raise exception using errcode = 'P0001', message = 'curso_archivado';
  end if;
  update public.edu_versiones
     set estado = 'publicada', publicada_en = now()
   where id = p_version_id;
  perform public.edu_aplicar_vigente(v_version.curso_id, p_version_id);
end;
$$;

-- Retirar una cargada la descarta; retirar la vigente vuelve a la anterior
-- publicada, y sin ninguna el curso vuelve a borrador.
create function public.edu_retirar_version(p_version_id uuid)
returns void
language plpgsql
security definer set search_path = ''
as $$
declare
  v_version public.edu_versiones%rowtype;
begin
  perform public.edu_exigir_admin();
  -- Primero el curso, luego la versión: dos acciones sobre el mismo curso se
  -- turnan y la vigente se decide con lo que la otra ya confirmó.
  perform 1 from public.edu_cursos
   where id = (select curso_id from public.edu_versiones where id = p_version_id)
     for update;
  select * into v_version from public.edu_versiones where id = p_version_id for update;
  if v_version.id is null or v_version.estado = 'retirada' then
    raise exception using errcode = 'P0001', message = 'version_ya_retirada';
  end if;
  update public.edu_versiones set estado = 'retirada' where id = p_version_id;
  if (select version_vigente_id from public.edu_cursos where id = v_version.curso_id) = p_version_id then
    perform public.edu_aplicar_vigente(
      v_version.curso_id,
      (select id from public.edu_versiones
        where curso_id = v_version.curso_id and estado = 'publicada'
        order by numero desc
        limit 1)
    );
  end if;
end;
$$;

-- --------------------------------------------------------------------------- --
-- Permisos
-- --------------------------------------------------------------------------- --

revoke all on function public.edu_insertar_version(jsonb, text, text, uuid) from public, anon, authenticated;
grant execute on function public.edu_insertar_version(jsonb, text, text, uuid) to service_role;
revoke all on function public.edu_resumen_vigente(text, text) from public, anon, authenticated;
grant execute on function public.edu_resumen_vigente(text, text) to service_role;

revoke all on function public.edu_exigir_admin() from public, anon, authenticated;
revoke all on function public.edu_aplicar_vigente(uuid, uuid) from public, anon, authenticated;

revoke all on function public.edu_version_privada(uuid) from public, anon;
revoke all on function public.edu_guardar_verificacion(uuid, jsonb) from public, anon;
revoke all on function public.edu_publicar_version(uuid) from public, anon;
revoke all on function public.edu_retirar_version(uuid) from public, anon;
grant execute on function public.edu_version_privada(uuid) to authenticated, service_role;
grant execute on function public.edu_guardar_verificacion(uuid, jsonb) to authenticated, service_role;
grant execute on function public.edu_publicar_version(uuid) to authenticated, service_role;
grant execute on function public.edu_retirar_version(uuid) to authenticated, service_role;

commit;
