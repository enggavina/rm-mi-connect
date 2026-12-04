-- The project PCP status and the cell status remain separate domains.
begin;
alter type public.rm_status_pcp_enum add value if not exists 'pendente';
alter type public.rm_status_pcp_enum add value if not exists 'para_execu__o';
alter type public.rm_status_pcp_enum add value if not exists 'atrasado';

insert into public.rm_option_sets(option_set_key,option_key,bubble_display,attributes,sort_order)
values
 ('status_pcp','pendente','Pendente','{}',15),
 ('status_pcp','para_execu__o','Para execução','{}',16),
 ('status_pcp','atrasado','Atrasado','{}',17)
on conflict(option_set_key,option_key) do nothing;

notify pgrst,'reload schema';
commit;
