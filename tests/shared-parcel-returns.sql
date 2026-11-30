begin;
do $$
declare
  ref text:='GLOGTEST123456'; source text:='parcel-test-line'; payload jsonb; discovered jsonb;
  first_id uuid; second_id uuid; rev int; target text:='logistics-test-order'; acct text:='test-logistics';
  base jsonb; assign jsonb; depot uuid:=gen_random_uuid(); collector uuid;
begin
  insert into public.shein_orders(ref,order_date,observed_at,shipment_observations) values(ref,current_date-27,now(),
    '[{"tracking_number":"PKGTST11223","skus":["SKU-TEST"]},{"tracking_number":"PKGTST33211","skus":["SKU-TEST"]}]');
  insert into public.shein_order_items(id,order_ref,sku,supplier_id,product_url,title,size,color,quantity,status)
    values(source,ref,'SKU-TEST','1234','https://fr.shein.com/Test-p-1234.html','Robe test','M','Bleu',2,'delivered');
  discovered:=public.shein_lookup_tracking('pkgtst11223');
  assert jsonb_array_length(discovered)=1 and discovered#>>'{0,articles,0,id}'=source;
  base:=jsonb_build_object('supplier_line',source,'tracking','PKGTST11223','delivered_on',current_date-24,'unit',1,'location','test-a');
  begin perform public.shein_logistics_change('receive',base);raise exception 'ambiguous parcel accepted';
  exception when raise_exception then if sqlerrm<>'contenu_a_confirmer' then raise;end if;end;
  base:=base||'{"verified":true}'::jsonb;
  first_id:=public.shein_logistics_change('receive',base);
  assert first_id=public.shein_logistics_change('receive',base),'duplicate receipt';
  begin perform public.shein_logistics_change('receive',base||'{"unit":2}'::jsonb);raise exception 'location reused';
  exception when raise_exception then if sqlerrm<>'emplacement_occupe' then raise;end if;end;
  second_id:=public.shein_logistics_change('receive',base||'{"unit":2,"location":"test-b","tracking":"PKGTST33211"}');
  payload:=jsonb_build_object('account',acct,'id',target,'normalized_status','payment_received','state','to_pack',
    'items',jsonb_build_array(jsonb_build_object('id','line','sku','SKU-TEST','size','M','quantity',1)));
  insert into public.scalency_records(kind,account,remote_id,payload) values('orders',acct,target,payload);
  assign:=jsonb_build_object('account',acct,'sale',target,'sale_line','line','revision',1);
  perform public.shein_logistics_change('assign',assign||jsonb_build_object('id',first_id));
  begin perform public.shein_logistics_change('assign',assign||jsonb_build_object('id',second_id));raise exception 'sale slot reused';
  exception when raise_exception then if sqlerrm<>'vente_deja_affectee' then raise;end if;end;
  update public.scalency_records set payload=scalency_records.payload||'{"normalized_status":"cancelled"}' where remote_id=target;
  assert (select status='en_stock' from public.items where id=first_id);
  assert (select sale is null and delivered_on=current_date-24 from public.shein_receipts where stock_id=first_id);
  select revision into rev from public.shein_receipts where stock_id=first_id;
  perform public.shein_logistics_change('requested',jsonb_build_object('id',first_id,'revision',rev));
  assert (select status='retour_shein' from public.items where id=first_id);
  begin perform public.shein_logistics_change('refunded',jsonb_build_object('id',first_id,'revision',rev+1));raise exception 'refund skipped deposit';
  exception when raise_exception then if sqlerrm<>'piece_modifiee' then raise;end if;end;
  perform public.shein_logistics_change('deposited',jsonb_build_object('id',first_id,'revision',rev+1));
  perform public.shein_logistics_change('refunded',jsonb_build_object('id',first_id,'revision',rev+2));
  update public.scalency_records set payload=scalency_records.payload||'{"normalized_status":"payment_received"}' where remote_id=target;
  perform public.shein_logistics_change('assign',assign||jsonb_build_object('id',second_id));
  perform public.shein_logistics_change('send',jsonb_build_object('id',second_id,'revision',2));
  update public.scalency_records set payload=scalency_records.payload||'{"normalized_status":"cancelled"}' where remote_id=target;
  assert (select status='envoye' from public.items where id=second_id),'never restock a dispatched parcel on cancellation';
  assert not has_function_privilege('authenticated','public.shein_logistics_change(text,jsonb)','execute');
end $$;
rollback;
