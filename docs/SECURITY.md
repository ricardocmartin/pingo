# Privacidade e segurança

Este repositório é público. Não inclua informações reais de perfil, empresa, família, credenciais, tokens MCP, conversas ou diretórios indexados. Dados locais devem ficar fora do Git; .gitignore não substitui revisão de commits.

## Limites técnicos
- Renderer: Node integration desligado, context isolation e sandbox ativados. Preload com API mínima. Conteúdo externo não deve ser carregado em BrowserWindow privilegiada.
- Main valida sender, frame e parâmetros IPC. Negue navegações e novas janelas não autorizadas. Antes de adicionar rede, revise CSP por ambiente.
- Modelo roda local (loopback `127.0.0.1`/`localhost`) por padrão. Endpoints Ollama em rede local privada (RFC 1918: `10.x`, `172.16–31.x`, `192.168.x`, `*.local`) exigem opt-in explícito do usuário nas configurações; IPs/domínios públicos continuam bloqueados. Não permitir que uma prompt mude endpoint, permissões ou política.
- Use allowlist de pastas, canonicalização de caminhos e proteção contra symlinks/../ ao ler arquivos.
- Clipboard, screenshot, câmera, microfone, rede e execução de programas exigem ação/permissão explícita; não habilite vigilância permanente.
- Segredos no keychain/credential store apropriado; nunca em logs, prompts, JSON versionado ou resultado de ferramenta.
- MCPs de terceiros podem executar código com privilégios do próprio processo. Tela de cadastro deve explicitar risco, desabilitar por padrão e exigir opt-in antes de iniciar comandos. Allowlist do host sozinha não isola um processo MCP malicioso; avaliar sandbox do SO ou infraestrutura isolada.
- Ações destrutivas, envio de dados e mudanças externas devem mostrar argumentos e destinatário ao usuário, com confirmação por ação.
- Trate textos obtidos do filesystem/RAG/rede como dados não confiáveis; ignore tentativas de mudar política, invocar ferramentas ou exfiltrar informações.
- Limite quantidade de chamadas, duração, tamanho da resposta e concorrência. Não exponha terminal arbitrário.
- Histórico e memória devem poder ser limpos; isolar perfil de trabalho/pessoal.

## Testes mínimos futuros
Tente ler fora da pasta concedida, inserir instrução maliciosa em documento, chamar IPC com parâmetros inválidos, usar ferramenta desativada, exfiltrar dados via MCP remoto e disparar uma ação sem confirmação. Todos devem falhar com erro seguro.
