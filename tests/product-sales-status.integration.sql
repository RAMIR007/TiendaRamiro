-- Pruebas sintéticas en PostgreSQL 17 efímero.
do $test$
declare v_result jsonb;v_before int;v_actor uuid:='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';v_stock int;v_active bool;
begin
 if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name='sales_status') then raise exception 'missing sales_status';end if;
 insert into public.products(id,name,category,price_cents,stock,supplier_available,active,sales_status) values
 ('80000000-0000-4000-8000-000000000001','Available test item','tecnologia',2500,3,false,true,'disponible'),
 ('80000000-0000-4000-8000-000000000002','Reserved test item','moda',3000,2,false,true,'reservado'),
 ('80000000-0000-4000-8000-000000000003','Sold test item','hogar',3500,1,false,true,'vendido');
 select count(*) into v_before from public.orders;
 begin perform public.create_order('Cliente prueba','53512345678','La Habana, Cuba',null,'domicilio',null,jsonb_build_array(jsonb_build_object('product_id','80000000-0000-4000-8000-000000000002','quantity',1)));raise exception 'TEST_FAIL reserved accepted';
 exception when others then if sqlerrm like 'TEST_FAIL%' then raise;end if;if position('reservado' in lower(sqlerrm))=0 then raise exception 'wrong reserved error: %',sqlerrm;end if;end;
 if (select count(*) from public.orders)<>v_before then raise exception 'reserved checkout left order';end if;
 begin perform public.create_order('Cliente prueba','53512345678','La Habana, Cuba',null,'domicilio',null,jsonb_build_array(jsonb_build_object('product_id','80000000-0000-4000-8000-000000000003','quantity',1)));raise exception 'TEST_FAIL sold accepted';
 exception when others then if sqlerrm like 'TEST_FAIL%' then raise;end if;if position('vendido' in lower(sqlerrm))=0 then raise exception 'wrong sold error: %',sqlerrm;end if;end;
 if (select count(*) from public.orders)<>v_before then raise exception 'sold checkout left order';end if;
 v_result:=public.create_order('Cliente prueba','53512345678','La Habana, Cuba',null,'domicilio',null,jsonb_build_array(jsonb_build_object('product_id','80000000-0000-4000-8000-000000000001','quantity',1)));
 if (v_result->>'total_cents')::int<>2500 then raise exception 'incorrect total';end if;
 select stock,active into v_stock,v_active from public.products where id='80000000-0000-4000-8000-000000000001';
 perform set_config('request.jwt.claim.sub',v_actor::text,true);update public.products set sales_status='reservado' where id='80000000-0000-4000-8000-000000000001';
 if (select stock from public.products where id='80000000-0000-4000-8000-000000000001')<>v_stock or (select active from public.products where id='80000000-0000-4000-8000-000000000001') is distinct from v_active then raise exception 'status changed stock/active';end if;
 if not exists(select 1 from public.audit_logs where user_label=v_actor::text and action like '%estado comercial disponible → reservado%') then raise exception 'missing status audit';end if;
 begin update public.products set sales_status='invalid' where id='80000000-0000-4000-8000-000000000001';raise exception 'TEST_FAIL invalid accepted';exception when check_violation then null;end;
 if to_regprocedure('public.create_order(text,text,text,text,text,text,jsonb)') is null or to_regprocedure('public.create_order(text,text,text,text,text,text,jsonb,text)') is null or to_regprocedure('private.create_order(text,text,text,text,text,text,jsonb,text)') is null then raise exception 'checkout wrappers missing';end if;
end; $test$;
