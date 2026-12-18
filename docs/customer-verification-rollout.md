# Implantação segura da confirmação de clientes

## Estado verificado em 18/12/2026

- A versão numérica atualmente publicada da Edge Function `lacorte-kiosk` não foi confirmada nesta revisão. O README da `main` também contém uma referência antiga à versão 12; não use esse número como prova do estado remoto. Antes de qualquer ativação, consultar o painel/registro de deploy do Supabase e confirmar as ações efetivamente disponíveis.
- O PR [#19](https://github.com/socortes5555-sudo/LACORTE-AUTOATENDIMENTO-/pull/19) permanece aberto e contém a implementação de OTP por e-mail. A descrição atual do PR informa busca recorrente por nome/telefone e envio ao e-mail já vinculado. A execução de CI citada no texto original é histórica; consultar a CI do head atual do PR antes de aprovar ou integrar.
- **Compatibilidade da busca recorrente:** a descrição atual do PR #19 informa que o cliente continua localizando o cadastro por nome completo ou telefone com DDD. A branch `automation/customer-email-otp-20261125` contém `tests/customer-return-identifier.test.mjs`, que verifica o campo `customer-identifier`, o texto de busca por nome/celular e o envio de `identifier` ao endpoint. Essa inspeção confirma a intenção da interface, mas não substitui a execução da suíte completa nem a revisão de ponta a ponta do fluxo no backend. Antes de integrar, executar esse teste na branch efetivamente vinculada ao PR e revisar o diff completo contra a `main` atual.
- Se houver nomes iguais, orientar o cliente a usar o telefone. Se o cadastro antigo não tiver e-mail vinculado, manter uma opção separada de vinculação: o cliente informa um e-mail que controla, confirma o OTP e depois comprova os dados exatos do cadastro antigo. Não permitir que o cliente escolha outro cadastro apenas por conhecer o nome.
- O teste `tests/customer-return-identifier.test.mjs` protege a entrada por nome/telefone e deve passar na versão OTP final.
- A migração aditiva `20261123181605_customer_email_otp_unique_index` consta no histórico do banco.
- A configuração de SMTP e do modelo de e-mail não pode ser confirmada pelas integrações disponíveis nesta execução.
- WhatsApp OTP não está configurado. Só deve ser habilitado se houver um provedor oficial cujo plano gratuito seja suficiente, sem contratar serviço nem expor credenciais.

## Pré-requisitos no Supabase

1. No painel do projeto, abra **Authentication → SMTP Settings** e habilite um servidor SMTP próprio.
2. Escolha somente um serviço cujo plano gratuito atual seja suficiente para o volume esperado. Confirme limites, exigência de domínio/remetente e política de uso antes de criar a conta. Nenhum provedor foi contratado nesta etapa.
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
3. Execute a CI completa e revise o diff final.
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
