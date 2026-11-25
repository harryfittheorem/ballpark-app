-- One training order for the whole content library (Trainual's "Set training order").
alter table public.training_courses add column if not exists position integer;
-- Imported Trainual subjects keep the order they had in Trainual.
update public.training_courses
set position = substring(source_id from ':subject-(\d+)$')::integer
where position is null and source_id ~ '^trainual-.*:subject-\d+$';
create index if not exists training_courses_tenant_position on public.training_courses (tenant_id, position);
