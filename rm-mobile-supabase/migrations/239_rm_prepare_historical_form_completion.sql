begin;
set local lock_timeout='5s';

create table rm_private.form_completion_migration_events (
 record_id uuid primary key,
 project_id uuid not null,
 previous_status public.rm_status_registro_enum not null,
 previous_updated_at timestamptz not null,
 migrated_at timestamptz not null default clock_timestamp(),
 executed_by name not null default session_user
);
alter table rm_private.form_completion_migration_events enable row level security;
revoke all on rm_private.form_completion_migration_events from public,anon,authenticated,service_role;

-- Operator, answers and approval records remain unchanged. An explicit list
-- is required to apply, and preview works in a read-only transaction.
create function rm_private.prepare_historical_form_completion_v1(p_records uuid[] default null,p_apply boolean default false)
returns table(record_id uuid,project_id uuid,classification text) language plpgsql set search_path='' as $$
declare
 pending public.rm_registros_formulario;
 current record;
 answers jsonb;
 outcome text;
begin
 if p_apply and (coalesce(cardinality(p_records),0) not between 1 and 1000 or array_position(p_records,null) is not null) then
   raise exception 'Informe os registros aprovados para migração.' using errcode='22023';
 end if;
 for pending in select r.* from public.rm_registros_formulario r
   where r.status::text in ('em_an_lise','reprovado','direcionado')
     and (p_records is null or r.id=any(p_records))
   order by r.id
 loop
   outcome := case
     when pending.status::text='reprovado' then 'historico_reprovado'
     when pending.status='direcionado' then 'correcao_pendente'
     when not pending.preenchido or pending.data_conclusao is null then 'preenchimento_incompleto'
     when not exists(select 1 from public.rm_form_template_versions v
       where v.form_id=pending.form_id and v.draft_id is not null and not v.legacy) then 'versao_historica_a_conferir'
     else 'validavel' end;
   if outcome='validavel' then
     if p_apply then
       perform pg_advisory_xact_lock(hashtextextended(pending.projeto_id::text,11));
       select r.status,r.updated_at into current from public.rm_registros_formulario r
         where r.id=pending.id for update;
       if not found or current.status<>'em_an_lise' or current.updated_at is distinct from pending.updated_at then
         raise exception 'O formulário mudou. Gere nova simulação.' using errcode='PT409';
       end if;
     end if;
     select jsonb_agg(to_jsonb(a) order by a.id) into answers
       from public.rm_respostas a where a.registro_formulario_id=pending.id;
     if answers is null or exists(select 1 from jsonb_array_elements(answers) a
       where coalesce((a->>'revisar')::boolean,false)) then
       outcome:='preenchimento_incompleto';
     else
       begin
         perform rm_private.validate_form_answers(pending.form_id,answers,true);
         outcome:='conclusao_validada';
       exception when data_exception then
         outcome:='respostas_a_conferir';
       end;
     end if;
     if p_apply and outcome='conclusao_validada' then
       insert into rm_private.form_completion_migration_events(record_id,project_id,previous_status,previous_updated_at)
         values(pending.id,pending.projeto_id,pending.status,pending.updated_at);
       update public.rm_registros_formulario r set status='concluido',
         acao_log=array_append(r.acao_log,'Conclusão pela transição da regra EM-013')
         where r.id=pending.id;
       outcome:='migrado';
     end if;
   end if;
   return query select pending.id,pending.projeto_id,outcome;
 end loop;
end
$$;
revoke all on function rm_private.prepare_historical_form_completion_v1(uuid[],boolean) from public,anon,authenticated,service_role;
commit;
