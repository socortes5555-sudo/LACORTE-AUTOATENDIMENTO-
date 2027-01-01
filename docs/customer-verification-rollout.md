# Implantação segura da confirmação de clientes

## Estado verificado em 01/01/2027

- O projeto Supabase conectado lista a Edge Function `lacorte-kiosk` como `ACTIVE`, versão `14`, com `verify_jwt=false`. A consulta atual também lista outras funções ativas do projeto. Isso confirma a presença da função publicada, mas **não** comprova SMTP configurado nem entrega de OTP a clientes externos.
- A branch `main` foi comparada no GitHub e está no commit `5c397f7194465e84a94e880e69f0180e72609a58`, integração da PR #60.
- Para esse commit, a CI #771 (execução `53006875437`) concluiu com sucesso em 01/01/2027. Os passos de sincronização, verificação dos aplicativos, sintaxe JavaScript, testes de fumaça e publicação dos arquivos sincronizados após os testes foram concluídos. Não foi confirmada nesta execução uma nova execução independente do GitHub Pages.
- O PR [#19](https://github.com/socortes5555-sudo/LACORTE-AUTOATENDIMENTO-/pull/19) permanece aberto e contém a implementação de OTP por e-mail. A descrição informa busca de clientes recorrentes por nome completo ou telefone com DDD e envio do código ao e-mail já vinculado. A CI histórica da descrição não substitui revisão e testes do head atual contra a `main` atual.
- **Compatibilidade da busca recorrente:** a branch vinculada ao PR #19 contém `tests/customer-return-identifier.test.mjs`, que verifica o campo `customer-identifier`, a busca por nome/celular e o envio de `identifier` ao endpoint. Essa inspeção de teste não substitui execução integral da suíte nem revisão ponta a ponta do backend contra a `main` atual.
- Se houver nomes iguais, orientar o cliente a usar o telefone. Se o cadastro antigo não tiver e-mail vinculado, manter uma opção separada de vinculação: o cliente informa um e-mail que controla, confirma o OTP e comprova os dados exatos do cadastro antigo. Não permitir escolher outro cadastro apenas por conhecer o nome.
- O teste `tests/customer-return-identifier.test.mjs` deve passar na versão OTP final.
- A migração aditiva `20261123181605_customer_email_otp_unique_index` consta no histórico do banco; confirme que já foi aplicada no ambiente-alvo antes de qualquer ativação.
- A configuração de SMTP e do modelo de e-mail não foi confirmada pelas integrações disponíveis nesta revisão.
- WhatsApp OTP não está configurado. Só deve ser habilitado se houver provedor oficial com plano gratuito suficiente, sem contratação nem exposição de credenciais.

## Pré-requisitos no Supabase

1. No painel do projeto, abra **Authentication → SMTP Settings** e habilite um servidor SMTP próprio.
2. Escolha somente um serviço cujo plano gratuito atual seja suficiente para o volume esperado. Confirme limites, exigência de domínio/remetente e política de uso antes de criar a conta. Nenhum provedor deve ser contratado nesta etapa.
3. Armazene host, porta, usuário, senha e remetente exclusivamente nas configurações seguras do Supabase. Nunca coloque esses valores em arquivos do GitHub, no front-end ou em issues.
4. Em **Authentication → Email Templates → Magic Link**, configure o corpo para apresentar o código OTP usando `{{ .Token }}`. Se o modelo usar somente `{{ .ConfirmationURL }}`, o Supabase enviará um link em vez do código de seis dígitos esperado pela tela.
5. Mantenha o limite de expiração do OTP curto e confira os limites de envio no painel.

O SMTP padrão do Supabase é destinado a testes: aceita somente endereços previamente autorizados na equipe do projeto e possui limite de envio insuficiente para o totem com clientes externos. Confirme os limites vigentes no painel e na documentação oficial antes de ativar o fluxo.

Documentação oficial:
- [SMTP personalizado](https://supabase.com/docs/guides/auth/auth-smtp)
- [Modelos de e-mail e variável OTP](https://supabase.com/docs/guides/auth/auth-email-templates)
- [Login sem senha por e-mail](https://supabase.com/docs/guides/auth/auth-email-passwordless)

## Testes obrigatórios antes da ativação

Use endereços e cadastros de teste autorizados, nunca dados de clientes reais:

- Solicitar código para cadastro novo e confirmar que o e-mail chega com seis dígitos.
- Localizar cliente recorrente por telefone e confirmar que o código chega ao contato já vinculado.
- Localizar cliente recorrente por nome completo; se houver homônimos, exigir telefone sem revelar dados de terceiros.
- Confirmar que a resposta não revela o e-mail completo nem permite enumerar cadastros.
- Confirmar código correto, incorreto, expirado e reutilizado.
- Confirmar bloqueio de e-mail de profissional no totem.
- Vincular um cadastro antigo sem e-mail com nome, sobrenome, telefone e nascimento exatos, após confirmar o novo e-mail.
- Confirmar que e-mail ou telefone duplicado não cria um segundo cadastro.
- Conferir limites por IP, e-mail e telefone.
- Confirmar que nenhum access token ou refresh token do Supabase é devolvido ao navegador.
- Repetir os fluxos de seleção, revisão, entrada na fila e retorno do totem em cinco segundos.

## Implantação sem interromper o totem

O front-end GitHub Pages e a Edge Function Supabase são publicados separadamente. O PR #19 troca as ações antigas `register`/`identify` pelas ações OTP; portanto, publicar apenas o front-end ou apenas a função pode deixar o autoatendimento temporariamente incompatível.

Antes da liberação:

1. Corrija a compatibilidade da busca recorrente por nome/telefone e faça o teste de regressão passar.
2. Confirme SMTP e template com envio real para endereço externo.
3. Execute a CI completa e revise o diff final contra a `main` atual.
4. Prepare uma etapa intermediária compatível (ou uma janela controlada de manutenção) para garantir que o front-end e a função sejam atualizados em conjunto.
5. Teste cadastro novo e cliente antigo em produção com cadastros de teste autorizados.
6. Só então encerre as ações legadas sem OTP e confirme que a versão publicada não permite retornar ao fluxo antigo.
7. Verifique que clientes existentes e histórico continuam preservados.

## Regras de segurança

- Não publique credenciais SMTP, tokens, dados pessoais ou QR de Wi-Fi.
- Não apague nem recrie cadastros para facilitar a migração.
- Não execute migrações destrutivas.
- Não habilite plano pago nem contrate domínio, hospedagem ou API.
- Se o provedor gratuito exigir pagamento, upgrade ou credencial que ainda não foi fornecida, mantenha a ativação em espera.
