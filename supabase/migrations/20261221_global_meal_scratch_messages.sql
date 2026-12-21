-- Bloom: globally unique scratch-card messages, one claim per user per meal/day.
drop index if exists public.bloom_scratch_claims_user_date_key;
create unique index if not exists bloom_scratch_claims_user_day_meal_uq
  on public.bloom_scratch_claims(user_id, claim_date, meal_name);

with openers as (
  select unnest(array[
    'A gentle reminder:','Today, remember:','A little note for you:','Your body deserves this:','Pause for a moment:','A kind thought:','Here is your reminder:','One small promise:','Give yourself permission:','A note from your future self:','You are allowed to:','Make space today to:','A tiny step counts:','Let this be your cue:','Your wellbeing matters:','Take a breath and remember:','You do not need to rush:','Celebrate this small thing:','Be patient with yourself:','A softer way to say it:','A little encouragement:','Today can include:','Choose kindness by:','Your next small win:','Bloom at your own pace:'
  ]) as opener
), actions as (
  select unnest(array[
    'drink a glass of water and notice how you feel.','add one colourful fruit or vegetable to your plate.','eat without rushing and give yourself time to feel satisfied.','include a source of protein in your next meal.','take a short stretch break and relax your shoulders.','step outside for a little daylight if you can.','choose a snack that leaves you feeling comfortably nourished.','rest when you need to; rest is productive too.','notice your energy without judging it.','keep a simple note of what foods make you feel good.','take a few slow breaths before your next task.','make your next meal balanced, not perfect.','listen to hunger and fullness cues with curiosity.','give yourself a screen-free moment.','prepare a water bottle so hydration is easier.','celebrate one thing your body helped you do today.','choose a gentle movement that feels comfortable.','make room for a food you enjoy without guilt.','check in with your mood and name what you need.','remember that consistency matters more than perfection.'
  ]) as action
), themes as (
  select * from (values
    ('self-care',' Let this be a small act of kindness toward yourself.'),
    ('food-wellness',' Let this be one gentle step toward feeling nourished.'),
    ('mindfulness',' Let this be a mindful pause in your day.')
  ) as t(theme,suffix)
)
insert into public.bloom_scratch_messages(message,theme)
select opener || ' ' || action || suffix, theme
from openers cross join actions cross join themes
on conflict (message) do nothing;

create or replace function public.bloom_submit_feature(p_meal_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_meal text := coalesce(nullif(trim(p_meal_name),''),'Meal');
  v_msg text;
  v_theme text;
  v_claim_id bigint;
begin
  if v_uid is null then raise exception 'Sign in required'; end if;
  select m.message,m.theme into v_msg,v_theme
  from public.bloom_scratch_claims c
  join public.bloom_scratch_messages m on m.id=c.message_id
  where c.user_id=v_uid and c.claim_date=v_day and c.meal_name=v_meal;
  if v_msg is null then
    select id,message,theme into v_claim_id,v_msg,v_theme
    from public.bloom_scratch_messages
    where claimed_by is null
    order by id
    for update skip locked
    limit 1;
    if v_claim_id is null then raise exception 'Fresh messages are temporarily unavailable. No unused messages remain.'; end if;
    update public.bloom_scratch_messages set claimed_by=v_uid,claimed_at=now()
    where id=v_claim_id and claimed_by is null;
    if not found then raise exception 'Fresh message could not be reserved. Please try again.'; end if;
    insert into public.bloom_scratch_claims(user_id,claim_date,message_id,meal_name)
    values(v_uid,v_day,v_claim_id,v_meal);
  end if;
  return jsonb_build_object('kind','scratch','message',v_msg,'theme',coalesce(v_theme,'self-care'),'log_date',v_day,'meal_name',v_meal);
end;
$function$;
revoke all on function public.bloom_submit_feature(text) from public;
grant execute on function public.bloom_submit_feature(text) to authenticated;
