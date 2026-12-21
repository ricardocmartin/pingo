# Identidade visual

Nome do produto: **Pingo** (nome de trabalho, marca não verificada).
Tagline: **Seu pequeno grande assistente.**

Pingo é uma pequena gota menta, expressiva, com duas pupilas/esboço de olhos e uma boca simples. O personagem deve ser original, não um clipe de papel ou uma reprodução de outro mascote. A versão da fundação é desenhada em CSS; animações mais complexas devem ser justificadas.

## Tokens
| Token | Cor | Uso |
|---|---|---|
| mint | #59D6BE | Mascote e ações primárias |
| petrol | #102E36 | Superfícies escuras, contraste |
| yellow | #FFD166 | Atenção e indicações |
| off-white | #F3F5F4 | Texto |
| muted | #BAD0D0 | Informação secundária |

Tipografia nativa do sistema, cantos arredondados, sem excesso de texto ou ícones. Não use a cor como única indicação de estado. Respeite prefers-reduced-motion, zoom, contraste e foco visível.

## Estados
- idle: olhos abertos, respiração discreta.
- thinking: expressão diferente, status textual quando chat estiver aberto.
- happy: sorriso breve após sucesso real ou resposta.
- attention: reservado para notificação relevante; deve respeitar modo silencioso.
- error: texto útil e ação de retry onde couber.

## Interface
- Mascote de aproximadamente 72 px, recolhível para footprint mínimo.
- Balão/painel com histórico, input e botão de enviar.
- Cabeçalho arrastável, sem bloquear controles.
- Não tomar foco inesperadamente. Escape recolhe quando adequado; atalhos configuráveis.
- Nenhuma animação intrusiva; avisos não devem ocupar a tela cheia.
- Modo demonstração tem identificação explícita, sem falsas ações.
