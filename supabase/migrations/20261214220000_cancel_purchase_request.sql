-- S7.4 Ask to buy and cancel (DIP-S7.4 D-1, B-3 (a)).
-- The child cancels their own pending request. Clients have no update grant on purchase_requests,
-- so this function is the only way a request becomes cancelled, and S7.5's answer function will
-- require pending, so parents can no longer answer a cancelled request (AC2).

create function public.cancel_purchase_request(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_request public.purchase_requests;
begin
  -- Only the request's own child. Anyone else, in this household or another, gets the same
  -- answer as for a request that doesn't exist (AC4).
  select * into v_request from public.purchase_requests r where r.id = p_request_id for update;
  if not found
     or v_request.child_person_id is distinct from private.current_person_id(v_request.household_id) then
    raise exception 'request_not_found' using errcode = 'P0001';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'request_not_pending' using errcode = 'P0001';
  end if;

  -- decided_by stays empty: it names the parent who answered (B-3 (a)). No History row: History
  -- records parents' decisions only (S2.6).
  update public.purchase_requests
    set status = 'cancelled', decided_at = now()
    where id = p_request_id;

  return jsonb_build_object('id', p_request_id, 'status', 'cancelled');
end $$;
comment on function public.cancel_purchase_request(uuid) is 'The signed-in child cancels their own pending purchase request (S7.4). request_not_found for anyone else; request_not_pending once it is answered or cancelled.';

revoke all on function public.cancel_purchase_request(uuid) from public, anon, authenticated;
grant execute on function public.cancel_purchase_request(uuid) to authenticated;
