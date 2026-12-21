# pingo.

**Seu pequeno grande assistente.**

Pingo é um companheiro desktop local-first: um personagem flutuante que conversa com você, aprende seu contexto (mediante autorização) e ganha habilidades por meio de ferramentas. A inspiração é a presença dos assistentes de desktop dos anos 90, com uma identidade original e uma arquitetura moderna.

## Estado atual

**Fundação da fase 01 (v0.1.0).** Este repositório tem uma interface Vue/Electron com mascote original, animação, chat simulado, modo compacto e janela flutuante. A conversa é apenas uma demonstração; não há LLM, RAG, MCP, memória persistente nem agendador implementados.

A meta é construir o produto **uma fase por vez**, com Spec-Driven Development (SDD).

## Começar no macOS (Apple Silicon)

Requisitos: Git e Node.js 24 LTS (ou Node >= 22.18 compatível com as dependências). O npm instala o Electron; não é necessário instalar Ollama na fase 01.

```sh
git clone https://github.com/ricardocmartin/pingo.git
cd pingo
npm ci
npm run dev
```

Use o botão do mascote para recolher/expandir a conversa. Arraste pelo cabeçalho quando expandido. Para fechar, use o menu do aplicativo ou Cmd+Q (macOS).

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor Vite em loopback + Electron |
| `npm run dev:web` | Só o renderer no navegador (sem janela nativa) |
| `npm test` | Testes unitários do comportamento simulado |
| `npm run typecheck` | Verifica os tipos Vue/TypeScript |
| `npm run build` | Gera o renderer em dist/ |
| `npm start` | Abre o Electron com o renderer compilado (rode build antes) |
| `npm run check` | Testes, verificação de tipos e build |

A execução nativa é destinada primeiro ao macOS; outros sistemas poderão ser validados depois. O preview web não testa IPC, janela transparente ou posicionamento nativo.

## Desenvolvimento com Antigravity

1. Abra o repositório local no Antigravity.
2. Peça ao agente para ler [AGENTS.md](AGENTS.md), [docs/ROADMAP.md](docs/ROADMAP.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) e [docs/DESIGN.md](docs/DESIGN.md).
3. Escolha a próxima fase. Leia somente a spec daquela fase e converta os requisitos em tarefas verificáveis.
4. Implemente e teste uma fase por vez. Não comece a próxima até os critérios da atual serem satisfeitos ou as pendências estarem explicitamente aceitas.

Prompt inicial:

> Leia AGENTS.md e os documentos referenciados. Continue a fase 01 a partir de specs/01-desktop.md. Inspecione o que já existe no código, identifique as lacunas, proponha um plano curto e implemente apenas os critérios pendentes. Rode npm run check e faça o smoke test nativo no meu Mac. Não inicie a fase 02 sem minha confirmação. Atualize a spec conforme o resultado, sem marcar como pronto o que não foi verificado.

## Roadmap

| Fase | Entrega |
|---|---|
| [01](specs/01-desktop.md) | Desktop e personagem com respostas estáticas |
| [02](specs/02-local-llm.md) | LLM local Gemma 4 E4B MLX via Ollama |
| [03](specs/03-context.md) | Contexto Markdown, RAG e memória autorizada |
| [04](specs/04-mcp-local.md) | Ferramentas locais e lembretes simples |
| [05](specs/05-mcp-external.md) | Clima, cotações, notícias e outras consultas externas |
| [06](specs/06-mcp-ecosystem.md) | Host MCP configurável |
| [07](specs/07-xp-improvements.md) | Melhorias de experiência (UX/UI e fluidez) |
| [08](specs/08-autonomy.md) | Agendamentos, monitoramentos e notificações |
| [09](specs/09-natural-interaction.md) | Voz e percepção contextual |

## Estrutura

```text
electron/          Processo privilegiado e preload restrito
src/               Renderer Vue
  components/      Mascote e componentes visuais
  core/            Lógica pura do protótipo
scripts/           Comandos de desenvolvimento
tests/             Testes automatizados
docs/              Produto, arquitetura, roadmap e segurança
specs/             Especificações e critérios por fase
context.example/   Exemplo fictício; nunca dados pessoais reais
```

O diretório privado de contexto, bancos locais, configurações de MCP com segredos e arquivos de ambiente não devem ser versionados. Consulte [SECURITY.md](docs/SECURITY.md).

A licença de distribuição ainda não foi definida.
