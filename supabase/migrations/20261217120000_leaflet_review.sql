-- A text capture alone does not establish that all offers were reviewed.
create table cenik.pregledi_letakov (
 trgovec text not null, vir text not null, stran integer not null check (stran>0),
 revizija text not null, koncano boolean not null default false,
 preverjeno timestamptz not null default now(), opomba text not null,
 primary key(trgovec,vir,stran,revizija)
);
alter table cenik.pregledi_letakov enable row level security;
create view cenik.nepregledane_strani with (security_invoker=true) as
 select s.trgovec,s.vir,s.stran,s.revizija,s.prebrano,p.preverjeno,p.opomba
 from cenik.strani_letakov s left join cenik.pregledi_letakov p
 using (trgovec,vir,stran,revizija)
 where p.koncano is not true;
revoke all on cenik.pregledi_letakov,cenik.nepregledane_strani from public,anon,authenticated;
