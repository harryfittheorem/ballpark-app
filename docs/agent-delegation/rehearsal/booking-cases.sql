DO $$
DECLARE pair jsonb; guest uuid; primary_id uuid; bid uuid; original uuid;
  t timestamptz := now()+interval '4 days'; req uuid := gen_random_uuid();
BEGIN
  ASSERT NOT has_function_privilege('authenticated','restore_session_credit(uuid)','execute');
  ASSERT NOT has_table_privilege('authenticated','booking_credit_debits','select');
  UPDATE memberships SET status='cancelled';
  INSERT INTO memberships DEFAULT VALUES RETURNING id INTO original;
  UPDATE memberships SET sessions_remaining=3 WHERE id=original;
  INSERT INTO bookings(tenant_id,location_id,kid_id,status,scheduled_start)
    VALUES(auth.uid(),auth.uid(),auth.uid(),'confirmed',t) RETURNING id INTO bid;
  ASSERT cancel_booking(bid,NULL,true) @> '{"ok":true,"credit_restored":false}'::jsonb;
  ASSERT (SELECT sessions_remaining=3 FROM memberships WHERE id=original);
  UPDATE memberships SET sessions_remaining=4 WHERE id=original;
  pair:=book_session_with_friend(auth.uid(),auth.uid(),auth.uid(),NULL,auth.uid(),t,t+interval '1 hour','Guest',p_request_id=>req);
  ASSERT pair=book_session_with_friend(auth.uid(),auth.uid(),auth.uid(),NULL,auth.uid(),t,t+interval '1 hour','Guest',p_request_id=>req);
  guest:=(pair->>'guest_booking_id')::uuid;
  primary_id:=(pair->>'primary_booking_id')::uuid;
  ASSERT (SELECT count(*)=2 FROM booking_credit_debits WHERE membership_id=original AND booking_id IN (guest,primary_id));
  ASSERT (SELECT sessions_remaining=2 FROM memberships WHERE id=original);
  INSERT INTO memberships(started_at,sessions_remaining) VALUES(now()+interval '1 hour',1);
  ASSERT cancel_booking(guest,NULL,false) @> '{"credit_restored":true,"sessions_remaining":3}'::jsonb;
  ASSERT cancel_booking(guest,NULL,false)->>'code'='ALREADY_CANCELLED';
  ASSERT cancel_booking(primary_id,NULL,false) @> '{"credit_restored":true,"sessions_remaining":4}'::jsonb;
  ASSERT (SELECT sessions_remaining=1 FROM memberships WHERE status='active' AND id<>original);
  UPDATE memberships SET status='cancelled';
  INSERT INTO memberships(plan_type,sessions_per_week,weekly_sessions_used) VALUES('eft',2,0) RETURNING id INTO original;
  bid:=(create_staff_booking(auth.uid(),auth.uid(),auth.uid(),t,t+interval '1 hour',p_request_id=>gen_random_uuid())->>'id')::uuid;
  ASSERT cancel_booking(bid,NULL,true) @> '{"credit_restored":true,"sessions_remaining":2}'::jsonb;
  bid:=(create_staff_booking(auth.uid(),auth.uid(),auth.uid(),t,t+interval '1 hour',p_request_id=>gen_random_uuid())->>'id')::uuid;
  UPDATE memberships SET weekly_period_start=weekly_period_start+7 WHERE id=original;
  ASSERT cancel_booking(bid,NULL,true) @> '{"credit_restored":false}'::jsonb;
  UPDATE memberships SET status='cancelled';
  ASSERT NOT (check_booking_eligibility(auth.uid(),t)->>'eligible')::boolean;
  INSERT INTO memberships DEFAULT VALUES;
END; $$;
