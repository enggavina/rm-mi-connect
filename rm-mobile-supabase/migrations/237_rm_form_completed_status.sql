begin;
alter type public.rm_status_registro_enum add value if not exists 'concluido';
insert into public.rm_option_sets(option_set_key,option_key,bubble_display,attributes,sort_order)
values ('status_registro0','concluido','Concluído','{}',4)
on conflict(option_set_key,option_key) do nothing;
commit;
