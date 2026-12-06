# Cadastro online isolado — rascunho técnico
Não implantar o SQL deste diretório em produção.

## Fluxo pretendido
- Cliente informa CPF e celular, cria acesso por e-mail e senha e confirma o próprio e-mail.
- Os identificadores declarados ficam separados do cadastro presencial. Não são autorização de acesso a uma identidade existente.
- A conta nova não recebe planos, dados pessoais, reservas ou histórico presencial. Pedidos futuros pertencem exclusivamente à identidade online.
- O administrativo pode receber um possível vínculo para conciliação, sem atribuir automaticamente a identidade ou alterar o registro anterior.

## Trabalho pendente
- Criar perfil operacional online independente e adaptar os pedidos, agendamentos e perfil para esse identificador.
- Adaptar a tela de login e cadastro, sem revelar se CPF/telefone pertencem a alguém.
- Integrar conciliação administrativa com identificação de dados declarados, sem tratar o CPF como verificado.
- Manter restrições de telefone do cadastro presencial.
- Testar com dados sintéticos: cadastro novo, conta já existente, repetição, dados não correspondentes, duas contas distintas, isolamento dos pedidos, planos e histórico, fluxos de totem e equipe.
- Validar todas as políticas de acesso e somente então preparar a migração e publicar.
