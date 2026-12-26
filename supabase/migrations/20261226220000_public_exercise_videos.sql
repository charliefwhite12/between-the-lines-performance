-- The exercise videos are free: anyone can list them without signing in (src/videos.html).
-- Visitors get six columns of published exercises that have a video. Coaching cues, steps and every other table stay private.
grant select (id, name, category, equipment, primary_muscles, video_url) on public.exercises to anon;

create policy "exercises: anyone reads published videos" on public.exercises
  for select to anon
  using (is_published and video_url is not null);
