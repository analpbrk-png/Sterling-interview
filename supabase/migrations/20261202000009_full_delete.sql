-- Permanent deletion of an interview (student record) including its encrypted
-- link token in Supabase Vault, which a plain row delete would leave behind.
-- Files in Storage (CV, recordings) are removed by the admin app first, through
-- the Storage API, because SQL cannot delete Storage objects safely.
create or replace function public.admin_delete_invitation(p_id uuid) returns void
language plpgsql security definer set search_path = public, vault as $$
declare v_secret uuid;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  select token_secret_id into v_secret from public.interview_invitations where id = p_id;
  -- Sessions, questions, recordings rows, transcripts, analysis, documents and
  -- personalised questions all cascade from the invitation.
  delete from public.interview_invitations where id = p_id;
  if v_secret is not null then
    begin
      delete from vault.secrets where id = v_secret;
    exception when others then
      -- Never block deleting the student's data because of the token copy.
      raise warning 'vault secret % not deleted: %', v_secret, sqlerrm;
    end;
  end if;
end $$;

revoke all on function public.admin_delete_invitation(uuid) from public, anon;
grant execute on function public.admin_delete_invitation(uuid) to authenticated;

-- Permanent deletion of one attempt (session). Its questions, recordings rows,
-- transcripts and analysis cascade; the recording files are removed by the app
-- first. The attempt is given back so a limited link can be used again.
create or replace function public.admin_delete_session(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_inv uuid;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  delete from public.interview_sessions where id = p_id returning invitation_id into v_inv;
  if v_inv is not null then
    update public.interview_invitations set attempts_used = greatest(0, attempts_used - 1) where id = v_inv;
  end if;
end $$;

revoke all on function public.admin_delete_session(uuid) from public, anon;
grant execute on function public.admin_delete_session(uuid) to authenticated;
