begin;
set local lock_timeout='5s';

create collation rm_private.project_list_natural (provider=icu, locale='pt-BR-u-kn-true');

create function rm_private.validate_project_list_view_v1(p_view jsonb)
returns void language plpgsql immutable set search_path='' as $$
declare c jsonb; field text; op text; value text; finish text; kind text;
begin
 if jsonb_typeof(p_view) is distinct from 'object' or octet_length(p_view::text)>3000
  or not p_view?&array['q','match','conditions','sort'] or p_view-array['q','match','conditions','sort']<>'{}'
  or jsonb_typeof(p_view->'q') is distinct from 'string' or length(p_view->>'q')>100
  or coalesce(p_view->>'match','') not in('all','any') or jsonb_typeof(p_view->'conditions') is distinct from 'array'
  or jsonb_array_length(p_view->'conditions')>16 then
  raise exception 'Configuração de filtros inválida.' using errcode='22023';
 end if;
 if p_view->'sort'<>'null' and (jsonb_typeof(p_view->'sort')<>'object'
  or not (p_view->'sort')?&array['column','direction'] or (p_view->'sort')-array['column','direction']<>'{}'
  or coalesce(p_view->'sort'->>'column','') not in('number','equipment','client','status','planned','deadline','updated')
  or coalesce(p_view->'sort'->>'direction','') not in('asc','desc')) then
  raise exception 'Ordenação de projetos inválida.' using errcode='22023';
 end if;
 for c in select rules.value from jsonb_array_elements(p_view->'conditions') as rules(value) loop
  field:=c->>'field'; op:=c->>'op'; value:=c->>'value'; finish:=c->>'end';
  kind:=case
   when field in('number','equipment') then 'text'
   when field in('client','equipmentType','cell','responsible') then 'reference'
   when field in('status','dueState','mobileVisibility') then 'choice'
   when field in('received','created','start','deadline','planned','updated') then 'date' end;
  if jsonb_typeof(c) is distinct from 'object' or not c?&array['field','op','value','end']
   or c-array['field','op','value','end']<>'{}' or kind is null
   or jsonb_typeof(c->'value') is distinct from 'string' or length(value)>100
   or jsonb_typeof(c->'end') is distinct from 'string' or length(finish)>10
   or not coalesce(op in('eq','ne')
    or (op in('empty','not_empty') and field not in('dueState','mobileVisibility'))
    or (kind='text' and op in('contains','not_contains'))
    or (kind='date' and op in('gt','gte','lt','lte','between','period')),false)
   or (op<>'between' and finish<>'')
   or (op in('empty','not_empty') and value<>'')
   or (op not in('empty','not_empty') and btrim(value)='') then
   raise exception 'Campo, operador ou valor do filtro inválido.' using errcode='22023';
  end if;
  if op in('empty','not_empty') then continue; end if;
  if (kind='reference' and not (field='responsible' and value='me') and
       value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
   or (field='status' and value !~ '^[a-z0-9_]{1,64}$')
   or (field='dueState' and value not in('overdue','today','future','no_deadline','closed'))
   or (field='mobileVisibility' and value not in('visible','hidden','mixed','unconfigured'))
   or (op='period' and value not in('today','this_week','next_week','this_month','last_7'))
   or (kind='date' and op<>'period' and
     (value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or not isfinite(value::date)
       or (op='between' and (finish !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or value::date>finish::date)))) then
   raise exception 'Valor do filtro inválido.' using errcode='22023';
  end if;
 end loop;
end $$;

create table rm_private.project_list_views (
 id uuid primary key,
 actor_id uuid not null references public.rm_users(id) on delete cascade,
 workshop_id uuid not null references rm_private.workshop_references(id),
 context text not null default 'projects' check(context='projects'),
 name text not null check(name=btrim(name) and char_length(name) between 1 and 60),
 view jsonb not null check(jsonb_typeof(view)='object' and octet_length(view::text)<=3000),
 is_default boolean not null default false,
 revision integer not null default 1 check(revision>0)
);
create unique index rm_project_list_one_default on rm_private.project_list_views(actor_id,workshop_id,context) where is_default;
create unique index rm_project_list_view_name on rm_private.project_list_views(actor_id,workshop_id,context,lower(name));
alter table rm_private.project_list_views enable row level security;
revoke all on rm_private.project_list_views from public,anon,authenticated,service_role;

create function rm_private.project_list_saved_v1(p_actor uuid,p_office uuid)
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'revision',revision,'name',name,'view',view,'is_default',is_default)
  order by is_default desc,lower(name),id),'[]')
 from rm_private.project_list_views where actor_id=p_actor and workshop_id=p_office and context='projects';
$$;

create function rm_private.project_list_change_v1(p_args jsonb,p_office uuid,p_actor uuid)
returns jsonb language plpgsql set search_path='' as $$
declare cmd jsonb:=p_args->'preference'; op text:=cmd->>'action'; ident uuid; target uuid; n text;
 next_view jsonb; existing rm_private.project_list_views; allowed text[];
begin
 allowed:=case op when 'create' then array['action','id','name','view']
  when 'edit' then array['action','id','revision','name','view']
  when 'duplicate' then array['action','id','revision','copy_id','name']
  when 'delete' then array['action','id','revision']
  when 'default' then array['action','id','revision','enabled'] end;
 if p_args-array['planning','preference']<>'{}' or jsonb_typeof(p_args->'planning') is distinct from 'boolean'
  or jsonb_typeof(cmd) is distinct from 'object' or allowed is null or not cmd?&allowed or cmd-allowed<>'{}'
  or jsonb_typeof(cmd->'id') is distinct from 'string'
  or (op<>'create' and (jsonb_typeof(cmd->'revision') is distinct from 'number' or cmd->>'revision' !~ '^[1-9][0-9]{0,9}$'))
  or (op='duplicate' and jsonb_typeof(cmd->'copy_id') is distinct from 'string')
  or (op='default' and jsonb_typeof(cmd->'enabled') is distinct from 'boolean') then
  raise exception 'Alteração de filtro inválida.' using errcode='22023';
 end if;
 ident:=(cmd->>'id')::uuid;
 perform pg_advisory_xact_lock(hashtextextended('em.projects.views:'||p_actor||':'||p_office,0));
 if op<>'create' then
  select * into existing from rm_private.project_list_views where id=ident and actor_id=p_actor and workshop_id=p_office for update;
  if not found or (cmd->>'revision')::integer<>existing.revision then return '{"error":"conflict"}'; end if;
 end if;

 if op in('create','edit','duplicate') then
  if jsonb_typeof(cmd->'name') is distinct from 'string' or length(btrim(cmd->>'name')) not between 1 and 60 then
   raise exception 'Nome do filtro inválido.' using errcode='22023';
  end if;
  n:=btrim(cmd->>'name');
  next_view:=case when op='duplicate' then existing.view else cmd->'view' end;
  perform rm_private.validate_project_list_view_v1(next_view);
  if not (p_args->>'planning')::boolean and exists(select 1 from jsonb_array_elements(next_view->'conditions') r where r->>'field'='cell') then
   raise exception 'Filtro por célula indisponível.' using errcode='42501';
  end if;
  target:=case when op='duplicate' then (cmd->>'copy_id')::uuid else ident end;
  if op='edit' then
   update rm_private.project_list_views set name=n,view=next_view,revision=revision+1 where id=ident;
  elsif exists(select 1 from rm_private.project_list_views where id=target and actor_id=p_actor and workshop_id=p_office and name=n and view=next_view) then
   return jsonb_build_object('id',target);
  else
   if (select count(*) from rm_private.project_list_views where actor_id=p_actor and workshop_id=p_office)>=30 then
    return '{"error":"limit"}';
   end if;
   insert into rm_private.project_list_views(id,actor_id,workshop_id,name,view) values(target,p_actor,p_office,n,next_view);
  end if;
 elsif op='delete' then
  delete from rm_private.project_list_views where id=ident;
 elsif existing.is_default is distinct from (cmd->>'enabled')::boolean then
  if (cmd->>'enabled')::boolean then
   if not (p_args->>'planning')::boolean and exists(select 1 from jsonb_array_elements(existing.view->'conditions') r where r->>'field'='cell') then
    raise exception 'Filtro por célula indisponível.' using errcode='42501';
   end if;
   update rm_private.project_list_views set is_default=false,revision=revision+1
   where actor_id=p_actor and workshop_id=p_office and context='projects' and is_default;
  end if;
  update rm_private.project_list_views set is_default=(cmd->>'enabled')::boolean,revision=revision+1 where id=ident;
 end if;
 return jsonb_build_object('id',coalesce(target,ident));
exception when unique_violation then return '{"error":"duplicate_name"}';
end $$;

create function rm_private.project_list_civil_day_v1(p_at timestamptz) returns date
language sql immutable set search_path='' as $$
 select case when isfinite(p_at) then (p_at at time zone 'America/Sao_Paulo')::date end;
$$;

create function rm_private.project_list_condition_v1(c jsonb,r jsonb,p_actor uuid,p_today date)
returns boolean language plpgsql immutable set search_path='' as $$
declare f text:=c->>'field'; op text:=c->>'op'; expected text:=c->>'value'; actual text:=r->>f;
 day_value date; week_start date;
begin
 if f='cell' then
  if op='empty' then return jsonb_array_length(r->'cell')=0; end if;
  if op='not_empty' then return jsonb_array_length(r->'cell')>0; end if;
  if op='eq' then return (r->'cell') ? lower(expected); end if;
  return jsonb_array_length(r->'cell')>0 and not ((r->'cell') ? lower(expected));
 end if;
 if op='empty' then return actual is null or btrim(actual)=''; end if;
 if op='not_empty' then return actual is not null and btrim(actual)<>''; end if;
 if actual is null or btrim(actual)='' then return false; end if;
 if f='responsible' and expected='me' then expected:=p_actor::text; end if;
 if f='number' then expected:=regexp_replace(expected,'^\s*OS\s+(?=\S)','','i'); end if;
 if f='mobileVisibility' and expected='visible' and actual='mixed' then actual:='visible'; end if;
 if op='eq' then return lower(btrim(actual))=lower(btrim(expected)); end if;
 if op='ne' then return lower(btrim(actual))<>lower(btrim(expected)); end if;
 if op='contains' then return strpos(lower(actual),lower(expected))>0; end if;
 if op='not_contains' then return strpos(lower(actual),lower(expected))=0; end if;
 day_value:=actual::date;
 case op
  when 'gt' then return day_value>expected::date;
  when 'gte' then return day_value>=expected::date;
  when 'lt' then return day_value<expected::date;
  when 'lte' then return day_value<=expected::date;
  when 'between' then return day_value between expected::date and (c->>'end')::date;
  else
   week_start:=p_today-extract(isodow from p_today)::int+1;
   return case expected when 'today' then day_value=p_today
    when 'this_week' then day_value between week_start and week_start+6
    when 'next_week' then day_value between week_start+7 and week_start+13
    when 'this_month' then date_trunc('month',day_value::timestamp)=date_trunc('month',p_today::timestamp)
    when 'last_7' then day_value between p_today-6 and p_today end;
 end case;
end $$;

create function rm_private.project_list_advanced_v1(p_args jsonb,p_office uuid,p_actor uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 v jsonb; chosen uuid; requested uuid; pageno integer; planning boolean; has_cell boolean; default_blocked boolean:=false;
 term text; ord text; direction text; today date:=rm_private.project_list_civil_day_v1(statement_timestamp());
 visibility_cell uuid; office_cells uuid[];
 result jsonb; blank constant jsonb:='{"q":"","match":"all","conditions":[],"sort":null}';
begin
 if jsonb_typeof(p_args->'planning') is distinct from 'boolean' or jsonb_typeof(p_args->'page') is distinct from 'number'
  or p_args->>'page' !~ '^[1-9][0-9]{0,4}$' or (p_args->>'page')::integer>10000
  or not p_args?&array['advanced','planning','page','view','saved']
  or p_args-array['advanced','planning','page','view','saved']<>'{}'
  or p_args->'advanced' is distinct from 'true'::jsonb or jsonb_typeof(p_args->'saved') not in('null','string') then
  raise exception 'Consulta de projetos inválida.' using errcode='22023';
 end if;
 pageno:=(p_args->>'page')::int;
 planning:=(p_args->>'planning')::boolean;
 requested:=(p_args->>'saved')::uuid;
 if requested is not null then
  select id,view into chosen,v from rm_private.project_list_views where id=requested and actor_id=p_actor and workshop_id=p_office;
 elsif p_args->'view'='null' then
  select id,view into chosen,v from rm_private.project_list_views where actor_id=p_actor and workshop_id=p_office and context='projects' and is_default;
 end if;
 if p_args->'view'<>'null' then v:=p_args->'view'; end if;
 v:=coalesce(v,blank);
 perform rm_private.validate_project_list_view_v1(v);
 has_cell:=exists(select 1 from jsonb_array_elements(v->'conditions') c where c->>'field'='cell');
 if has_cell and not planning then
  if requested is not null or p_args->'view'<>'null' then raise exception 'Filtro por célula indisponível.' using errcode='42501';end if;
  v:=blank;chosen:=null;has_cell:=false;default_blocked:=true;
 end if;
 term:=lower(regexp_replace(btrim(v->>'q'),'^OS\s+(?=\S)','','i'));
 ord:=coalesce(v->'sort'->>'column','updated');
 direction:=coalesce(v->'sort'->>'direction','desc');
 select array(select co.cell_id from rm_private.workshop_cell_ownership co where co.workshop_id=p_office) into office_cells;
 if v->>'match'='all' then
  select case when count(*)=1 then min(c->>'value')::uuid end into visibility_cell
   from jsonb_array_elements(v->'conditions') c where c->>'field'='cell' and c->>'op'='eq';
 end if;

 with rules as materialized (
  select r rule,case when r->>'field'='cell' and r->>'op' not in('empty','not_empty')
   then rm_private.workshop_cell_owned_v1((r->>'value')::uuid,p_office) else true end allowed
  from jsonb_array_elements(v->'conditions') r
 ), scoped as materialized (
  select p.id,p.numero,p.nome,p.status_pcp,p.data_prevista_final,p.data_contratual,p.data_real_de_entrega,p.updated_at,m.mobile_visibility,
   regexp_replace(nullif(btrim(p.numero),''),'^OS\s+(?=\S)','','i') number_key,
   coalesce(nullif(btrim(c.nome),''),nullif(btrim(p.cliente_nome_exportacao),'')) client_name,
   coalesce(nullif(btrim(e.descricao),''),nullif(btrim(p.descricao_equipamento),''),nullif(btrim(p.nome),'')) equipment,
   p.gestor_responsavel_id,u.nome responsible_name,coalesce(os.sort_order,2147483647) status_rank,
   case when jsonb_array_length(v->'conditions')>0 then jsonb_build_object('number',regexp_replace(p.numero,'^\s*OS\s+(?=\S)','','i'),
    'client',c.id,'equipment',coalesce(nullif(btrim(e.descricao),''),nullif(btrim(p.descricao_equipamento),''),nullif(btrim(p.nome),'')),
    'equipmentType',t.id,'status',p.status_pcp,'cell',coalesce(cells.ids,'[]'::jsonb),'responsible',p.gestor_responsavel_id,
    'mobileVisibility',m.mobile_visibility,'received',rm_private.project_list_civil_day_v1(coalesce(p.chegada_do_equipamento,p.created_at)),
    'created',rm_private.project_list_civil_day_v1(p.created_at),'start',rm_private.project_list_civil_day_v1(p.data_prevista_inicio),
    'deadline',rm_private.project_list_civil_day_v1(p.data_contratual),'planned',rm_private.project_list_civil_day_v1(p.data_prevista_final),
    'updated',rm_private.project_list_civil_day_v1(p.updated_at),
    'dueState',case when p.data_real_de_entrega is not null or p.status_pcp::text in ('cancelado','finalizando_para_faturar','finalizado') then 'closed'
     when not coalesce(isfinite(p.data_contratual),false) then 'no_deadline'
     when rm_private.project_list_civil_day_v1(p.data_contratual)<today then 'overdue'
     when rm_private.project_list_civil_day_v1(p.data_contratual)=today then 'today' else 'future' end) end fields
  from rm_private.workshop_project_ownership own
  join public.rm_projetos p on p.id=own.id
  left join public.rm_clientes c on c.id=p.cliente_id and rm_private.workshop_read_visible_v1('client',c.id,p_office)
  left join public.rm_equipamentos e on e.id=p.equipamento_id and e.projeto_id=p.id
  left join public.rm_tipos_equipamento t on t.id=rm_private.effective_project_type_v1(p) and rm_private.workshop_read_visible_v1('equipment_type',t.id,p_office)
  cross join lateral (select public.rm_project_mobile_visibility_v1(p.id,visibility_cell,office_cells) mobile_visibility) m
  left join public.rm_users u on u.id=p.gestor_responsavel_id
  left join public.rm_option_sets os on os.option_set_key='status_pcp' and os.option_key=p.status_pcp::text
  left join lateral (select jsonb_agg(a.celula_id) ids from public.rm_celulas_projeto a
    join rm_private.workshop_cell_ownership co on co.cell_id=a.celula_id and co.workshop_id=p_office
    where has_cell and a.projeto_id=p.id and not a.retirada) cells on true
  where own.workshop_id=p_office
 ), filtered as (
  select s.* from scoped s where
   (term='' or strpos(lower(concat_ws(' ',s.number_key,s.nome,s.client_name,s.equipment)),term)>0)
   and (s.fields is null or (select coalesce(case when v->>'match'='any' then bool_or(ok) else bool_and(ok) end,true)
    from (select r.allowed and rm_private.project_list_condition_v1(r.rule,s.fields,p_actor,today) ok from rules r) checks))
 ), ranked as (
  select f.*,row_number() over (order by
   case when direction='asc' then case ord when 'number' then f.number_key when 'equipment' then f.equipment when 'client' then f.client_name end end collate rm_private.project_list_natural asc nulls last,
   case when direction='desc' then case ord when 'number' then f.number_key when 'equipment' then f.equipment when 'client' then f.client_name end end collate rm_private.project_list_natural desc nulls last,
   case when direction='asc' and ord='status' and f.status_pcp is not null then f.status_rank end asc nulls last,
   case when direction='desc' and ord='status' and f.status_pcp is not null then f.status_rank end desc nulls last,
   case when direction='asc' then case ord when 'planned' then f.data_prevista_final when 'deadline' then f.data_contratual when 'updated' then f.updated_at end end asc nulls last,
   case when direction='desc' then case ord when 'planned' then f.data_prevista_final when 'deadline' then f.data_contratual when 'updated' then f.updated_at end end desc nulls last,
   f.id) as position from filtered f
 ), paging as (
  select count(*) total,least(pageno,greatest(1,ceil(count(*)/25.0)::int)) page from ranked
 )
 select jsonb_build_object(
  'view',v,'selected',chosen,'defaultBlocked',default_blocked,'saved',rm_private.project_list_saved_v1(p_actor,p_office),
  'total',p.total,'page',p.page,'pageSize',25,
  'rows',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'numero',r.numero,'cliente_nome',r.client_name,
     'equipamento',r.equipment,'status_pcp',r.status_pcp,'data_prevista_final',r.data_prevista_final,
     'data_contratual',r.data_contratual,'data_real_de_entrega',r.data_real_de_entrega,
     'mobile_visibility',r.mobile_visibility,'updated_at',r.updated_at) order by r.position)
    from ranked r where r.position between (p.page-1)*25+1 and p.page*25),'[]'),
  'choices',jsonb_build_object(
   'client',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'label',c.nome) order by c.nome,c.id)
     from public.rm_clientes c where rm_private.workshop_read_visible_v1('client',c.id,p_office) and c.nome is not null),'[]'),
   'equipmentType',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'label',t.nome) order by t.nome,t.id)
     from public.rm_tipos_equipamento t where rm_private.workshop_read_visible_v1('equipment_type',t.id,p_office) and t.nome is not null),'[]'),
   'cell',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'label',c.nome) order by c.nome,c.id)
     from public.rm_celulas c where planning and rm_private.workshop_cell_owned_v1(c.id,p_office)),'[]'),
   'responsible',coalesce((select jsonb_agg(jsonb_build_object('id',u.gestor_responsavel_id,'label',u.responsible_name) order by u.responsible_name,u.gestor_responsavel_id)
      from (select distinct gestor_responsavel_id,responsible_name from scoped where responsible_name is not null) u),'[]'),
   'status',coalesce((select jsonb_agg(jsonb_build_object('id',o.option_key,'label',o.bubble_display) order by o.sort_order,o.option_key)
     from public.rm_option_sets o where o.option_set_key='status_pcp' and o.is_active),'[]')
  )) into result from paging p;
 return result;
end $$;

-- Extend the existing project permit. Its authenticated actor, signed
-- arguments, workshop, expiry and one-use validation stay intact.
do $dispatch$
declare d text:=pg_get_functiondef('public.rm_web_workshop_read_v1(uuid,text,jsonb)'::regprocedure);
 marker constant text:='when ''project_list'' then rm_private.workshop_project_read_data_v1(p_resource,p_args,permit.workshop_id)';
begin
 if cardinality(string_to_array(d,marker))<>2 then raise exception 'Contrato da listagem de projetos divergente';end if;
 execute replace(d,marker,$s$when 'project_list' then case
  when p_args ? 'advanced' then rm_private.project_list_advanced_v1(p_args,permit.workshop_id,actor.id)
  when p_args ? 'preference' then rm_private.project_list_change_v1(p_args,permit.workshop_id,actor.id)
  else rm_private.workshop_project_read_data_v1(p_resource,p_args,permit.workshop_id) end$s$);
end
$dispatch$;

revoke all on function rm_private.validate_project_list_view_v1(jsonb),rm_private.project_list_saved_v1(uuid,uuid),
 rm_private.project_list_change_v1(jsonb,uuid,uuid),rm_private.project_list_civil_day_v1(timestamptz),
 rm_private.project_list_condition_v1(jsonb,jsonb,uuid,date),rm_private.project_list_advanced_v1(jsonb,uuid,uuid)
 from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
