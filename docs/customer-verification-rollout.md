# Implantação segura da confirmação de clientes

## Estado verificado em 16/12/2026

- A Edge Function `lacorte-kiosk` em produção ainda utiliza o fluxo legado sem OTP (ações `register` e `identify`). Não considerar a confirmação por código ativa.
- O PR [#19](https://github.com/socortes5555-sudo/LACORTE-AUTOATENDIMENTO-/pull/19) contém a implementação OTP por e-mail e permanece aberto, sem publicação.
- A migração aditiva `20261123181605_customer_email_otp_unique_index` consta no histórico do projeto; não é necessário apagar ou recriar clientes.
- A configuração de SMTP e do modelo de e-mail não pôde ser verificada nesta revisão. O envio real para endereço externo continua pendente.
- OTP por WhatsApp não está configurado porque não há provedor oficial gratuito confirmado.

## Compatibilidade da identificação recorrente no PR #19

- O totem recebe nome completo ou telefone com DDD. O servidor localiza o cadastro ativo e envia o OTP ao e-mail já vinculado, sem devolver o endereço ao navegador.
- Na confirmação, o cliente informa o e-mail que recebeu o código; o servidor revalida o identificador, o vínculo do e-mail e a identidade autenticada antes de emitir o token temporário do autoatendimento.
- Se houver nomes iguais, orientar o cliente a usar o telefone. Para cadastro sem e-mail, existe uma opção separada: informar um endereço novo, confirmar o OTP e comprovar nome, sobrenome, telefone e nascimento exatos do cadastro antigo.
- Os testes `tests/kiosk-email-otp.test.mjs` e `tests/customer-return-identifier.test.mjs` cobrem a busca por nome/telefone, o envio sem exposição do endereço, a revalidação do cadastro e a vinculação legada. A aprovação desses testes não substitui o teste real de entrega.

## Pré-requisitos no Supabase

1. No painel do projeto, confira **Authentication → SMTP Settings** e habilite um SMTP externo somente se houver opção gratuita adequada ao volume esperado.
2. Antes de criar conta, confirme limites, exigência de domínio/remetente, política de uso e eventual necessidade de upgrade. Não contratar serviço nem habilitar plano pago.
3. Armazene host, porta, usuário, senha e remetente exclusivamente nas configurações seguras do Supabase. Nunca coloque esses valores no GitHub ou no front-end.
4. Em **Authentication → Email Templates → Magic Link**, configure o corpo para apresentar o código OTP com `{{ .Token }}`. Um modelo que use somente `{{ .ConfirmationURL }}` envia link em vez do código de seis dígitos esperado pela tela.
5. Confira no painel os limites e a expiração efetivamente configurados; não dependa de cotas antigas descritas nesta documentação.

Documentação oficial:
- [SMTP personalizado](https://supabase.com/docs/guides/auth/auth-smtp)
- [Modelos de e-mail e variável OTP](https://supabase.com/docs/guides/auth/auth-email-templates)
- [Login sem senha por e-mail](https://supabase.com/docs/guides/auth/auth-email-passwordless)

## Testes obrigatórios antes da ativação

Use somente cadastros e endereços de teste autorizados, nunca dados de clientes reais:

- Solicitar código para cadastro novo e confirmar recebimento de seis dígitos em endereço externo à equipe.
- Localizar cliente recorrente por telefone e por nome completo; confirmar envio ao e-mail já vinculado.
- Simular homônimos e confirmar orientação para uso do telefone sem revelar dados de terceiros.
- Confirmar que a resposta não revela o e-mail completo nem permite enumerar cadastros.
- Testar código correto, incorreto, expirado e reutilizado.
- Confirmar bloqueio de contas da equipe no totem.
- Vincular cadastro legado sem e-mail com nome, sobrenome, telefone e nascimento exatos.
- Confirmar que e-mail ou telefone duplicado não cria segundo cadastro.
- Conferir limites por IP, identificador e e-mail.
- Confirmar que access token e refresh token do Supabase nunca são devolvidos ao navegador.
- Repetir seleção, revisão de serviços, entrada na fila e retorno do totem em cinco segundos.

## Implantação sem interromper o totem

O front-end GitHub Pages e a Edge Function Supabase são publicados separadamente. O PR #19 troca as ações legadas `register`/`identify` pelas ações OTP. Publicar apenas um lado pode deixar o totem incompatível.

Antes da liberação:

1. Confirme SMTP e template com envio real para endereço externo à equipe.
2. Execute a CI completa do PR #19 e revise o diff final, incluindo os testes de retorno por nome/telefone.
3. Planeje a transição coordenada da Edge Function e das entradas PWA/Pages, respeitando o cache.
4. Teste cadastro novo e cliente recorrente com cadastros de teste autorizados.
5. Só então encerre as ações legadas sem OTP e confirme que a versão publicada não permite retornar ao fluxo antigo.
6. Verifique que clientes existentes, senhas e histórico continuam preservados.

## Regras de segurança

- Não publique credenciais SMTP, tokens, dados pessoais ou QR de Wi-Fi.
- Não apague nem recrie cadastros para facilitar a migração.
- Não execute migrações destrutivas.
- Não habilite plano pago nem contrate domínio, hospedagem ou API.
- Se o SMTP gratuito exigir pagamento, upgrade ou credencial ainda não fornecida, mantenha a ativação em espera e continue as demais tarefas independentes.
