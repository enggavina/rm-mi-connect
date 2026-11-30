begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.rm_online_receiving_lookup_v1(
  p_auth_user_id uuid, p_session_id uuid, p_operator_token text, p_workshop_context jsonb,
  p_kind text, p_query text
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid;
  office uuid;
  tablet uuid;
  tablet_admin boolean;
  term text := btrim(p_query);
  target uuid;
  items jsonb;
begin
  if p_kind is null or p_kind not in ('clients', 'client_id', 'project')
    or term is null or octet_length(term) > 400 or (p_kind <> 'clients' and term = '') then
    raise exception 'Consulta de recebimento inválida.' using errcode = '22023';
  end if;
  select i.operator_subject into actor
  from rm_private.online_operator_identity_v1(p_auth_user_id, p_session_id, p_operator_token) i;
  if actor is null then
    raise exception 'Identifique novamente o operador.' using errcode = '28000';
  end if;
  office := rm_private.online_workshop_context_v1(p_workshop_context, p_auth_user_id, actor);
  if office is null then
    raise exception 'Oficina indisponível.' using errcode = '42501';
  end if;
  if term ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    target := term::uuid;
  end if;

  if p_kind in ('clients', 'client_id') then
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.nome) order by c.nome, c.id), '[]') into items
    from (
      select r.id, r.nome from public.rm_clientes r
      where rm_private.workshop_read_owned_v1('client', r.id, office)
        and (case when p_kind = 'client_id' then r.id = target
          else term = '' or strpos(lower(r.nome), lower(term)) > 0 end)
      order by r.nome, r.id limit 35
    ) c;
  else
    select d.tablet_user_id, u.perfil = 'administrador' into tablet, tablet_admin
    from rm_private.operator_delegations d join public.rm_users u on u.id = d.tablet_user_id
    where d.auth_user_id = p_auth_user_id and d.operator_id = actor
      and d.token_hash = extensions.digest(p_operator_token, 'sha256');
    select coalesce(jsonb_agg(to_jsonb(p) order by p.number, p.id), '[]') into items
    from (
      select r.id, r.numero as number, r.nome as name, r.descricao_equipamento as equipment,
        c.id as client_id, c.nome as client
      from public.rm_projetos r
      left join public.rm_clientes c on c.id = r.cliente_id
        and rm_private.workshop_read_owned_v1('client', c.id, office)
      where r.equipamento_id is not null and r.data_real_de_entrega is null
        and (r.status_pcp is null or r.status_pcp not in ('cancelado', 'finalizando_para_faturar'))
        and (case when target is not null then r.id = target else lower(btrim(r.numero)) = lower(term) end)
        and rm_private.workshop_project_owned_v1(r.id, office)
        and (tablet_admin or r.created_by_user_id = actor or exists (
          select 1 from public.rm_celulas_projeto a
          join public.rm_tablet_celula_users t on t.celula_id = a.celula_id and t.usuario_id = tablet
          where a.projeto_id = r.id and rm_private.workshop_cell_owned_v1(a.celula_id, office)
            and rm_private.operator_can_access_cell(actor, a.celula_id)
        ))
      order by r.numero, r.id limit 10
    ) p;
  end if;
  return jsonb_build_object('workshop_id', office, 'kind', p_kind, 'items', items);
end
$$;

revoke all on function public.rm_online_receiving_lookup_v1(uuid,uuid,text,jsonb,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.rm_online_receiving_lookup_v1(uuid,uuid,text,jsonb,text,text) to service_role;
notify pgrst, 'reload schema';
commit;
