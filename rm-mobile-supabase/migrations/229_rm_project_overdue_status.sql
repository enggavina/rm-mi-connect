begin;
set local lock_timeout = '5s';
alter type public.rm_status_pcp_enum add value if not exists 'atrasado';
insert into public.rm_option_sets (option_set_key, option_key, bubble_display, attributes, sort_order)
values ('status_pcp', 'atrasado', 'Atrasado', '{}', 15)
on conflict (option_set_key, option_key) do nothing;
commit;
