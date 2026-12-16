-- A connector can bring skills with it ("/revisar-pr" with GitHub). They go away with it.
alter table skills add column if not exists connector_id uuid references connectors(id) on delete cascade;
create index if not exists skills_connector on skills (connector_id);
notify pgrst, 'reload schema';
