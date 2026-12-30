-- Ejecutar después de las migraciones con el propietario del proyecto de desarrollo.
-- Crear gema_api y gema_sync por separado y asignar credenciales en el gestor de secretos.
begin;
revoke all on schema gema from public;
grant usage on schema gema, public to gema_api;
grant select on gema.accounts,gema.administrators,gema.businesses,gema.entitlements,
 gema.roles,gema.memberships,gema.devices,gema.pins,gema.audit,gema.receipts to gema_api;
grant insert, update on gema.accounts, gema.businesses, gema.entitlements,
 gema.roles, gema.memberships, gema.devices, gema.pins to gema_api;
-- PostgreSQL exige UPDATE en alguna columna para SELECT FOR SHARE al autorizar
-- cambios administrativos. El rol de ejecución no puede cambiar cuenta ni habilitación.
grant update (created_at) on gema.administrators to gema_api;
grant insert on gema.audit, gema.receipts to gema_api;
grant select,insert,update on public.categories to gema_api;
create policy gema_api_categories on public.categories for all to gema_api using (true) with check (true);
grant usage on schema public to gema_sync;
grant select on public.categories to gema_sync;
create policy gema_sync_categories on public.categories for select to gema_sync using (true);
revoke all on public.categories from anon, authenticated;
revoke all on schema gema from anon, authenticated;
commit;

