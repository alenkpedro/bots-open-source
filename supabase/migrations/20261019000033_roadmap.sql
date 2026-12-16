-- Roadmap with a database (Alex, 19/10): the public roadmap reads roadmap_items, the admin board
-- (site/admin.html) creates, edits and moves them, and ideas come from the app (signed in) and from the
-- site (through the roadmap-idea function, which writes with the secret key). Anyone reads what's
-- published; only the admin (is_admin, migration 26) writes items and sees every idea.

create table if not exists public.roadmap_items (
  id uuid primary key default gen_random_uuid(),
  stage text not null default 'next' check (stage in ('next', 'dev', 'soon', 'live')),
  title text not null check (char_length(title) between 1 and 120),
  summary text not null default '' check (char_length(summary) <= 400),
  body text not null default '' check (char_length(body) <= 4000),
  category text not null default '' check (char_length(category) <= 40),
  platforms text not null default 'Mac e iPhone' check (platforms in ('Mac e iPhone', 'Só no Mac', 'Só no iPhone')),
  version text check (char_length(version) <= 20),
  included text[] not null default '{}',
  position double precision not null default 0,     -- order inside its column (and on the public page)
  published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists roadmap_items_order on public.roadmap_items (position);

create table if not exists public.roadmap_ideas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid() references auth.users(id) on delete set null,   -- null when it came from the site
  body text not null check (char_length(body) between 10 and 2000),
  contact text check (char_length(contact) <= 200),                              -- optional e-mail (site)
  source text not null default 'app' check (source in ('app', 'site')),
  app_version text check (char_length(app_version) <= 40),
  status text not null default 'new' check (status in ('new', 'accepted', 'declined')),
  item_id uuid references public.roadmap_items(id) on delete set null,          -- the card it became
  ip_hash text,                                                                   -- site only, for the hourly limit
  created_at timestamptz not null default now()
);
create index if not exists roadmap_ideas_new on public.roadmap_ideas (status, created_at desc);
create index if not exists roadmap_ideas_ip on public.roadmap_ideas (ip_hash, created_at);

create or replace function public.roadmap_touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists roadmap_items_touch on public.roadmap_items;
create trigger roadmap_items_touch before update on public.roadmap_items for each row execute function public.roadmap_touch();

alter table public.roadmap_items enable row level security;
alter table public.roadmap_ideas enable row level security;

-- Items: everyone (the site has no login) reads what's published; the admin sees and writes everything.
drop policy if exists roadmap_read on public.roadmap_items;
create policy roadmap_read on public.roadmap_items for select to anon, authenticated using (published or public.is_admin());
drop policy if exists roadmap_write on public.roadmap_items;
create policy roadmap_write on public.roadmap_items for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.roadmap_items to anon, authenticated;
grant insert, update, delete on public.roadmap_items to authenticated;

-- Ideas: an approved tester sends from the app and sees their own; the admin sees and decides all.
-- Nothing for anon: ideas from the site go through the roadmap-idea function.
drop policy if exists ideas_send on public.roadmap_ideas;
create policy ideas_send on public.roadmap_ideas for insert to authenticated
  with check (user_id = auth.uid() and source = 'app' and status = 'new' and item_id is null and ip_hash is null and public.is_approved());
drop policy if exists ideas_read on public.roadmap_ideas;
create policy ideas_read on public.roadmap_ideas for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists ideas_decide on public.roadmap_ideas;
create policy ideas_decide on public.roadmap_ideas for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists ideas_delete on public.roadmap_ideas;
create policy ideas_delete on public.roadmap_ideas for delete to authenticated using (public.is_admin());
-- Same rule as every table with a user_id (migration 26): nothing for an account that isn't approved.
drop policy if exists approved_only on public.roadmap_ideas;
create policy approved_only on public.roadmap_ideas as restrictive for all to authenticated using (public.is_approved()) with check (public.is_approved());
grant select, insert, update, delete on public.roadmap_ideas to authenticated;

-- What the site shows today, so the page looks the same the day it starts reading from here.
insert into public.roadmap_items (stage, title, summary, body, category, platforms, version, included, position)
select * from (values
  ($t$dev$t$, $t$Tarefas no computador 2 a 3 vezes mais rápidas$t$, $t$Já medimos onde vai o tempo de cada tarefa: acordar o computador dos Bots, abrir a tela e o navegador, cada ferramenta.$t$, $t$Já medimos onde vai o tempo de cada tarefa: acordar o computador dos Bots, abrir a tela e o navegador, cada ferramenta. Agora vem cortar essas esperas.$t$, $t$Computador$t$, $t$Só no Mac$t$, null, array[$t$Medição de onde vai o tempo de cada tarefa$t$,$t$Cortar as esperas do computador, da tela e do navegador$t$], 1),
  ($t$soon$t$, $t$Ligações sem aquela espera$t$, $t$Numa ligação, o Bot já fica pronto para a sua próxima frase e começa a falar em cerca de um segundo, não mais em três a cinco.$t$, $t$Numa ligação, o Bot já fica pronto para a sua próxima frase e começa a falar em cerca de um segundo, não mais em três a cinco.$t$, $t$Ligações$t$, $t$Mac e iPhone$t$, $t$0.9.9$t$, array[]::text[], 2),
  ($t$soon$t$, $t$Uma voz mais natural$t$, $t$Nos Macs com chip Apple, a voz das ligações ficou mais humana e com emoção leve: sorri numa boa notícia e fica mais calma numa ruim.$t$, $t$Nos Macs com chip Apple, a voz das ligações ficou mais humana e com emoção leve: sorri numa boa notícia e fica mais calma numa ruim. Ela se atualiza sozinha.$t$, $t$Ligações$t$, $t$Mac e iPhone$t$, $t$0.9.9$t$, array[]::text[], 3),
  ($t$soon$t$, $t$Números, valores e datas falados direito$t$, $t$R$ 1.250,90, 19/10 e 9h30 saem por extenso, como uma pessoa falaria, e "sexta" não sai mais "secsta".$t$, $t$R$ 1.250,90, 19/10 e 9h30 saem por extenso, como uma pessoa falaria, e "sexta" não sai mais "secsta".$t$, $t$Ligações$t$, $t$Mac e iPhone$t$, $t$0.9.9$t$, array[]::text[], 4),
  ($t$soon$t$, $t$Barra de menus opcional$t$, $t$O ícone ao lado do relógio vem desligado.$t$, $t$O ícone ao lado do relógio vem desligado. Para usar, ligue em Ajustes › Avisos.$t$, $t$Visual$t$, $t$Só no Mac$t$, $t$0.9.9$t$, array[]::text[], 5),
  ($t$soon$t$, $t$Ajustes do iPhone por assunto$t$, $t$Os Ajustes do iPhone viram páginas por assunto, com cores e acessibilidade revistas.$t$, $t$Os Ajustes do iPhone viram páginas por assunto, com cores e acessibilidade revistas. Liberar tudo no Mac pede uma confirmação, e Negar fica no lugar de Não permitir.$t$, $t$Visual$t$, $t$Mac e iPhone$t$, $t$0.9.9$t$, array[$t$Ajustes do iPhone em páginas por assunto$t$,$t$Cores e acessibilidade revistas$t$,$t$Confirmação ao liberar tudo no Mac$t$,$t$Negar no lugar de Não permitir$t$], 6),
  ($t$live$t$, $t$Pastas e fixados na lista$t$, $t$Cada pasta vira uma seção da lista, os Bots fixados ficam grandes no topo, e uma pílula leva às conversas não lidas.$t$, $t$Cada pasta vira uma seção da lista, os Bots fixados ficam grandes no topo, e uma pílula leva às conversas não lidas. No Mac, a lista ficou como a do iPhone.$t$, $t$Conversa$t$, $t$Mac e iPhone$t$, $t$0.9.8$t$, array[]::text[], 7),
  ($t$live$t$, $t$Temas e fontes$t$, $t$Meia-noite, Papel e Floresta, e letras arredondadas ou com serifa, em Ajustes › Aparência.$t$, $t$Meia-noite, Papel e Floresta, e letras arredondadas ou com serifa, em Ajustes › Aparência.$t$, $t$Visual$t$, $t$Mac e iPhone$t$, $t$0.9.8$t$, array[]::text[], 8),
  ($t$live$t$, $t$Rotinas que começam com um e-mail$t$, $t$Peça "quando chegar e-mail de tal pessoa, faça isso": o Bot olha o Gmail a cada 2 minutos e age quando chega.$t$, $t$Peça "quando chegar e-mail de tal pessoa, faça isso": o Bot olha o Gmail a cada 2 minutos e age quando chega.$t$, $t$Rotinas$t$, $t$Mac e iPhone$t$, $t$0.9.8$t$, array[]::text[], 9),
  ($t$live$t$, $t$Rotinas sugeridas pelo uso$t$, $t$Pediu a mesma coisa três vezes perto do mesmo horário?$t$, $t$Pediu a mesma coisa três vezes perto do mesmo horário? O Bot oferece fazer sozinho, uma vez, com Sim, Outro horário e Não.$t$, $t$Rotinas$t$, $t$Mac e iPhone$t$, $t$0.9.8$t$, array[]::text[], 10),
  ($t$live$t$, $t$O agente se atualiza sozinho$t$, $t$Correções do agente chegam sozinhas, quando nenhum Bot está trabalhando, sem atualizar o app.$t$, $t$Correções do agente chegam sozinhas, quando nenhum Bot está trabalhando, sem atualizar o app.$t$, $t$Apps$t$, $t$Só no Mac$t$, $t$0.9.8$t$, array[]::text[], 11),
  ($t$live$t$, $t$Permissões que dá para entender$t$, $t$O cartão diz em uma frase o que você está permitindo ("Isso vai publicar o post…"), e comandos compostos ganham "Sempre permitir este comando".$t$, $t$O cartão diz em uma frase o que você está permitindo ("Isso vai publicar o post…"), e comandos compostos ganham "Sempre permitir este comando".$t$, $t$Segurança$t$, $t$Mac e iPhone$t$, $t$0.9.7$t$, array[]::text[], 12),
  ($t$live$t$, $t$Quanto cada Bot gasta$t$, $t$Tokens e custo estimado de hoje e dos últimos 7 dias, no perfil de cada Bot e em Ajustes › Uso, do que mais gasta para o que menos.$t$, $t$Tokens e custo estimado de hoje e dos últimos 7 dias, no perfil de cada Bot e em Ajustes › Uso, do que mais gasta para o que menos.$t$, $t$App$t$, $t$Mac e iPhone$t$, $t$0.9.6$t$, array[]::text[], 13),
  ($t$live$t$, $t$Bots na barra de menus$t$, $t$Um ícone ao lado do relógio para permitir, responder perguntas e responder aos Bots sem abrir o app.$t$, $t$Um ícone ao lado do relógio para permitir, responder perguntas e responder aos Bots sem abrir o app. Desliga em Ajustes › Avisos.$t$, $t$Segurança$t$, $t$Só no Mac$t$, $t$0.9.6$t$, array[]::text[], 14),
  ($t$live$t$, $t$Avisos empilhados$t$, $t$Vários Bots falando ao mesmo tempo viram uma pilha, com o mais novo em cima.$t$, $t$Vários Bots falando ao mesmo tempo viram uma pilha, com o mais novo em cima. Puxe para baixo (ou aponte no Mac) para abrir, e suba um aviso para dispensar.$t$, $t$App$t$, $t$Mac e iPhone$t$, $t$0.9.4$t$, array[]::text[], 15),
  ($t$live$t$, $t$O Bot na Dynamic Island$t$, $t$Enquanto um Bot trabalha, ele aparece na ilha e na tela bloqueada, dizendo o que está fazendo.$t$, $t$Enquanto um Bot trabalha, ele aparece na ilha e na tela bloqueada, dizendo o que está fazendo.$t$, $t$Widgets$t$, $t$Só no iPhone$t$, $t$0.9.4$t$, array[]::text[], 16),
  ($t$live$t$, $t$Deslize para permitir$t$, $t$Pedidos que apagam, pagam ou não têm volta pedem um deslize, para um toque sem querer não aprovar.$t$, $t$Pedidos que apagam, pagam ou não têm volta pedem um deslize, para um toque sem querer não aprovar.$t$, $t$Segurança$t$, $t$Só no iPhone$t$, $t$0.9.4$t$, array[]::text[], 17),
  ($t$live$t$, $t$Login seguro na tela do Bot$t$, $t$Quando a página aberta pelo Bot pede senha, aparece o cartão de login: você entra, inclusive com código de verificação, e o Bot nunca vê a senha.$t$, $t$Quando a página aberta pelo Bot pede senha, aparece o cartão de login: você entra, inclusive com código de verificação, e o Bot nunca vê a senha. Os sites não saem mais da conta ao trocar de tela.$t$, $t$Segurança$t$, $t$Mac e iPhone$t$, $t$0.9.3$t$, array[]::text[], 18),
  ($t$live$t$, $t$Cartão de Computador$t$, $t$Mostra a tela ao vivo e quem está com ela, com Assumir, Terminei e Pular, de qualquer aparelho.$t$, $t$Mostra a tela ao vivo e quem está com ela, com Assumir, Terminei e Pular, de qualquer aparelho. Os botões dos cartões ficaram retos e dividem a largura.$t$, $t$Computador$t$, $t$Mac e iPhone$t$, $t$0.9.3$t$, array[]::text[], 19),
  ($t$live$t$, $t$Widgets$t$, $t$Seus Bots na tela de início: o Bot principal, o que espera por você, todos os Bots, a sua equipe com o quadro e um pedido de aprovação com Permitir e Negar que responde sem abrir o app.$t$, $t$Seus Bots na tela de início: o Bot principal, o que espera por você, todos os Bots, a sua equipe com o quadro e um pedido de aprovação com Permitir e Negar que responde sem abrir o app. Toque e mantenha pressionado na tela de início › Editar › Adicionar widget › Bots.$t$, $t$Widgets$t$, $t$Só no iPhone$t$, $t$0.9.0$t$, array[]::text[], 20),
  ($t$live$t$, $t$O que o Bot está fazendo$t$, $t$Em vez de só “trabalhando”, você vê “Pesquisa lendo o arquivo”, “executando alguns comandos”, “clicando por aí”… na conversa e na lista.$t$, $t$Em vez de só “trabalhando”, você vê “Pesquisa lendo o arquivo”, “executando alguns comandos”, “clicando por aí”… na conversa e na lista.$t$, $t$Conversa$t$, $t$Mac e iPhone$t$, $t$0.8.9$t$, array[]::text[], 21),
  ($t$live$t$, $t$Todos os cérebros no computador dos Bots$t$, $t$Codex, OpenCode, Grok e Antigravity também usam o navegador e o terminal do computador dos Bots.$t$, $t$Codex, OpenCode, Grok e Antigravity também usam o navegador e o terminal do computador dos Bots. LM Studio, Ollama e as APIs ganham Gmail, Agenda, Drive e os apps conectados, pedindo aprovação para o que muda algo.$t$, $t$Segurança$t$, $t$Mac e iPhone$t$, $t$0.8.9$t$, array[]::text[], 22),
  ($t$live$t$, $t$WhatsApp, Telegram e Signal pelo Relay$t$, $t$Os Bots acham e leem suas conversas pelo Relay deste Mac, e o cartão da mensagem envia por ele quando você clica em Enviar.$t$, $t$Os Bots acham e leem suas conversas pelo Relay deste Mac, e o cartão da mensagem envia por ele quando você clica em Enviar. O iMessage vai pelo Mensagens do Mac. Ligue em Ajustes › Apps.$t$, $t$Apps$t$, $t$Mac e iPhone$t$, $t$0.8.8$t$, array[]::text[], 23),
  ($t$live$t$, $t$Enviar de verdade, com a sua aprovação$t$, $t$Peça a um Bot para mandar um e-mail ou uma mensagem: ele mostra o cartão com o texto, você edita se quiser e clica em Enviar.$t$, $t$Peça a um Bot para mandar um e-mail ou uma mensagem: ele mostra o cartão com o texto, você edita se quiser e clica em Enviar. Sai pelo seu Gmail ou pelo app conectado (Slack…). Sem o seu clique, nada sai.$t$, $t$Segurança$t$, $t$Mac e iPhone$t$, $t$0.8.7$t$, array[]::text[], 24),
  ($t$live$t$, $t$Grupos mais espertos$t$, $t$Sem @, respondem só os Bots a quem a mensagem diz respeito, e ao mesmo tempo.$t$, $t$Sem @, respondem só os Bots a quem a mensagem diz respeito, e ao mesmo tempo. Embaixo aparece quem está trabalhando, com os mascotes juntos.$t$, $t$Equipes$t$, $t$Mac e iPhone$t$, $t$0.8.6$t$, array[]::text[], 25),
  ($t$live$t$, $t$Mandar quando terminar$t$, $t$Com o Bot trabalhando, Enter interrompe e envia, ou a mensagem entra numa fila que você vê e pode cancelar.$t$, $t$Com o Bot trabalhando, Enter interrompe e envia, ou a mensagem entra numa fila que você vê e pode cancelar.$t$, $t$Conversa$t$, $t$Mac e iPhone$t$, $t$0.7.0$t$, array[]::text[], 26),
  ($t$live$t$, $t$O que os Bots sabem de você$t$, $t$As memórias de todos os Bots num lugar, em Ajustes.$t$, $t$As memórias de todos os Bots num lugar, em Ajustes. O que o Bot principal sabe de você passa a valer para todos.$t$, $t$App$t$, $t$Mac e iPhone$t$, $t$0.7.0$t$, array[]::text[], 27),
  ($t$live$t$, $t$Equipes com líder$t$, $t$Num grupo, ligue “Equipe com líder”: você fala com o líder, ele divide o trabalho e chama os outros pelo cargo.$t$, $t$Num grupo, ligue “Equipe com líder”: você fala com o líder, ele divide o trabalho e chama os outros pelo cargo. Cada equipe tem quadro de tarefas e base de conhecimento.$t$, $t$Equipes$t$, $t$Mac e iPhone$t$, $t$0.6.3$t$, array[]::text[], 28),
  ($t$live$t$, $t$Uma tela para cada Bot$t$, $t$No computador dos Bots, cada Bot que está trabalhando usa a própria tela: dois Bots não disputam mais o mesmo navegador.$t$, $t$No computador dos Bots, cada Bot que está trabalhando usa a própria tela: dois Bots não disputam mais o mesmo navegador. Os logins valem para todos.$t$, $t$Segurança$t$, $t$Mac e iPhone$t$, $t$0.6.2$t$, array[]::text[], 29),
  ($t$live$t$, $t$Criptografia de ponta a ponta$t$, $t$Em Ajustes › Privacidade no Mac.$t$, $t$Em Ajustes › Privacidade no Mac. Suas conversas, arquivos e memórias saem dos seus aparelhos já cifrados: nem o servidor nem quem cuida dele consegue ler.$t$, $t$Conversa$t$, $t$Mac e iPhone$t$, $t$0.5.7$t$, array[]::text[], 30),
  ($t$live$t$, $t$Na ligação, ele te escuta$t$, $t$Se o Bot estiver esperando você assumir o computador e você falar, ele para de esperar e responde.$t$, $t$Se o Bot estiver esperando você assumir o computador e você falar, ele para de esperar e responde. E diz onde tocar para assumir.$t$, $t$Ligações$t$, $t$Mac e iPhone$t$, $t$0.5.5$t$, array[]::text[], 31)
) as v(stage, title, summary, body, category, platforms, version, included, position)
where not exists (select 1 from public.roadmap_items);
