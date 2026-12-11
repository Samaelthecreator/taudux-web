-- Educación autoprogresiva, fase 3 (Acceso), alcance reducido: el admin
-- inscribe alumnos pegando sus correos (§5.2), los mueve de grupo, los da de
-- baja y asigna docentes por correo. Especificación §5.2 y §8.3; diseño en el
-- F3 de la feature (L49).
--
-- QUÉ NO ESTÁ AQUÍ, A PROPÓSITO (decisión del 2026-12-11, L49): el canje por
-- código (§5.1), el grupo abierto y la inscripción a un curso público (§5.3)
-- llegan en F3b. Hasta entonces edu_codigos queda sin uso y ningún grupo
-- abierto se crea desde el navegador.
--
-- LO QUE YA RESUELVE 0055 Y NO SE REPITE AQUÍ: crear, renombrar y archivar
-- grupos, y quitar docentes, son escrituras directas del admin (políticas
-- edu_grupos_write_admin y edu_grupo_docentes_write_admin). Lo que vive aquí
-- es lo que el navegador no puede hacer: escribir inscripciones (no tienen
-- grant) y buscar personas por correo (auth.users no se lee desde el cliente).
--
-- CORREOS. Se normalizan (minúsculas, sin espacios en los extremos) y se
-- quitan repetidos. Un correo sin cuenta en Taudux no detiene a los demás: se
-- reporta aparte para que la pantalla lo marque en rojo. Un correo mal escrito
-- cae ahí también; los espacios de en medio NO se quitan, porque
-- «a b@x.com» terminaría inscribiendo a la cuenta ab@x.com, que es otra persona.
--
-- EL GRUPO ABIERTO queda fuera de todo esto: es de la autoinscripción (F3b) y
-- no tiene docente (§4.1). Ninguna función de aquí asigna, mueve ni pone
-- docentes en él.
--
-- UNA BAJA QUE VUELVE A ASIGNARSE se reactiva en el grupo elegido, en la
-- misma fila: conserva su progreso y sus envíos (unique user_id, curso_id).
--
-- NÚMERO PROVISIONAL, como 0055 y 0056: se renumera antes del merge a main si
-- otra migración entra antes.

begin;

do $preflight$
begin
  if to_regclass('public.edu_inscripciones') is null then
    raise exception using
      errcode = 'P0001',
      message = '0057 preflight failed: public.edu_inscripciones is required (0055)';
  end if;
  if to_regprocedure('public.edu_exigir_admin()') is null then
    raise exception using
      errcode = 'P0001',
      message = '0057 preflight failed: public.edu_exigir_admin() is required (0056)';
  end if;
end
$preflight$;

-- --------------------------------------------------------------------------- --
-- Auxiliares (no se ejecutan desde el navegador)
-- --------------------------------------------------------------------------- --

-- Minúsculas y sin espacios en los extremos (tabs y saltos de línea incluidos).
create function public.edu_normalizar_correo(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(coalesce(p_email, ''), '^\s+|\s+$', '', 'g'));
$$;

-- El grupo, bloqueado, si admite inscripciones o docentes nuevos. Las
-- funciones de abajo bloquean siempre primero el grupo y después la
-- inscripción: con el orden contrario, asignar y mover a la vez podían
-- trabarse entre sí.
create function public.edu_grupo_para_asignar(p_grupo_id uuid)
returns public.edu_grupos
language plpgsql
security definer set search_path = ''
as $$
declare
  v_grupo public.edu_grupos%rowtype;
begin
  select * into v_grupo from public.edu_grupos where id = p_grupo_id for update;
  if v_grupo.id is null then
    raise exception using errcode = 'P0001', message = 'grupo_no_existe';
  end if;
  if v_grupo.archivado then
    raise exception using errcode = 'P0001', message = 'grupo_archivado';
  end if;
  if v_grupo.es_abierto then
    raise exception using errcode = 'P0001', message = 'grupo_abierto';
  end if;
  if (select estado from public.edu_cursos where id = v_grupo.curso_id) = 'archivado' then
    raise exception using errcode = 'P0001', message = 'curso_archivado';
  end if;
  return v_grupo;
end;
$$;

-- --------------------------------------------------------------------------- --
-- Funciones del admin (las llama el navegador; adentro se exige es_admin)
-- --------------------------------------------------------------------------- --

-- §5.2: devuelve {asignados, ya_inscritos, sin_cuenta}, en el orden en que
-- llegaron los correos. Los ya inscritos (activos) no se mueven.
create function public.edu_asignar_manual(p_grupo_id uuid, p_emails text[])
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  v_grupo        public.edu_grupos%rowtype;
  v_email        text;
  v_user_id      uuid;
  v_inscripcion  public.edu_inscripciones%rowtype;
  v_id           uuid;
  v_asignados    jsonb := '[]';
  v_ya_inscritos jsonb := '[]';
  v_sin_cuenta   jsonb := '[]';
begin
  perform public.edu_exigir_admin();
  if coalesce(cardinality(p_emails), 0) > 500 then
    raise exception using errcode = 'P0001', message = 'demasiados_correos';
  end if;
  v_grupo := public.edu_grupo_para_asignar(p_grupo_id);

  for v_email in
    select correo
      from (
        select public.edu_normalizar_correo(e) as correo, min(orden) as primero
          from unnest(coalesce(p_emails, array[]::text[])) with ordinality as t(e, orden)
         group by 1
      ) normalizados
     where correo <> ''
     order by primero
  loop
    select id into v_user_id from auth.users where lower(email) = v_email limit 1;
    if v_user_id is null then
      v_sin_cuenta := v_sin_cuenta || to_jsonb(v_email);
      continue;
    end if;

    insert into public.edu_inscripciones (user_id, curso_id, grupo_id, origen, asignado_por)
    values (v_user_id, v_grupo.curso_id, v_grupo.id, 'manual', auth.uid())
    on conflict on constraint edu_inscripciones_una_por_curso do nothing
    returning id into v_id;

    if v_id is not null then
      v_asignados := v_asignados || jsonb_build_object(
        'email', v_email, 'user_id', v_user_id, 'reactivada', false);
      continue;
    end if;

    select * into v_inscripcion from public.edu_inscripciones
     where user_id = v_user_id and curso_id = v_grupo.curso_id
       for update;
    if v_inscripcion.estado = 'activa' then
      v_ya_inscritos := v_ya_inscritos || jsonb_build_object(
        'email', v_email,
        'grupo_id', v_inscripcion.grupo_id,
        'grupo_nombre', (select nombre from public.edu_grupos where id = v_inscripcion.grupo_id));
    else
      -- El código de la inscripción anterior era de otro grupo: se suelta.
      update public.edu_inscripciones
         set estado = 'activa', grupo_id = v_grupo.id, codigo_id = null,
             origen = 'manual', asignado_por = auth.uid()
       where id = v_inscripcion.id;
      v_asignados := v_asignados || jsonb_build_object(
        'email', v_email, 'user_id', v_user_id, 'reactivada', true);
    end if;
  end loop;

  return jsonb_build_object(
    'asignados', v_asignados, 'ya_inscritos', v_ya_inscritos, 'sin_cuenta', v_sin_cuenta);
end;
$$;

-- Mover de grupo, dentro del mismo curso. El progreso es de la inscripción,
-- así que viaja con ella.
create function public.edu_mover_inscripcion(p_inscripcion_id uuid, p_grupo_id uuid)
returns void
language plpgsql
security definer set search_path = ''
as $$
declare
  v_inscripcion public.edu_inscripciones%rowtype;
  v_grupo       public.edu_grupos%rowtype;
begin
  perform public.edu_exigir_admin();
  v_grupo := public.edu_grupo_para_asignar(p_grupo_id);
  select * into v_inscripcion from public.edu_inscripciones where id = p_inscripcion_id for update;
  if v_inscripcion.id is null then
    raise exception using errcode = 'P0001', message = 'inscripcion_no_existe';
  end if;
  if v_grupo.curso_id <> v_inscripcion.curso_id then
    raise exception using errcode = 'P0001', message = 'grupo_de_otro_curso';
  end if;
  update public.edu_inscripciones
     set grupo_id = v_grupo.id, codigo_id = null
   where id = p_inscripcion_id;
end;
$$;

-- La baja conserva progreso y envíos; el alumno pierde el acceso al contenido
-- (edu_es_alumno exige 'activa'). Repetirla no falla.
create function public.edu_dar_baja(p_inscripcion_id uuid)
returns void
language plpgsql
security definer set search_path = ''
as $$
begin
  perform public.edu_exigir_admin();
  update public.edu_inscripciones set estado = 'baja' where id = p_inscripcion_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'inscripcion_no_existe';
  end if;
end;
$$;

-- Docente por correo: {resultado: asignado | ya_asignado | sin_cuenta}. En
-- los cursos abiertos no hay docente (§4.1).
create function public.edu_asignar_docente(p_grupo_id uuid, p_email text)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  v_grupo   public.edu_grupos%rowtype;
  v_user_id uuid;
begin
  perform public.edu_exigir_admin();
  v_grupo := public.edu_grupo_para_asignar(p_grupo_id);
  select id into v_user_id from auth.users
   where lower(email) = public.edu_normalizar_correo(p_email)
   limit 1;
  if v_user_id is null then
    return jsonb_build_object('resultado', 'sin_cuenta');
  end if;
  insert into public.edu_grupo_docentes (grupo_id, user_id, asignado_por)
  values (v_grupo.id, v_user_id, auth.uid())
  on conflict do nothing;
  return jsonb_build_object(
    'resultado', case when found then 'asignado' else 'ya_asignado' end,
    'user_id', v_user_id);
end;
$$;

-- Alumnos y docentes de un grupo con su correo y nombre, para la pantalla del
-- admin. Los correos viven en auth.users, que el navegador no lee.
create function public.edu_personas_grupo(p_grupo_id uuid)
returns jsonb
language plpgsql
stable
security definer set search_path = ''
as $$
begin
  perform public.edu_exigir_admin();
  if not exists (select 1 from public.edu_grupos where id = p_grupo_id) then
    raise exception using errcode = 'P0001', message = 'grupo_no_existe';
  end if;
  return jsonb_build_object(
    'alumnos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'inscripcion_id', i.id,
               'user_id', i.user_id,
               'email', u.email,
               'nombre', nullif(concat_ws(' ', p.nombre, p.apellidos), ''),
               'estado', i.estado,
               'origen', i.origen,
               'inscrito_en', i.inscrito_en,
               'ultima_actividad_en', i.ultima_actividad_en)
             order by u.email)
        from public.edu_inscripciones i
        join auth.users u on u.id = i.user_id
        left join public.perfiles p on p.id = i.user_id
       where i.grupo_id = p_grupo_id), '[]'::jsonb),
    'docentes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', d.user_id,
               'email', u.email,
               'nombre', nullif(concat_ws(' ', p.nombre, p.apellidos), ''))
             order by u.email)
        from public.edu_grupo_docentes d
        join auth.users u on u.id = d.user_id
        left join public.perfiles p on p.id = d.user_id
       where d.grupo_id = p_grupo_id), '[]'::jsonb)
  );
end;
$$;

-- --------------------------------------------------------------------------- --
-- Permisos
-- --------------------------------------------------------------------------- --

revoke all on function public.edu_normalizar_correo(text) from public, anon, authenticated;
revoke all on function public.edu_grupo_para_asignar(uuid) from public, anon, authenticated;

revoke all on function public.edu_asignar_manual(uuid, text[]) from public, anon;
revoke all on function public.edu_mover_inscripcion(uuid, uuid) from public, anon;
revoke all on function public.edu_dar_baja(uuid) from public, anon;
revoke all on function public.edu_asignar_docente(uuid, text) from public, anon;
revoke all on function public.edu_personas_grupo(uuid) from public, anon;
grant execute on function public.edu_asignar_manual(uuid, text[]) to authenticated, service_role;
grant execute on function public.edu_mover_inscripcion(uuid, uuid) to authenticated, service_role;
grant execute on function public.edu_dar_baja(uuid) to authenticated, service_role;
grant execute on function public.edu_asignar_docente(uuid, text) to authenticated, service_role;
grant execute on function public.edu_personas_grupo(uuid) to authenticated, service_role;

commit;
