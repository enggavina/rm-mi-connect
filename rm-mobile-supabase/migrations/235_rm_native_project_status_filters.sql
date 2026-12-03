begin;
set local lock_timeout='5s';
do $migration$
declare
 source text:=pg_get_functiondef('public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)'::regprocedure);
 validate_filter constant text:=$s$(status_key not in('','waiting') and not exists(select 1 from unnest(enum_range(null::public.rm_status_cel_proj_enum)) s where s::text=status_key))$s$;
 use_filter constant text:=$s$c.status::text=status_key or (status_key='waiting' and exists($s$;
 reply constant text:=$s$  return envelope||payload;$s$;
begin
 if strpos(source,validate_filter)=0 or strpos(source,use_filter)=0 or strpos(source,reply)=0 then
   raise exception 'Mudou o contrato de status dos projetos mobile.';
 end if;
 source:=replace(source,validate_filter,$s$(status_key<>'' and (length(status_key)>512 or exists (
   select 1 from unnest(string_to_array(status_key,',')) requested
   where requested<>'waiting' and not exists (
     select 1 from unnest(enum_range(null::public.rm_status_cel_proj_enum)) s where s::text=requested))))$s$);
 source:=replace(source,use_filter,$s$c.status::text=any(string_to_array(status_key,',')) or ('waiting'=any(string_to_array(status_key,',')) and exists($s$);
 execute replace(source,reply,$s$  if p_mode='list_cover' then
   payload:=payload||jsonb_build_object('status_options',(select jsonb_agg(
     jsonb_build_object('value',st::text,'label',coalesce(o.bubble_display,replace(st::text,'_',' ')))
     order by o.sort_order nulls last,st) from unnest(enum_range(null::public.rm_status_cel_proj_enum)) st
     left join public.rm_option_sets o on o.option_set_key='status_cel_proj' and o.option_key=st::text));
  end if;
  return envelope||payload;$s$);
end
$migration$;
commit;
