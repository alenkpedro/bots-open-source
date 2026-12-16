-- Migration 0010: routines go live.
-- The tables (routines, routine_runs, limits, history trimming) came with 0001; botd now runs
-- them. The apps follow them in real time, like the other tables.

alter publication supabase_realtime add table routines, routine_runs;
