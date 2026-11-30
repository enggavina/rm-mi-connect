\set ON_ERROR_STOP on
begin;

create function pg_temp.ri_id(n int) returns uuid language sql immutable as $$
  select ('15110000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.ri_assert(ok boolean, description text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL: %', description; end if;
end
$$;
create function pg_temp.ri_lookup(office int, kind text, query text) returns jsonb language sql as $$
  select public.rm_online_receiving_lookup_v1(pg_temp.ri_id(10+n), pg_temp.ri_id(20+n), repeat(n::text, 64),
    jsonb_build_object('version', 2, 'application', 'em', 'channel', 'mobile',
      'authority', 'https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',
      'workshop', jsonb_build_object('id', pg_temp.ri_id(n), 'code', case n when 1 then 'BMA' else 'BRJ' end,
        'name', 'Oficina local', 'active', true, 'revision', 1, 'updated_at', statement_timestamp()),
      'principals', jsonb_build_array(
        jsonb_build_object('kind', 'device', 'issuer', 'https://ellpxfbsrbhblyizvbbk.supabase.co/auth/v1',
          'subject', pg_temp.ri_id(10+n), 'revision', 1),
        jsonb_build_object('kind', 'operator', 'issuer', 'https://ellpxfbsrbhblyizvbbk.supabase.co/auth/v1',
          'subject', pg_temp.ri_id(40+n), 'revision', 1)),
      'issued_at', statement_timestamp(), 'expires_at', statement_timestamp()+interval '4 minutes'), kind, query)->'items'
    from (select office n) scope
$$;

select rm_private.workshop_adopt_bma_roots_v1((select jsonb_agg(jsonb_build_object('id',pg_temp.ri_id(n),'code',code))
  from (values (1,'BMA'), (2,'BRJ'), (3,'BBH')) offices(n,code)),
  'c45f1ff7d60b695cfa708041e959489b7e05a02ace4bcdce1ff16c8b80d14db2',
  (select count(*) from public.rm_projetos), (select count(*) from public.rm_celulas));
insert into auth.users(id) select pg_temp.ri_id(10+n) from generate_series(1,2) n;
insert into auth.sessions(id,user_id) select pg_temp.ri_id(20+n),pg_temp.ri_id(10+n) from generate_series(1,2) n;
insert into public.rm_users(id,auth_user_id,nome,perfil)
  select pg_temp.ri_id(30+n),pg_temp.ri_id(10+n),'Tablet local '||n,'mobile' from generate_series(1,2) n;
insert into public.rm_users(id,nome,perfil)
  select pg_temp.ri_id(40+n),'Operador local '||n,'mobile' from generate_series(1,2) n;
insert into rm_private.operator_delegations(token_hash,auth_user_id,tablet_user_id,operator_id,expires_at)
  select extensions.digest(repeat(n::text,64),'sha256'),pg_temp.ri_id(10+n),pg_temp.ri_id(30+n),pg_temp.ri_id(40+n),
    clock_timestamp()+interval '1 hour' from generate_series(1,2)n;
insert into public.rm_celulas(id,nome) select pg_temp.ri_id(100+n),'Célula local '||n from generate_series(1,3)n;
insert into rm_private.workshop_cell_ownership(cell_id,workshop_id)
  select pg_temp.ri_id(100+n),pg_temp.ri_id(case n when 2 then 2 else 1 end) from generate_series(1,3)n;
insert into public.rm_tablet_celula_users(celula_id,usuario_id,identidade_id) values
  (pg_temp.ri_id(101),pg_temp.ri_id(31),pg_temp.ri_id(41)),
  (pg_temp.ri_id(102),pg_temp.ri_id(32),pg_temp.ri_id(42)),
  (pg_temp.ri_id(103),pg_temp.ri_id(31),pg_temp.ri_id(42));
insert into public.rm_clientes(id,nome) values
  (pg_temp.ri_id(201),'Cliente local BMA'), (pg_temp.ri_id(202),'Cliente local BRJ');
insert into rm_private.workshop_catalog_ownership(object_kind,object_id,workshop_id)
  select 'client',pg_temp.ri_id(200+n),pg_temp.ri_id(n) from generate_series(1,2)n;
insert into public.rm_projetos(id,numero,nome,cliente_id)
  select pg_temp.ri_id(300+n),'RN-151-'||n,'Projeto local '||n,
    pg_temp.ri_id(case n when 2 then 202 else 201 end) from generate_series(1,3)n;
insert into public.rm_equipamentos(id,projeto_id)
  select pg_temp.ri_id(500+n),pg_temp.ri_id(300+n) from generate_series(1,3)n;
update public.rm_projetos p set equipamento_id=pg_temp.ri_id(500+n)
  from generate_series(1,3)n where p.id=pg_temp.ri_id(300+n);
insert into rm_private.workshop_project_ownership(id,workshop_id)
  select pg_temp.ri_id(300+n),pg_temp.ri_id(case n when 2 then 2 else 1 end) from generate_series(1,3)n;
insert into public.rm_celulas_projeto(id,projeto_id,celula_id,visibilidade,posicao)
  select pg_temp.ri_id(400+n),pg_temp.ri_id(300+n),pg_temp.ri_id(100+n),true,n from generate_series(1,3)n;

select pg_temp.ri_assert(has_function_privilege('service_role','public.rm_online_receiving_lookup_v1(uuid,uuid,text,jsonb,text,text)','execute')
  and not has_function_privilege('authenticated','public.rm_online_receiving_lookup_v1(uuid,uuid,text,jsonb,text,text)','execute')
  and not has_function_privilege('anon','public.rm_online_receiving_lookup_v1(uuid,uuid,text,jsonb,text,text)','execute'),
  'only the trusted server can request an operational lookup');
set local role service_role;
select pg_temp.ri_assert(pg_temp.ri_lookup(1,'project','rn-151-1')->0->>'id'=pg_temp.ri_id(301)::text
  and pg_temp.ri_lookup(2,'project',pg_temp.ri_id(302)::text)->0->>'client_id'=pg_temp.ri_id(202)::text,
  'operator finds the exact OS or QR in the correct workshop');
select pg_temp.ri_assert(pg_temp.ri_lookup(1,'project',pg_temp.ri_id(302)::text)='[]'
  and pg_temp.ri_lookup(2,'project','RN-151-1')='[]'
  and pg_temp.ri_lookup(1,'project','RN-151-3')='[]',
  'outside workshop and common tablet without an operator cell grant disclose no results');
select pg_temp.ri_assert(pg_temp.ri_lookup(1,'clients','')->0->>'id'=pg_temp.ri_id(201)::text
  and jsonb_array_length(pg_temp.ri_lookup(1,'clients',''))=1
  and pg_temp.ri_lookup(2,'client_id',pg_temp.ri_id(201)::text)='[]'
  and pg_temp.ri_lookup(2,'clients','Local')->0->>'id'=pg_temp.ri_id(202)::text,
  'search and direct customer selection enforce the office boundary');
reset role;
rollback;
select 'PASS: scoped receiving lookup, exact OS and QR, restricted cells and client catalog' result;
