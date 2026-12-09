# Testes de aceitação — Produtos por código de barras (La Corte)

Estado inicial (09/12/2026): cadastro administrativo de produtos com campo SKU, preço e estoque encontrado em admin.js; leitura por câmera e integração ponta a ponta ainda não comprovadas. **Não executar em produção com vendas reais.**

## Preparação
- Usar ambiente de homologação, com cópia de dados sem informações pessoais.
- Criar produto de teste: “Pomada teste”, código EAN-13 válido `7891234567895`, preço R$ 35,00, estoque 3, comissão 0%.
- Preparar cliente de teste com serviço Degradê de R$ 45,00.
- Permitir câmera no navegador via HTTPS, em celular Android e tablet.

## Casos de teste e critérios de aprovação
1. **Cadastro:** salvar nome, código de barras, preço e estoque; recarregar página; todos os campos permanecem iguais.
2. **Duplicidade:** tentar cadastrar outro produto com o mesmo código; deve rejeitar e preservar o primeiro.
3. **Leitura:** na finalização, abrir câmera, apontar para EAN-13; identificar produto sem digitação e sem duplicar leituras consecutivas.
4. **Comanda:** 1 serviço R$ 45 + 1 produto R$ 35 = R$ 80,00; exibir linhas separadas e total correto.
5. **Quantidade:** adicionar mais uma unidade do produto; total R$ 115,00; estoque após finalização passa de 3 para 1.
6. **Cancelamento:** cancelar antes de concluir; estoque continua 3 e não há receita registrada.
7. **Código desconhecido:** avisar “Produto não cadastrado”; não acrescentar preço nem finalizar venda silenciosamente.
8. **Sem câmera/permissão negada:** mostrar erro e oferecer entrada manual do código, sem travar o atendimento.
9. **Estoque insuficiente:** tentar vender 4 unidades com estoque 3; bloquear operação sem saldo negativo.
10. **Concorrência:** duas finalizações simultâneas não podem vender mais unidades que o estoque disponível.
11. **Relatórios:** registrar R$ 45 em serviços e R$ 35 em produtos, total R$ 80; comissão do barbeiro calculada conforme regra configurada, sem misturar categorias.
12. **Idempotência:** repetir clique em “Finalizar” não duplica venda, pagamento ou baixa de estoque.
13. **Compatibilidade:** testar Android Chrome, tablet do totem e desktop; preservar fila e finalização sem produtos.

## Resultado
- [ ] Implementação do scanner validada
- [ ] Integração com fechamento validada
- [ ] Baixa transacional do estoque validada
- [ ] Relatórios validados
- [ ] Testes reais em homologação executados
- [ ] Publicação autorizada

Nenhum caso está marcado como aprovado até haver execução e evidências.
