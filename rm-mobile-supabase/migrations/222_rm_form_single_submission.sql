begin;
set local lock_timeout='5s';

-- Both Android and Operacional Web use the same writer. Serialize the
-- first response for the exact project/cell/model, including offline races.
-- Historical duplicates and original submission receipts stay readable.
do $forms$
declare
 writer text:=pg_get_functiondef('rm_private.submit_form_inspection_core_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,boolean)'::regprocedure);
 replay_anchor constant text:='  if p_client_submission_id is not null then';
 create_anchor constant text:='  v_codigo := rm_private.next_form_sequence_v1(p_form_id);';
begin
 if cardinality(string_to_array(writer,replay_anchor)) is distinct from 2
  or cardinality(string_to_array(writer,create_anchor)) is distinct from 2 then
  raise exception 'Unexpected inspection submission writer';
 end if;
 writer:=replace(writer,replay_anchor,$guard$
  perform pg_advisory_xact_lock(hashtextextended(p_projeto_id::text||':'||p_celula_id::text||':'||p_form_id::text,221));
$guard$||replay_anchor);
 execute replace(writer,create_anchor,$guard$
  if exists(select 1 from public.rm_registros_formulario r where r.projeto_id=p_projeto_id
    and r.celula_id=p_celula_id and r.form_id=p_form_id and r.preenchido) then
   raise exception 'Este formulário já foi respondido neste projeto e célula. Consulte as respostas enviadas.'
    using errcode='PT409',detail='form_already_submitted';
  end if;
$guard$||create_anchor);
end
$forms$;

commit;
